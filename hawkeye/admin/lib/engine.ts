/**
 * Hawkeye's workings, apart from what draws them: the site's frames kept in step (clicks, hovers, scrolls, writes),
 * the page's components read from its source marks, the code and data of a part, the graph of how data goes
 * through the page, and live previews of a part copied out of its frame.
 */
import { computed, effect, signal, untrack } from "@sluurp/twist/signals"
import { api, notify } from "@/session"
import { tr } from "@/i18n"
import { pref } from "@/prefs"
import { boardHands, lookOf, onPage, type Placed } from "../../../studio/admin/lib/frames"

/** A link the page would follow from a preview, said rather than followed. */
const toastLink = (title: string, href: string) => notify(`${title}: ${href}`, { label: tr("Open"), onClick: () => window.open(href, "_blank", "noopener") })

export type Source = { file: string; source: string; spans: [number, number][] };
/** A part of the page: the file that wrote it and where, and what it is called. */
/** `nth` and `text`: which of the mark's copies (a list's rows are one mark each), and what it says, to find the same one in every frame. */
export type Part = { file: string; at: number; name: string; def?: string; nth?: number; text?: string; id?: string };

/** How tall the Code and Data panel is, dragged. */
export const panelHeight = pref<number>("birds-eye.panel-height", 320);
/** Its height before a double-click folded it, to open to again. */
export let unfoldedPanel = 320;
/** When the handle was last pressed, to tell a double press (a pointer event has no click count). */
export let lastPress = 0;

export const headers = () => ({ Authorization: api().authStore?.token ?? "" });
export const sources = new Map<string, Promise<Source | null>>();
export const readSource = (file: string) => {
  if (!sources.has(file)) sources.set(file, fetch(`/_/design-source?file=${encodeURIComponent(file)}`, { headers: headers() }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return sources.get(file)!;
};

export const pages = signal<{ file: string; url: string }[]>([]);
export const page = signal<{ file: string; url: string } | null>(null);
/** The parts looked into, outermost first: none is the whole site. */
export const levels = signal<Part[]>([]);
/** The part clicked, inside the one looked into. */
export const picked = signal<Part | null>(null);
export const tab = signal<"code" | "data" | "source">("code");
export const wholeFile = signal(false);
/** Every frame on the board (Multi), or one page at a width: the full room, a tablet's, a phone's. As the Playground's. */
export const multi = signal<boolean>(true);
export const width = signal<string>("full");
/**
 * Targeting components: the one under the pointer outlined, the one clicked
 * kept outlined in every frame, its code and data in the panel. Off, the
 * pages work as pages and the panel is about the whole site again.
 */
export const targeting = signal(false);

/**
 * The frames on the board now: each a page of the site, and the box of the part looked into in it.
 *
 * One of them is the live site (`live()`): what the tree, data, graph and pins read, and where what is done in
 * the others is made. In Multi, a frame whose page is laid out as the live one's (its marks the same: the
 * layout is the stylesheet's, not the app's code) becomes a mirror of it: the live page re-rendered at its
 * own width, kept in step by copying, never a second copy of the app to keep in sync. A page the app lays
 * out differently by its width (a sidebar on a desktop, a tab bar on a phone) keeps a real one there,
 * driven by what is done.
 */
/** Frames made copies of a wider one laid out alike: off, every frame runs the site (as the Playground). */
export const MIRRORS = false;
export const all: { iframe: HTMLIFrameElement; crop: ReturnType<typeof signal<DOMRect | null>>; mirror?: boolean; from?: HTMLIFrameElement }[] = [];
export const frames = () => { for (let i = all.length - 1; i >= 0; i--) if (!all[i]!.iframe.isConnected && all[i]!.iframe.dataset.seen !== undefined) all.splice(i, 1); return all.filter((f) => f.iframe.isConnected); };
effect(() => {
  if (targeting()) return;
  untrack(() => picked.set(null));
  for (const f of all) { const d = f.iframe.contentDocument; d?.querySelectorAll("[data-be-hover]").forEach((e) => e.removeAttribute("data-be-hover")); if (d) boxOn(d, "hover", null); }
});
export const markOf = (n: EventTarget | null) => ((n as Element | null)?.closest?.("[data-src]") as HTMLElement | null) ?? null;
export const partOf = (el: HTMLElement): Part | null => {
  const m = el.dataset.src?.match(/^(.*)@(\d+)$/);
  return m ? { file: m[1]!, at: Number(m[2]), name: `${el.tagName.toLowerCase()} · ${m[1]!.split("/").pop()}` } : null;
};
export const key = (p: Part) => `${p.file}@${p.at}`;
export const fileOf = (el: Element | null) => (el as HTMLElement | null)?.dataset?.src?.replace(/@\d+$/, "") ?? "";
export const nameOf = (file: string) => file.split("/").pop()!.replace(/\.(tsx|jsx|md)$/, "");
/** The component an element is in: the outermost element its file rendered there, up to where another file's starts. */
export const componentOf = (el: HTMLElement) => {
  // Written as a component (known from the tree): the nearest such around it.
  const named = new Set(tree.peek().map((n) => key(n.part)));
  for (let up: HTMLElement | null = el; up; up = markOf(up.parentElement)) {
    const p = partOf(up);
    if (p && named.has(key(p))) return up;
  }
  // Else where its file's markup starts.
  let top = el;
  for (let up = markOf(top.parentElement); up && fileOf(up) === fileOf(el); up = markOf(up.parentElement)) top = up;
  return top;
};
/** The component an element is part of: the nearest around it written as one (a PascalCase tag); none outside any. */
export const componentAt = (el: HTMLElement | null): HTMLElement | null => {
  // Written as a component, a capital first: a lower-case helper's part of the tree, but not a thing to target.
  const named = new Set(tree.peek().filter((n) => /^[A-Z]/.test(n.part.name)).map((n) => key(n.part)));
  for (let up = el; up; up = markOf(up.parentElement)) {
    const p = partOf(up);
    if (p && named.has(key(p))) return up;
  }
  return null;
};
/** The page's components as a tree: each where a file's markup starts, inside the one around it. */
export type Node = { part: Part; depth: number };
export const tree = signal<Node[]>([]);
/** The tag written at a mark: `<Sidebar` → "Sidebar"; a component when it starts with a capital. */
export function tagAt(src: Source, at: number): string {
  const bytes = new TextEncoder().encode(src.source);
  const head = new TextDecoder().decode(bytes.slice(at, at + 80));
  // `<Sidebar`, or a component called as a function: `SidebarMenuGroup(`.
  return /^<([A-Za-z][\w.]*)/.exec(head)?.[1] ?? /^([A-Z]\w*)\(/.exec(head)?.[1] ?? "";
}
/**
 * The component a mark is the first element of (`function Note() { return <p…`): "Note". A component
 * that takes no props leaves its root with its own mark rather than the one where it is used.
 */
export type Fn = { name: string; start: number; end: number };
/** A file's functions (declared, or kept in a const as an arrow), each with where its body starts and ends: read once a source. */
export const functionsOf = new WeakMap<Source, { fns: Fn[]; charAt: (byte: number) => number }>();
export function functionsIn(src: Source) {
  let got = functionsOf.get(src);
  if (got) return got;
  const text = src.source;
  // A byte's place as a character: marks count bytes, the text is characters.
  const bytes = new TextEncoder().encode(text);
  const chars = new Uint32Array(bytes.length + 1);
  for (let c = 0, b = 0; c < text.length; c++) {
    const code = text.codePointAt(c)!;
    const n = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    for (let k = 0; k < n; k++) chars[b + k] = c;
    b += n;
    if (code >= 0x10000) c++;
    chars[b] = c + 1;
  }
  const fns: Fn[] = [];
  const decl = /(?:function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=>)/g;
  for (const m of text.matchAll(decl)) {
    // Its body: from the first bracket after it to where that closes (strings in double quotes and backticks skipped;
    // a single quote is as likely an apostrophe in the words of JSX).
    let i = m.index! + m[0].length, depth = 0, quote = "", open = -1;
    if (m[1]) { let d = 1; while (i < text.length && d) { if (text[i] === "(") d++; else if (text[i] === ")") d--; i++; } }
    for (; i < text.length; i++) {
      const c = text[i]!;
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
      if (c === '"' || c === "`") { quote = c; continue; }
      if ("({[".includes(c)) { if (open < 0) open = i; depth++; }
      else if (")}]".includes(c) && open >= 0 && --depth === 0) break;
      else if (open < 0 && c === "<") { open = i; break; }
    }
    if (open >= 0) fns.push({ name: m[1] ?? m[2]!, start: open, end: i });
  }
  got = { fns, charAt: (byte: number) => chars[Math.min(byte, bytes.length)]! };
  functionsOf.set(src, got);
  return got;
}
/**
 * The function a mark is the first element of: `function PinnedSection() { const row = … ; return <ul…` → "PinnedSection",
 * `const leadRow = (e) => (<li…` → "leadRow". The innermost function around it, whose body has no element before it
 * but in functions of its own that close before it. Empty when it is not a function's first element.
 */
export function rootOf(src: Source, at: number): string {
  const { fns, charAt } = functionsIn(src);
  const c = charAt(at);
  const around = fns.filter((f) => f.start < c && c < f.end).sort((a, b) => a.start - b.start).pop();
  if (!around) return "";
  const inner = fns.filter((f) => f.start > around.start && f.end < c);
  const text = src.source;
  for (let i = around.start + 1; i < c; i++) {
    const skip = inner.find((f) => f.start <= i && i <= f.end);
    if (skip) { i = skip.end; continue; }
    if (text[i] === "<" && /[A-Za-z>]/.test(text[i + 1] ?? "")) return "";
  }
  return around.name;
}
/**
 * Which one a component is, read off the source where it is used: an `id` it is given, else what it is given
 * to wait on or show (`of: school`), else its label's
 * translation key (`t("feeds|title")` → feeds), else where it links (`href: "#/feed"` → feed), else the
 * name it is kept under (`const feedItem = () => …`). Empty when none says.
 */
export function idAt(src: Source, at: number): string {
  const bytes = new TextEncoder().encode(src.source);
  const before = new TextDecoder().decode(bytes.slice(0, at));
  const from = before.length, text = src.source;
  // What is written for it: its call's brackets, or its tag up to where it closes.
  let end = from, depth = 0, quote = "";
  for (let i = from; i < Math.min(text.length, from + 1500); i++) {
    const c = text[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) { if (--depth <= 0 && text[from] !== "<") { end = i; break; } }
    else if (c === ">" && depth === 0 && text[from] === "<") { end = i; break; }
    end = i;
  }
  // Its own props only: what is inside it (children) names its parts, not it (AuthCard was named by its language menu).
  const said = text.slice(from, end + 1).replace(/children\s*:[^]*$/, "");
  const found =
    /\bid\s*[:=]\s*\{?\s*["'`]([\w-]+)["'`]/.exec(said)?.[1] ??
    // What a wrapper is given to wait on or show: `Loading({ of: school })` → school.
    /^[^(<]*[(<][^]*?\bof\s*[:=]\s*\{?\s*(\w+)/.exec(said)?.[1] ??
    /\b(?:label|title|heading|"aria-label")\s*[:=]\s*\{?\s*t\(\s*["'`]([\w-]+)[|.:"'`]/.exec(said)?.[1] ??
    /\bhref\s*[:=]\s*\{?\s*["'`](?:#\/?|\/)?([\w-]+(?:\/[\w-]+)*)["'`]/.exec(said)?.[1]?.split("/").pop() ??
    /(?:const|let)\s+(\w+)\s*=[^;\n]*$/.exec(before.slice(-200))?.[1];
  return found ?? "";
}
export let reading = 0;
/** The live site: the one frame in a single view, the widest real one in Multi (the most of the page shown). */
export const live = () => frames().filter((f) => !f.mirror).sort((a, b) => b.iframe.clientWidth - a.iframe.clientWidth)[0];
export async function readTree() {
  const doc = live()?.iframe.contentDocument;
  const scope = (doc?.querySelector("[data-be-focus]") ?? doc?.body) as HTMLElement | null;
  if (!doc || !scope) return tree.set([]);
  const turn = ++reading;
  const marked = [...scope.querySelectorAll<HTMLElement>("[data-src]")];
  const files = [...new Set(marked.map(fileOf))];
  const sources = new Map(await Promise.all(files.map(async (f) => [f, await readSource(f)] as const)));
  if (turn !== reading) return;
  // Each component where it is used: its tag in the source, a capital first (Sidebar, AppHeader).
  const found = new Map<HTMLElement, string>();
  const ids = new Map<HTMLElement, string>();
  for (const el of marked) {
    const p = partOf(el);
    const src = p && sources.get(p.file);
    const tag = src ? tagAt(src, p.at) : "";
    const name = /^[A-Z]/.test(tag) ? tag : src ? rootOf(src, p.at) : "";
    if (name) {
      found.set(el, name);
      const id = src ? idAt(src, p!.at) : "";
      if (id) ids.set(el, id);
    }
  }
  const out: Node[] = [];
  const walk = (el: Element, depth: number) => {
    for (const child of el.children) {
      const name = found.get(child as HTMLElement);
      // An open dialog, menu or list, drawn at the end of the page: one node, its parts under it, not loose at the top.
      if (!name && child.matches(OVERLAYS)) {
        const first = [...found.keys()].find((e) => child.contains(e));
        if (first) {
          const label = child.getAttribute("aria-label") || child.querySelector("h1, h2, h3, [role=heading]")?.textContent?.trim() || child.getAttribute("role") || "popover";
          out.push({ part: { ...partOf(first)!, name: `${child.getAttribute("role") === "dialog" ? "Dialog" : "Overlay"} (${label.slice(0, 40)})` }, depth });
          walk(child, depth + 1);
          continue;
        }
      }
      if (name) {
        const p = partOf(child as HTMLElement)!;
        out.push({ part: { ...p, name, id: ids.get(child as HTMLElement) }, depth });
        walk(child, depth + 1);
      } else walk(child, depth);
    }
  };
  walk(scope, 0);
  // Set only when it differs: the page redrawing a clock or a counter is not a new tree, and what reads it
  // (the graph matching its data to every component) would do its work again for nothing.
  const next = out.slice(0, 400);
  const said = (list: Node[]) => list.map((n) => `${n.depth}${key(n.part)}${n.part.name}${n.part.id ?? ""}`).join("|");
  if (said(next) !== said(tree.peek())) tree.set(next);
}
export const inDoc = (doc: Document, p: Part | null): HTMLElement | null => {
  if (!p) return null;
  const copies = [...doc.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(key(p))}"]`)];
  if (p.nth === undefined) return copies[0] ?? null;
  // The same copy, if it says the same; else the one that does (rendered in another order at this width).
  const same = copies[p.nth];
  if (!p.text || said(same) === p.text) return same ?? null;
  return copies.find((c) => said(c) === p.text) ?? same ?? null;
};
/** What is shown now: the part clicked, else the part looked into. */
export const shown = () => picked() ?? levels()[levels().length - 1] ?? null;

export const STYLE = `
html[data-be-iso] body *:not([data-be-focus]):not([data-be-focus] *):not(:has([data-be-focus])){visibility:hidden!important}
html[data-be-iso],html[data-be-iso] body{background:transparent!important}
[data-be-uses]{outline:2px dashed #f59e0b!important;outline-offset:-2px}`;

/** Each frame rendered as the state says: the part looked into alone, the part clicked outlined. */
export function paint() {
  const focus = levels()[levels().length - 1] ?? null, sel = picked();
  for (const f of frames()) {
    const doc = f.iframe.contentDocument;
    if (!doc?.body) continue;
    doc.querySelectorAll("[data-be-focus],[data-be-picked]").forEach((e) => e.removeAttribute(e.hasAttribute("data-be-focus") ? "data-be-focus" : "data-be-picked"));
    doc.querySelectorAll("[data-be-picked]").forEach((e) => e.removeAttribute("data-be-picked"));
    const el = inDoc(doc, focus);
    if (el) {
      el.setAttribute("data-be-focus", "");
      doc.documentElement.setAttribute("data-be-iso", "");
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      f.crop.set(el.getBoundingClientRect());
    } else if (focus) {
      doc.documentElement.setAttribute("data-be-iso", "");
      f.crop.set(new DOMRect(0, 0, 0, 0));
    } else {
      doc.documentElement.removeAttribute("data-be-iso");
      f.crop.set(null);
    }
    const chosen = inDoc(doc, sel);
    chosen?.setAttribute("data-be-picked", "");
    if (chosen && sel) chosen.dataset.beName = sel.name;
    boxOn(doc, "picked", chosen);
  }
}
effect(() => { levels(); picked(); untrack(paint); setTimeout(readTree, 60); });

/** The levels gone back out of, to go into again (as a browser's forward). */
export const ahead = signal<Part[]>([]);
export const lookInto = (p: Part) => { levels.set([...levels(), p]); ahead.set([]); picked.set(null); };
export const back = (to = levels().length - 1) => {
  const keep = Math.max(0, to);
  ahead.set([...levels().slice(keep).reverse(), ...ahead()]);
  levels.set(levels().slice(0, keep));
  picked.set(null);
};
export const forward = () => {
  const [next, ...rest] = ahead();
  if (!next) return;
  levels.set([...levels(), next]);
  ahead.set(rest);
  picked.set(null);
};

/**
 * An element as every frame can find it: the source mark around it (which of that mark's copies, a
 * list's rows being one mark each), then the way down from there. A popup the kit draws outside the
 * app's marks is found from the page's body the same way.
 */
export type Where = { key: string; nth: number; path: number[]; text: string };
/** What an element says, to know it by where the layout differs (a phone renders a menu elsewhere). */
export const said = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
export function whereOf(target: Element): Where | null {
  // A drag's events may name the document, or a text node: the element they are in, else nothing.
  const el = (typeof target?.closest === "function" ? target : (target as unknown as { parentElement?: Element | null })?.parentElement) ?? null;
  if (!el) return null;
  const doc = el.ownerDocument;
  const mark = (el.closest("[data-src]") as HTMLElement | null) ?? doc.body;
  const key = mark === doc.body ? "" : mark.dataset.src ?? "";
  const nth = key ? [...doc.querySelectorAll(`[data-src="${CSS.escape(key)}"]`)].indexOf(mark) : 0;
  const path: number[] = [];
  for (let n: Element | null = el; n && n !== mark; n = n.parentElement) {
    if (!n.parentElement) return null;
    path.unshift([...n.parentElement.children].indexOf(n));
  }
  return { key, nth, path, text: said(el) };
}
export function findIn(doc: Document, w: Where): Element | null {
  const down = (from: Element | null | undefined) => { let n = from; for (const i of w.path) n = n?.children[i]; return n ?? null; };
  const marks = w.key ? [...doc.querySelectorAll(`[data-src="${CSS.escape(w.key)}"]`)] : [doc.body];
  // The same copy, if it says the same; else the copy that does (rendered in another order at this width).
  const same = down(marks[w.nth]);
  if (!w.text || said(same) === w.text) return same;
  for (const m of marks) { const n = down(m); if (n && said(n) === w.text) return n; }
  // Else anywhere under those marks that says it: the thing clicked, found by its words.
  for (const m of marks) for (const n of m.querySelectorAll("a,button,[role],input,label,li")) if (said(n) === w.text) return n;
  return same;
}
/** A person's click, made on an element of another frame: pressed, let go, clicked (a menu may open on any). */
export function clickIn(win: Window & typeof globalThis, el: Element) {
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view: win, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  el.dispatchEvent(new win.PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true, buttons: 1 }));
  el.dispatchEvent(new win.MouseEvent("mousedown", { ...at, buttons: 1 }));
  // Not focused: focusing in another frame takes the keyboard from the one the person is in.
  el.dispatchEvent(new win.PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new win.MouseEvent("mouseup", at));
  el.dispatchEvent(new win.MouseEvent("click", at));
}

/**
 * A click made in one frame, made in the others too: a menu opened in one opens in all. Clicked in a
 * sidebar, a frame whose sidebar is shut (a phone's, folded away) has it opened first, then the click.
 */
/** A toggle's state as it says it: expanded, pressed, checked or its data-state. */
export const TOGGLE = "[aria-expanded],[aria-pressed],[aria-checked],[data-state],input[type=checkbox],input[type=radio]";
export const stateOf = (el: Element | null | undefined) => {
  if (!el) return null;
  if (el instanceof (el.ownerDocument.defaultView as Window & typeof globalThis).HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return String(el.checked);
  return el.getAttribute("aria-expanded") ?? el.getAttribute("aria-pressed") ?? el.getAttribute("aria-checked") ?? el.getAttribute("data-state");
};
/**
 * A toggle made to say `now`: pressed as a person presses it; still not saying it a moment later (a press
 * outside an open sheet shuts it, then the click opens it again), clicked once more.
 */
export function toState(win: Window & typeof globalThis, el: Element, now: string) {
  if (stateOf(el) === now) return;
  clickIn(win, el);
  setTimeout(() => {
    if (el.isConnected && stateOf(el) !== now) el.dispatchEvent(new win.MouseEvent("click", { ...centre(win, el), button: 0 }));
  }, 150);
}
/** The last toggle pressed and what it came to say: a menu, for its items to be found open in the other frames. */
export let lastToggle: { where: Where; now: string } | null = null;
export function mirror(from: HTMLIFrameElement, target: Element) {
  const w = whereOf(target);
  if (!w) return;
  const inSidebar = !!target.closest("[data-sidebar]");
  /**
   * In each other frame, with what the click reaches found there: a part of the sidebar is inside a phone's
   * sheet, which is shut, so the sheet is opened first. Found and seen, or nothing.
   */
  const reach = (doc: Document, win: Window & typeof globalThis, where: Where, then: (el: Element) => void) => {
    // Looked for until seen, a second at most: a sheet opened first takes a moment to slide in, and a menu
    // item needs its menu open (the last toggle pressed, opened again here if it is not).
    const seen = (el: Element | null) => !!el && el.getClientRects().length > 0;
    let tries = 0, sheet = false, menu = false;
    const attempt = () => {
      const el = findIn(doc, where);
      if (seen(el)) return then(el!);
      const shut = doc.querySelector('button[aria-controls][aria-expanded="false"]');
      const trigger = lastToggle && lastToggle.now === "true" ? findIn(doc, lastToggle.where) : null;
      if (!sheet && shut && (inSidebar || (trigger && !seen(trigger)))) { clickIn(win, shut); sheet = true; }
      else if (!menu && trigger && seen(trigger) && stateOf(trigger) !== "true") { toState(win, trigger, "true"); menu = true; }
      if (++tries < 10) setTimeout(attempt, 100);
    };
    attempt();
  };
  const others = () => frames().filter((f) => f.iframe !== from && !f.mirror && f.iframe.contentDocument && f.iframe.contentWindow)
    .map((f) => ({ doc: f.iframe.contentDocument!, win: f.iframe.contentWindow as Window & typeof globalThis }));
  // A toggle (the sidebar's button, a menu, a switch, a tab): every frame made to say what this one says after
  // the click, clicked only where its state differs, since a frame may have started the other way (a phone's
  // sheet shut while a desktop's sidebar was open).
  const toggle = target.closest?.(TOGGLE);
  if (toggle && toggle.matches("button, [role=button], [role=switch], [role=checkbox], [role=tab], input, summary")) {
    const tw = whereOf(toggle);
    setTimeout(() => {
      const now = stateOf(toggle);
      if (!tw || now === null) return;
      lastToggle = { where: tw, now };
      for (const { doc, win } of others()) reach(doc, win, tw, (el) => toState(win, el, now));
    }, 60);
    return;
  }
  // Anything else clicked everywhere (a menu's item, a link); then what opens and shuts a part of the page
  // (the sidebar's button), if the click changed it here (a phone sheet's close ×), made to say the same.
  const triggers = [...target.ownerDocument.querySelectorAll("[aria-controls][aria-expanded]")].map((t) => ({ t, was: stateOf(t), where: whereOf(t) }));
  for (const { doc, win } of others()) reach(doc, win, w, (el) => clickIn(win, el));
  setTimeout(() => {
    for (const { t, was, where } of triggers) {
      const now = stateOf(t);
      if (!t.isConnected || now === was || now === null || !where) continue;
      for (const { doc, win } of others()) { const el = findIn(doc, where); if (el) toState(win, el, now); }
    }
  }, 250);
}

/** The same element in every other frame, handed to `act` with that frame's window. */
export function inOthers(from: HTMLIFrameElement, target: Element, act: (win: Window & typeof globalThis, el: Element) => void, mirrorsToo = false) {
  const w = whereOf(target);
  if (!w) return;
  for (const f of frames()) {
    if (f.iframe === from || (f.mirror && !mirrorsToo)) continue;
    const doc = f.iframe.contentDocument, win = f.iframe.contentWindow as (Window & typeof globalThis) | null;
    const el = doc && findIn(doc, w);
    if (el && win) act(win, el);
  }
}
export const centre = (win: Window & typeof globalThis, el: Element) => {
  const r = el.getBoundingClientRect();
  return { bubbles: true, cancelable: true, composed: true, view: win, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
};
/**
 * A page's `:hover` rules, again for `[data-be-hov]`: a hover made in another frame is not the browser's, so
 * its look (a row's background) is given by the attribute, set on the element and what holds it, as :hover is.
 * Read once a page, and again when its styles change.
 */
export const HOV = "data-be-hov";
export function hoverStyles(doc: Document) {
  const said: string[] = [];
  const walk = (rules: CSSRuleList, wrap: (css: string) => string) => {
    for (const r of rules) {
      const text = r.cssText;
      if (!text.includes(":hover")) continue;
      if (r instanceof (doc.defaultView as any).CSSMediaRule) walk((r as CSSMediaRule).cssRules, (c) => wrap(`@media ${(r as CSSMediaRule).conditionText}{${c}}`));
      else if (r instanceof (doc.defaultView as any).CSSSupportsRule) walk((r as CSSSupportsRule).cssRules, (c) => wrap(`@supports ${(r as CSSSupportsRule).conditionText}{${c}}`));
      else if (r instanceof (doc.defaultView as any).CSSLayerBlockRule) walk((r as CSSLayerBlockRule).cssRules, (c) => wrap(`@layer ${(r as CSSLayerBlockRule).name}{${c}}`));
      else said.push(wrap(text.replaceAll(":hover", `[${HOV}]`)));
    }
  };
  for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
    if ((sheet.ownerNode as Element | null)?.id === "__be-hov-css") continue;
    try { walk(sheet.cssRules, (c) => c); } catch { /* another origin's: not ours to read */ }
  }
  let tag = doc.getElementById("__be-hov-css");
  if (!tag) { tag = doc.createElement("style"); tag.id = "__be-hov-css"; doc.head.append(tag); }
  const css = said.join("\n");
  if (tag.textContent !== css) tag.textContent = css;
}
export const unhover = (el: Element | undefined) => { for (let n = el ?? null; n; n = n.parentElement) n.removeAttribute(HOV); };

/** Only the look of a hover: for a mirror, whose page runs nothing. */
export function markHover(win: Window & typeof globalThis, el: Element) {
  const was = hoveredIn.get(win);
  if (was === el) return;
  unhover(was);
  hoveredIn.set(win, el);
  for (let n: Element | null = el; n; n = n.parentElement) n.setAttribute(HOV, "");
}
/** Hovered, as a person's pointer comes onto it and leaves what it was on: a tooltip, a hover card. */
export const hoveredIn = new WeakMap<Window, Element>();
export function hoverIn(win: Window & typeof globalThis, el: Element | null) {
  const was = hoveredIn.get(win);
  if (was === el) return;
  unhover(was);
  if (!el) { hoveredIn.delete(win); return; }
  for (let n: Element | null = el; n; n = n.parentElement) n.setAttribute(HOV, "");
  if (was?.isConnected) {
    const at = centre(win, was);
    for (const type of ["pointerout", "pointerleave", "mouseout", "mouseleave"]) was.dispatchEvent(new (type.startsWith("pointer") ? win.PointerEvent : win.MouseEvent)(type, { ...at, bubbles: !type.endsWith("leave") }));
  }
  hoveredIn.set(win, el);
  const at = centre(win, el);
  for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter"]) el.dispatchEvent(new (type.startsWith("pointer") ? win.PointerEvent : win.MouseEvent)(type, { ...at, bubbles: !type.endsWith("enter") }));
}

/**
 * The pointer shown in every other frame, as the Playground's frames show it: a dot on the same element, at the
 * same place in it (its share of the element's box); off any, at the same share of the page.
 */
export function ghostIn(doc: Document, at: [number, number] | null) {
  let dot = doc.getElementById("__be-ghost");
  if (!at) return dot?.remove();
  if (!dot) {
    dot = doc.createElement("div");
    dot.id = "__be-ghost";
    dot.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:rgb(120 120 120 / .45);box-shadow:0 0 0 1.5px rgb(255 255 255 / .8)";
    doc.documentElement.append(dot);
  }
  dot.style.left = `${at[0]}px`;
  dot.style.top = `${at[1]}px`;
}
export let ghostQueued = 0;
export let middleDown = false;
export function ghosts(from: HTMLIFrameElement, e: PointerEvent | null) {
  if (!e) { for (const f of frames()) if (f.iframe !== from && f.iframe.contentDocument) ghostIn(f.iframe.contentDocument, null); return; }
  if (ghostQueued) return;
  const target = e.target as Element, x = e.clientX, y = e.clientY;
  const own = from.contentWindow!;
  ghostQueued = requestAnimationFrame(() => {
    ghostQueued = 0;
    const w = target?.isConnected ? whereOf(target) : null;
    const r = target?.getBoundingClientRect?.();
    const share = r && r.width && r.height ? [(x - r.left) / r.width, (y - r.top) / r.height] : null;
    for (const f of frames()) {
      const doc = f.iframe.contentDocument, win = f.iframe.contentWindow;
      if (f.iframe === from || !doc?.documentElement || !win) continue;
      const el = w && share ? findIn(doc, w) : null;
      const b = el?.getBoundingClientRect();
      ghostIn(doc, b && b.width ? [b.left + share![0]! * b.width, b.top + share![1]! * b.height] : [(x / own.innerWidth) * win.innerWidth, (y / own.innerHeight) * win.innerHeight]);
    }
  });
}

/** A frame scrolled by another, until when: its own scroll events then are the echo, not the person's. */
export const echoUntil = new WeakMap<Window, number>();

/** The name a targeted element goes by: the component its source writes (Sidebar, AppHeader), else its tag. */
export const nameAt = (el: HTMLElement) => {
  const p = partOf(el);
  return el.dataset.beName || (p && tree.peek().find((n) => key(n.part) === key(p))?.part.name) || el.tagName.toLowerCase();
};
/** The elements each frame's boxes are rendered round: the one under the pointer and the one picked. */
export const boxed = new WeakMap<Document, { hover: HTMLElement | null; picked: HTMLElement | null }>();
/**
 * A component outlined, over everything on the page: a rounded box round it
 * and its name in a rounded label on its top edge, one piece. Hover thin,
 * picked thicker; kept in place as the page scrolls or resizes (see `reboxes`).
 */
export function boxOn(doc: Document, which: "hover" | "picked", el: HTMLElement | null) {
  const now = boxed.get(doc) ?? { hover: null, picked: null };
  now[which] = el;
  boxed.set(doc, now);
  drawBox(doc, which, el);
}
export function drawBox(doc: Document, which: "hover" | "picked", el: HTMLElement | null) {
  const id = `__be-${which}`;
  let box = doc.getElementById(id);
  // Hovering what is picked: its box says it already.
  if (!el || !el.isConnected || (which === "hover" && el === boxed.get(doc)?.picked)) return box?.remove();
  if (!box) {
    box = doc.createElement("div");
    box.id = id;
    const w = which === "picked" ? 2 : 1.5;
    box.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:${w}px solid #0d99ff;border-radius:6px`;
    const label = doc.createElement("span");
    label.style.cssText = `position:absolute;left:${-w}px;bottom:calc(100% + 2px);padding:1px 7px;border-radius:5px;background:#0d99ff;color:#fff;font:600 11px/16px ui-sans-serif,system-ui,sans-serif;white-space:nowrap`;
    box.append(label);
    doc.documentElement.append(box);
  }
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const label = box.firstElementChild as HTMLElement;
  label.textContent = nameAt(el);
  // No room above (the top of the page): the label inside, on its top edge.
  label.style.bottom = r.top >= 20 ? "calc(100% + 2px)" : "auto";
  label.style.top = r.top >= 20 ? "auto" : "2px";
}
/** The boxes moved with what they are round. */
export const reboxes = (doc: Document) => {
  const now = boxed.get(doc);
  if (!now) return;
  drawBox(doc, "picked", now.picked);
  drawBox(doc, "hover", now.hover);
};

/** Where a frame's page is: its path, query and hash. */
export const addressOf = (w: Window) => w.location.pathname + w.location.search + w.location.hash;
/** One frame moved to another page: the others taken there too, by the hash alone when only it changed (no reload). */
export function follow(from: HTMLIFrameElement) {
  const w = from.contentWindow;
  if (!w) return;
  const to = addressOf(w);
  for (const f of frames()) {
    const other = f.iframe.contentWindow;
    if (f.iframe === from || !other) continue;
    // A mirror follows by being re-rendered; to another page (not only its hash), a real one again, to see
    // whether that page is laid out as the live one's.
    if (f.mirror) {
      if (f.iframe.dataset.path !== w.location.pathname) unmirror(f, new URL(to, w.location.href).href);
      continue;
    }
    try {
      if (addressOf(other) === to) continue;
      if (other.location.pathname + other.location.search === w.location.pathname + w.location.search) other.location.hash = w.location.hash;
      else other.location.href = to;
    } catch { /* not ours */ }
  }
}

/** The data-src marks of a page, all of them: two pages with the same are laid out by the same code. */
export const marksOf = (doc: Document) => [...doc.querySelectorAll("[data-src]")].map((e) => e.getAttribute("data-src")).sort().join("|");
export const entryOf = (iframe: HTMLIFrameElement) => all.find((f) => f.iframe === iframe);
/** A real frame made a mirror of the live site: its page then only the live one's, rendered at its width. */
export function toMirror(f: (typeof all)[number], from: HTMLIFrameElement) {
  const src = from.contentDocument;
  if (!src?.head || f.mirror) return;
  f.mirror = true;
  f.from = from;
  f.iframe.dataset.path = src.defaultView?.location.pathname ?? "";
  const head = [...src.head.querySelectorAll("style, link[rel=stylesheet], meta[name=viewport]")].map((t) => t.outerHTML).join("");
  f.iframe.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><base href="${src.defaultView!.location.href.replace(/"/g, "&quot;")}">${head}</head><body></body></html>`;
}
export function unmirror(f: (typeof all)[number], to: string) {
  f.mirror = false;
  f.from = undefined;
  f.iframe.removeAttribute("srcdoc");
  f.iframe.src = to;
}
/** A mirror rendered as the live page is now: its body, its root's classes, its fields' values; its own scroll kept. */
export function reflect(f: (typeof all)[number]) {
  const src = (f.from?.isConnected ? f.from : live()?.iframe)?.contentDocument, doc = f.iframe.contentDocument;
  if (!src?.body || !doc?.body || !f.mirror) return;
  // Not under a person typing in it: rendered when they leave the field.
  const typing = doc.activeElement as HTMLElement | null;
  if (typing && typing !== doc.body && typing.matches("input, textarea, [contenteditable=true]")) return;
  const scroller = doc.scrollingElement, x = scroller?.scrollLeft ?? 0, y = scroller?.scrollTop ?? 0;
  doc.documentElement.className = src.documentElement.className;
  const theme = src.documentElement.getAttribute("data-theme");
  if (theme === null) doc.documentElement.removeAttribute("data-theme"); else doc.documentElement.setAttribute("data-theme", theme);
  doc.body.className = src.body.className;
  doc.body.setAttribute("style", src.body.getAttribute("style") ?? "");
  // The element hovered here, by where it is in the body: the same one hovered again in the new copy.
  const hoverWin = f.iframe.contentWindow as (Window & typeof globalThis) | null;
  const hovered = hoverWin ? hoveredIn.get(hoverWin) : undefined;
  const path: number[] = [];
  for (let n: Element | null = hovered?.isConnected ? hovered : null; n && n !== doc.body; n = n.parentElement) path.unshift([...(n.parentElement?.children ?? [])].indexOf(n));
  doc.body.innerHTML = src.body.innerHTML;
  // The classes the live page's runtime added as adopted sheets (not in its <style>s), copied as one.
  const adopted = [...src.adoptedStyleSheets].map((sh) => { try { return [...sh.cssRules].map((r) => r.cssText).join("\n"); } catch { return ""; } }).join("\n");
  let kept = doc.getElementById("__be-adopted");
  if (!kept) { kept = doc.createElement("style"); kept.id = "__be-adopted"; doc.head.append(kept); }
  if (kept.textContent !== adopted) kept.textContent = adopted;
  doc.body.querySelectorAll("script").forEach((n) => n.remove());
  // The live page's hover marks are its own (a pointer over it, or over a frame like it): copied, they stayed
  // for good — a row hovered once looked hovered here ever after. This mirror's own hover, put back.
  doc.body.querySelectorAll(`[${HOV}]`).forEach((n) => n.removeAttribute(HOV));
  if (hoverWin && hovered) {
    hoveredIn.delete(hoverWin);
    let again: Element | null = path.length ? doc.body : null;
    for (const i of path) again = again?.children[i] ?? null;
    if (again) markHover(hoverWin, again);
  }
  const theirs = src.body.querySelectorAll<HTMLInputElement>("input, textarea, select"), mine = doc.body.querySelectorAll<HTMLInputElement>("input, textarea, select");
  theirs.forEach((t, i) => { const m = mine[i]; if (!m) return; if (t.type === "checkbox" || t.type === "radio") m.checked = t.checked; else m.value = t.value; });
  // Pictures drawn in code (a chart's canvas) copied as they are now.
  const canvases = src.body.querySelectorAll("canvas"), copies = doc.body.querySelectorAll("canvas");
  canvases.forEach((c, i) => { try { if (c.width && c.height) copies[i]?.getContext("2d")?.drawImage(c, 0, 0); } catch { /* not ours to read */ } });
  applyLook(doc, untrack(() => wantDark(frameLook.get(f.iframe)?.())));
  scroller?.scrollTo(x, y);
  // The part picked outlined here too (its mark came with the copy).
  boxOn(doc, "picked", doc.querySelector<HTMLElement>("[data-be-picked]"));
}
export let reflecting = 0;
/** The mirrors of a real frame, re-rendered after it changed (once a frame, however many changes). */
export const reflectAll = (from: HTMLIFrameElement) => {
  queuedFrom.add(from);
  if (reflecting) return;
  reflecting = requestAnimationFrame(() => {
    reflecting = 0;
    for (const f of frames()) if (f.mirror && f.from && queuedFrom.has(f.from)) reflect(f);
    queuedFrom.clear();
  });
};
export const queuedFrom = new Set<HTMLIFrameElement>();

export type Answer = { status: number; statusText: string; headers: [string, string][]; body: string };
/** The frame the person last pressed or typed in: the one whose writes go to the server. */
export let workedIn: { frame: HTMLIFrameElement; at: number } | null = null;
/** Writes sent lately, by method and address: for the other frames' same writes to be answered with. */
export const writes: { key: string; frame: HTMLIFrameElement; at: number; done: Promise<Answer>; taken: Set<HTMLIFrameElement> }[] = [];
/**
 * Every real frame runs the app, so what is done in all of them was written once each (a message sent twice,
 * a reaction refused the second time). Only the frame worked in writes: another frame's write waits for the
 * same one (method and address; the body differs, an id or a time of its own) from there, and is answered
 * with its answer. None comes within 3 s (a write only that layout makes): sent after all.
 */
export function oneWrite(iframe: HTMLIFrameElement, win: Window & typeof globalThis) {
  const sent = win.fetch.bind(win);
  const answer = (a: Answer) => new win.Response([204, 205, 304].includes(a.status) ? null : a.body, { status: a.status, statusText: a.statusText, headers: a.headers });
  const send = (key: string, input: RequestInfo | URL, init?: RequestInit) => {
    const done = sent(input, init).then(async (res) => ({ status: res.status, statusText: res.statusText, headers: [...res.headers] as [string, string][], body: await res.clone().text() }));
    writes.push({ key, frame: iframe, at: Date.now(), done, taken: new Set() });
    return done.then(answer);
  };
  win.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? (input instanceof win.Request ? input.method : "GET")).toUpperCase();
    if (method === "GET" || method === "HEAD") return sent(input, init);
    const url = new URL(typeof input === "string" ? input : input instanceof win.URL ? input.href : (input as Request).url, win.location.href);
    const key = `${method} ${url.pathname}${url.search}`;
    const now = Date.now();
    while (writes.length && now - writes[0]!.at > 5000) writes.shift();
    const origin = workedIn && now - workedIn.at < 5000 ? workedIn.frame : null;
    if (!origin || origin === iframe || !origin.isConnected) return send(key, input, init);
    // Another frame's: the same write from the frame worked in, when it comes (it may be a moment behind).
    return new Promise<Response>((resolve) => {
      const since = now - 3000;
      const look = () => {
        const w = writes.find((x) => x.key === key && x.frame === origin && x.at >= since && !x.taken.has(iframe));
        if (w) { w.taken.add(iframe); return resolve(w.done.then(answer)); }
        if (Date.now() - now > 3000) return resolve(send(key, input, init));
        setTimeout(look, 50);
      };
      look();
    });
  }) as typeof fetch;
}

export function attach(iframe: HTMLIFrameElement) {
  const doc = iframe.contentDocument;
  if (!doc) return;
  const win = iframe.contentWindow!;
  const mirrored = !!entryOf(iframe)?.mirror;
  if (mirrored) {
    // Nothing in it goes anywhere of itself: a link, a form, done on the live site instead (below, as any frame's).
    doc.addEventListener("click", (e) => { if ((e.target as Element).closest?.("a[href], button[type=submit], [type=submit]")) e.preventDefault(); });
    doc.addEventListener("submit", (e) => e.preventDefault(), { capture: true });
    // The board's hands, as the dev script gives a real page's: the middle button drags the board (with Ctrl,
    // back to 100%), Ctrl or ⌘ and the wheel zoom it. A mirror runs no script of its own.
    const grip = doc.createElement("style");
    // Nothing in the page takes the pointer while the board is dragged: no hover redrawing it (and making garbage) on every move.
    grip.textContent = "html,html *{cursor:grabbing!important}body *{pointer-events:none!important}";
    doc.addEventListener("pointerdown", (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return boardHands.reset(...onPage(iframe, [e.clientX, e.clientY]));
      doc.documentElement.append(grip);
      boardHands.press(iframe, [e.clientX, e.clientY, e.screenX, e.screenY]);
    });
    doc.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
    doc.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); }, true);
    doc.addEventListener("pointermove", (e) => { if (e.buttons & 4) boardHands.drag(iframe, [e.clientX, e.clientY, e.screenX, e.screenY]); });
    doc.addEventListener("pointerup", (e) => { if (e.button === 1) { grip.remove(); boardHands.up(); } });
    // Let go anywhere — over the board, another frame, outside the window — the grip goes too:
    // left on, nothing in the mirror took the pointer again (no hover, no click) until it was reopened.
    const letGo = () => grip.remove();
    for (const target of [window, win]) {
      target.addEventListener("pointerup", letGo);
      target.addEventListener("blur", letGo);
    }
    doc.addEventListener("pointermove", (e) => { if (!(e.buttons & 4)) grip.remove(); });
    doc.addEventListener("wheel", (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      boardHands.wheel(iframe, [e.clientX, e.clientY], e.deltaY || e.deltaX);
    }, { passive: false });
    // Left a field it was typing in: rendered as the live page is.
    doc.addEventListener("focusout", () => setTimeout(() => { const f = entryOf(iframe); if (f) reflect(f); }, 0));
    reflect(entryOf(iframe)!);
  }
  // Each real frame runs the app, so what is done in all of them was written once each (a reaction added
  // twice, refused the second time). A write the same as one another frame has just made (the same method,
  // address and body, within 3 s) is not sent again: it is answered with what that one was answered.
  if (!mirrored) oneWrite(iframe, win as Window & typeof globalThis);
  for (const type of ["pointerdown", "keydown"]) doc.addEventListener(type, (e) => { if (e.isTrusted) workedIn = { frame: entryOf(iframe)?.mirror ? live()?.iframe ?? iframe : iframe, at: Date.now() }; }, { capture: true });
  // Opened on the screen left last time in Hawkeye (on this page), else at the root, whatever page the app
  // remembers: no hash, no query. Once, when the frame is first shown.
  if (!mirrored && iframe.dataset.opened === undefined) {
    iframe.dataset.opened = "";
    const last = lastScreen.peek(), hash = last.startsWith(win.location.pathname + "#") ? last.slice(win.location.pathname.length) : "";
    if (hash ? win.location.hash !== hash || win.location.search : win.location.hash || win.location.search) win.location.replace(win.location.pathname + hash);
  }
  // Its page followed by the other frames: a link, back and forward, the app's own navigation.
  const moved = () => follow(iframe);
  if (!mirrored) {
    win.addEventListener("hashchange", moved);
    win.addEventListener("popstate", moved);
    for (const how of ["pushState", "replaceState"] as const) {
      const was = win.history[how].bind(win.history);
      win.history[how] = (...a: Parameters<History["pushState"]>) => { was(...a); moved(); };
    }
    moved();
  }
  // A link out of the site (another address, a new tab, the admin) goes nowhere: where it would have gone is
  // said, as the Storyboard's Docs say it, with a way to open it. The site's own links are followed.
  // A mirror follows no link of its own: what is pressed in it is the live page's to do.
  if (mirrored) doc.addEventListener("click", (e) => (e.target as Element).closest?.("a[href]") && e.preventDefault());
  else doc.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented) return;
    const to = new URL(a.href, win.location.href);
    const out = to.origin !== win.location.origin || a.target === "_blank" || to.pathname.startsWith("/_/") || a.hasAttribute("download");
    if (!out) return;
    e.preventDefault();
    toastLink(a.target === "_blank" ? tr("Open link") : tr("Navigate to"), to.href);
  });
  appDark.set(ownLook(doc));
  applyLook(doc, untrack(() => wantDark(frameLook.get(iframe)?.())));
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.append(style);
  const cap = { capture: true };
  // Inside the part looked into, or anywhere when none is.
  const within = (el: HTMLElement | null) => {
    const focus = doc.querySelector("[data-be-focus]");
    return el && (!focus || (focus !== el && focus.contains(el))) ? el : null;
  };
  let hovered: HTMLElement | null = null;
  doc.addEventListener("pointermove", (e) => {
    if (e.buttons & 4 || !targeting.peek()) return;
    const el = within(componentAt(markOf(e.target)));
    if (el === hovered) return;
    hovered?.removeAttribute("data-be-hover");
    hovered = el;
    el?.setAttribute("data-be-hover", "");
    boxOn(doc, "hover", el);
  }, cap);
  doc.addEventListener("pointerleave", () => { hovered?.removeAttribute("data-be-hover"); hovered = null; boxOn(doc, "hover", null); });
  // Its hover looks, for hovers made from the other frames; read again as its styles change (a hot reload).
  hoverStyles(doc);
  new MutationObserver(() => hoverStyles(doc)).observe(doc.head, { childList: true, subtree: true, characterData: true });
  doc.addEventListener("sluurp:styles", () => hoverStyles(doc));
  // Hovered here for real: no hover left from another frame; left, the others' hovers let go.
  doc.addEventListener("pointerover", (e) => { if (e.isTrusted) hoverIn(win as Window & typeof globalThis, null); }, { capture: true });
  doc.documentElement.addEventListener("pointerleave", () => { for (const f of frames()) if (f.iframe !== iframe && f.iframe.contentWindow) hoverIn(f.iframe.contentWindow as Window & typeof globalThis, null); });
  // What opens and shuts a part of the page (the sidebar), changed here by the person however it was (its
  // button, its edge dragged, a key): the others made to say the same. Only after their own input here, so
  // the change made in the others (not the person's) is not sent back.
  if (!mirrored) {
    let touched = 0;
    for (const type of ["pointerdown", "pointerup", "keydown"]) doc.addEventListener(type, (e) => { if (e.isTrusted) touched = Date.now(); }, { capture: true });
    new MutationObserver((records) => {
      if (Date.now() - touched > 1500) return;
      for (const r of records) {
        const t = r.target as Element;
        if (!t.matches?.("[aria-controls][aria-expanded]")) continue;
        const where = whereOf(t), now = stateOf(t);
        if (!where || now === null) continue;
        for (const f of frames()) {
          if (f.iframe === iframe || f.mirror) continue;
          const d = f.iframe.contentDocument, w = f.iframe.contentWindow as (Window & typeof globalThis) | null;
          const el = d && findIn(d, where);
          if (w && el) toState(w, el, now);
        }
      }
    }).observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
  }
  // The pointer shown in the other frames; its own dot, if another frame left one here, gone.
  // Not while a button is held (the board dragged): finding the element in every frame on each move made it stutter.
  doc.addEventListener("pointermove", (e) => { if (e.isTrusted && !e.buttons && !middleDown) { ghostIn(doc, null); ghosts(iframe, e); } }, { capture: true, passive: true });
  // The middle button held (the board dragged): no hover or pointer matched in the other frames meanwhile.
  // Told apart from `buttons`, which Firefox leaves at 0 on the pointerover of such a drag.
  doc.addEventListener("pointerdown", (e) => { if (e.button === 1) middleDown = true; }, { capture: true });
  win.addEventListener("pointerup", (e) => { if (e.button === 1) middleDown = false; }, { capture: true });
  doc.documentElement.addEventListener("pointerleave", () => ghosts(iframe, null));
  doc.addEventListener("scroll", () => reboxes(doc), { capture: true, passive: true });
  win.addEventListener("resize", () => reboxes(doc));
  // Whatever else opens a popup, made in the other frames too: hover, a right click, typing, keys.
  let over: Element | null = null;
  doc.addEventListener("pointerover", (e) => {
    if (!e.isTrusted || e.buttons || middleDown || targeting.peek() || e.target === over) return;
    over = e.target as Element;
    // Its look everywhere (a mirror too); its effects (a tooltip, a hover card) on the real ones, events only there.
    inOthers(iframe, over, (w, el) => (entryOf(w.frameElement as HTMLIFrameElement)?.mirror ? markHover(w, el) : hoverIn(w, el)), true);
  }, cap);
  doc.addEventListener("contextmenu", (e) => {
    if (!e.isTrusted || targeting.peek()) return;
    inOthers(iframe, e.target as Element, (win, el) => el.dispatchEvent(new win.MouseEvent("contextmenu", { ...centre(win, el), button: 2 })));
  }, cap);
  doc.addEventListener("input", (e) => {
    const field = e.target as HTMLInputElement | HTMLTextAreaElement;
    if (!e.isTrusted || !("value" in field)) return;
    inOthers(iframe, field, (win, el) => {
      const other = el as HTMLInputElement;
      if (!("value" in other) || other.value === field.value) return;
      other.value = field.value;
      other.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
  }, cap);
  doc.addEventListener("keydown", (e) => {
    if (!e.isTrusted || targeting.peek() || !/^(Arrow\w+|Enter|Escape|Tab|Home|End| )$/.test(e.key)) return;
    inOthers(iframe, e.target as Element, (win, el) => {
      // Not focused there: that would take the keyboard from this frame.
      el.dispatchEvent(new win.KeyboardEvent("keydown", { key: e.key, code: e.code, shiftKey: e.shiftKey, bubbles: true, cancelable: true }));
    });
  }, cap);
  // Scrolled, the page or a part of it: the same part scrolled as far through in the others.
  doc.addEventListener("scroll", (e) => {
    if ((echoUntil.get(iframe.contentWindow!) ?? 0) > Date.now()) return;
    const box = (e.target === doc ? doc.scrollingElement : e.target) as Element | null;
    if (!box) return;
    const across = box.scrollWidth - box.clientWidth, down = box.scrollHeight - box.clientHeight;
    const at = [across > 0 ? box.scrollLeft / across : 0, down > 0 ? box.scrollTop / down : 0];
    const page = box === doc.scrollingElement;
    for (const f of frames()) {
      if (f.iframe === iframe || !f.iframe.contentWindow || !f.iframe.contentDocument) continue;
      const other = page ? f.iframe.contentDocument.scrollingElement : (() => { const w = whereOf(box); return w && findIn(f.iframe.contentDocument!, w); })();
      if (!other) continue;
      echoUntil.set(f.iframe.contentWindow, Date.now() + 150);
      other.scrollTo({ left: at[0]! * (other.scrollWidth - other.clientWidth), top: at[1]! * (other.scrollHeight - other.clientHeight), behavior: "instant" as ScrollBehavior });
    }
  }, cap);
  // A person's click (not one made here) made in every other frame too.
  doc.addEventListener("click", (e) => {
    if (e.isTrusted && !targeting.peek() && e.button === 0) mirror(iframe, e.target as Element);
  }, cap);
  // Targeting: the component clicked kept outlined in every frame, its code and data in the panel; still targeting.
  doc.addEventListener("click", async (e) => {
    if (!targeting.peek()) return;
    e.preventDefault();
    e.stopPropagation();
    // The page's components not read yet (it has only just rendered): read first.
    if (!tree.peek().length) await readTree();
    const at = within(componentAt(markOf(e.target)));
    const p = at && partOf(at);
    if (!at || !p) return;
    // Where it is written: the file its own markup inside comes from (its mark is where it is used).
    const inner = [...at.querySelectorAll<HTMLElement>("[data-src]")].find((m) => fileOf(m) !== p.file);
    const nth = [...doc.querySelectorAll(`[data-src="${CSS.escape(key(p))}"]`)].indexOf(at);
    picked.set({ ...p, name: nameAt(at), def: inner ? fileOf(inner) : undefined, nth, text: said(at) });
    wholeFile.set(false);
  }, cap);
  doc.addEventListener("submit", (e) => { if (targeting.peek()) e.preventDefault(); }, cap);
  doc.addEventListener("keydown", onKey);
  paint();
  // The components read again as the page renders itself (an app renders after it loads), once it settles.
  let soon = 0;
  let repaint = 0;
  let settle = 0;
  // The live site changed: its mirrors re-rendered. A real frame settled: a mirror, if its page is laid out as
  // the live one's.
  // Hawkeye's own marks (its boxes, the pointer's dot, its attributes) are not the page changing.
  const mine = (n: unknown) => { const el = n as { id?: string; closest?: (s: string) => unknown }; return (el.id ?? "").startsWith("__be-") || !!el.closest?.("[id^=__be-]"); };
  if (!mirrored) new MutationObserver((records) => {
    if (records.every((r) => mine(r.target) || (r.type === "attributes" && r.attributeName?.startsWith("data-be")) || (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(mine)))) return;
    if (all.some((f) => f.mirror && f.from === iframe)) reflectAll(iframe);
    // Every frame runs the site, as the Playground's run their story, kept together by what is done in one
    // being done in the others (no mirrors made).
    if (live()?.iframe === iframe || !MIRRORS) return;
    clearTimeout(settle);
    // Settled: a mirror of a wider real frame laid out the same way (the same marks), so one copy of the app
    // runs for all the frames alike (every phone, every tablet), not one each. Not one that others mirror.
    settle = setTimeout(() => {
      const f = entryOf(iframe);
      if (!f || f.mirror || !multi.peek() || all.some((m) => m.from === iframe)) return;
      const mine = marksOf(doc);
      if (!mine) return;
      const real = frames().filter((o) => o !== f && !o.mirror && o.iframe.contentDocument?.body);
      const w = iframe.clientWidth;
      const source = real
        .filter((o) => o.iframe.clientWidth > w || (o.iframe.clientWidth === w && all.indexOf(o) < all.indexOf(f)))
        .sort((a, b) => b.iframe.clientWidth - a.iframe.clientWidth)
        .find((o) => marksOf(o.iframe.contentDocument!) === mine);
      if (source) toMirror(f, source.iframe);
    }, 900) as unknown as number;
  }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  if (mirrored) return;
  new MutationObserver(() => {
    clearTimeout(soon);
    soon = setTimeout(readTree, 250) as unknown as number;
    // The part looked into, re-rendered by the app, is a new element: found and marked again.
    const lost = (levels.peek().length && !doc.querySelector("[data-be-focus]")) || (picked.peek() && !doc.querySelector("[data-be-picked]"));
    if (lost && !repaint) repaint = requestAnimationFrame(() => { repaint = 0; paint(); });
  }).observe(doc.body, { childList: true, subtree: true });
  setTimeout(readTree, 300);
}

export function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (picked()) picked.set(null);
  else if (targeting()) targeting.set(false);
  else if (levels().length) back();
}

/* ------------------------------------------------------------------- code */

/**
 * Where a component is written in its file, as lines (1-based, both ends in):
 * from `function Name` or `const Name =` to the line that closes it at the
 * start of a line, as formatted code has it. `null` when it is not there.
 */
export function definition(text: string, name: string): [number, number] | null {
  const lines = text.split("\n");
  const starts = new RegExp(`^(export\\s+)?(default\\s+)?(async\\s+)?(function\\s+${name}\\b|(const|let)\\s+${name}\\s*[=:])`);
  const a = lines.findIndex((l) => starts.test(l));
  if (a < 0) return null;
  if (/;\s*$/.test(lines[a]!)) return [a + 1, a + 1];
  const b = lines.findIndex((l, i) => i > a && /^[)}\]]/.test(l));
  return b < 0 ? null : [a + 1, b + 1];
}

/** Lines cut out of a file, moved left by the indent they all share. */
export const unindented = (lines: string[]) => {
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
};

/** A component called as a function (`SidebarMenuGroup({…})`) at a byte offset: to where its brackets close, as bytes. */
export function callSpan(text: string, at: number): [number, number] | undefined {
  if (at < 0) return undefined;
  const enc = new TextEncoder();
  const from = new TextDecoder().decode(enc.encode(text).slice(0, at)).length;
  if (!/^[A-Z]\w*\(/.test(text.slice(from, from + 80))) return undefined;
  let depth = 0, quote = "";
  for (let i = text.indexOf("(", from); i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) return [at, at + enc.encode(text.slice(from, i + 1)).length];
  }
  return undefined;
}

/** The code that draws a part: its lines only, numbered as in the file; or the whole file. A component targeted: where it is written. */
/* ------------------------------------------------------------------- data */

/**
 * What a part shows, by who owns it (the three layers): the address the browser is at (navigation),
 * what the server said (content: collections, sync, server functions), what the components keep
 * themselves (local state: their signals).
 */
export type Layer = "Navigation" | "Content" | "Local state";
/** `waiting`: a synced list whose rows are still on their way (what shows may be kept from before, or nothing yet). */
export type Found = { source: string; where: string; data: unknown; all?: boolean; layer?: Layer; waiting?: boolean; from?: string[] };
export const LAYERS: Layer[] = ["Navigation", "Content", "Local state"];

/** Strings of a value, for finding which records a part shows. */
export const words = (v: unknown, out: string[] = [], least = 3): string[] => {
  if (typeof v === "string" && v.trim().length >= least) out.push(v.trim());
  else if (typeof v === "number" && Math.abs(v) >= 10) out.push(String(v));
  else if (v && typeof v === "object") for (const x of Object.values(v)) words(x, out, least);
  return out;
};
export const rowsOf = (d: any): any[] | null => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : null);

/** The data the page read and the part shows: the records whose words are on it, by where they came from. */
export function dataOf(everything = false): Found[] {
  const win = live()?.iframe.contentWindow as any;
  const doc = live()?.iframe.contentDocument;
  // A frame between pages has no body yet: nothing read from it this time.
  if (!win || !doc?.body) return [];
  const part = everything ? null : inDoc(doc, shown());
  const text = (part ?? doc.body).innerText ?? "";
  // A component targeted: only what it (or what is inside it) shows, found as whole words on it. The part's words
  // as a set, read once: a value of one word is a lookup, not a pattern built and run over the page for each.
  const tokens = new Set(text.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const asked = new Map<string, boolean>();
  const onPart = (w: string) => {
    const known = asked.get(w);
    if (known !== undefined) return known;
    const one = !/[^\p{L}\p{N}]/u.test(w);
    const yes = one
      ? tokens.has(w)
      : text.includes(w) && new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(text);
    asked.set(w, yes);
    return yes;
  };
  const narrow = (rows: any[]) => (part ? rows.filter((r) => words(r, [], 2).some(onPart)) : rows);
  /** The parts of a value the component shows: its values on it, the objects and lists holding them; `undefined` for none. */
  const pick = (v: unknown): unknown => {
    if (typeof v === "string") return v.trim().length >= 2 && onPart(v.trim()) ? v : undefined;
    if (typeof v === "number") return Math.abs(v) >= 10 && onPart(String(v)) ? v : undefined;
    if (Array.isArray(v)) {
      const out = v.map(pick).filter((x) => x !== undefined);
      return out.length ? out : undefined;
    }
    if (v && typeof v === "object") {
      const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pick(x)] as const).filter(([, x]) => x !== undefined));
      return Object.keys(out).length ? out : undefined;
    }
    return undefined;
  };
  const found: Found[] = [];
  // Plain data: the props an island was given.
  const island = part?.closest("sluurp-island");
  if (island) {
    const raw = island.querySelector('script[type="application/json"]')?.textContent ?? island.getAttribute("props");
    try { found.push({ source: "props", where: island.getAttribute("src") ?? "island", data: JSON.parse(raw ?? "null") }); } catch { /* not JSON */ }
  }
  for (const l of win.__sluurpLive ?? []) {
    const rows = narrow(l.rows());
    const waiting = l.ready ? !l.ready() : false;
    if (rows.length || (waiting && !part)) found.push({ source: "sync", where: l.collection, data: rows, waiting, from: l.from });
  }
  // Server functions, each by its name (`notes.tsx · recent`), handed on with the page or called.
  const called = new Set<string>();
  for (const c of [...(win.__sluurpCalls ?? [])].reverse()) {
    const where = `${String(c.path).split("/").pop()} · ${c.name}`;
    if (called.has(where)) continue;
    called.add(where);
    const rows = rowsOf(c.result);
    const kept = rows ? narrow(rows) : part ? pick(c.result) : c.result;
    if (kept !== undefined && (!Array.isArray(kept) || kept.length)) found.push({ source: "function", where, data: kept, from: c.from });
  }
  const seen = new Set<string>();
  for (const r of [...(win.__sluurpData ?? [])].reverse()) {
    if (seen.has(r.url) || /^POST \/api\/rpc/.test(r.url)) continue;
    seen.add(r.url);
    const rows = rowsOf(r.data);
    const kept = rows ? narrow(rows) : part ? pick(r.data) : r.data;
    if (kept && (!Array.isArray(kept) || kept.length)) found.push({ source: /\/api\/collections\//.test(r.url) ? "collection" : "API", where: r.url, data: kept, from: r.from });
  }
  const content: Found[] = found;
  if (everything) return content;
  // The address: the page, its route (the hash's parts) and its query.
  const loc = win.location as Location;
  const route = loc.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const whole = { path: loc.pathname, route, query: Object.fromEntries(new URLSearchParams(loc.search)) };
  const shownAddress = part ? pick(whole) : whole;
  const address: Found[] = shownAddress === undefined ? [] : [{ layer: "Navigation", source: "address", where: loc.pathname + loc.search + loc.hash, data: shownAddress }];
  // The signals kept by the part's components and the modules rendering it, nearest first.
  const state: Found[] = [];
  const hmr = win.__sluurp_hmr as { signals?: (file: string) => Record<string, unknown> } | undefined;
  const plain = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== "function" && !(v instanceof (win.Node as typeof Node))));
  const add = (where: string, values: Record<string, unknown>) => {
    const all = plain(values);
    const data = part ? (pick(all) as Record<string, unknown> | undefined) ?? {} : all;
    if (Object.keys(data).length && !state.some((s) => s.where === where)) state.push({ layer: "Local state", source: "signals", where, data });
  };
  const files = [...new Set([...(part ? [part] : []), ...(part ?? doc).querySelectorAll("[data-src]")].map(fileOf).filter(Boolean))];
  for (let el: Element | null = part ?? doc.body; el && state.length < 5; el = el.parentElement) {
    const c = (el as Element & { __sluurpComponent?: { name: string; own: Map<string, unknown> } }).__sluurpComponent;
    if (c?.own.size) add(c.name, Object.fromEntries([...c.own].map(([k, v]) => [k, typeof v === "function" && "peek" in v ? (v as { peek: () => unknown }).peek() : v])));
    const f = fileOf(markOf(el));
    if (f && !files.includes(f)) files.push(f);
  }
  for (const f of files) if (state.length < 5 && hmr?.signals) add(f, hmr.signals(f));
  return [...address, ...content.map((f) => ({ ...f, layer: "Content" as Layer })), ...state];
}

/**
 * Where a row of data shows, outlined in every frame: the elements the app's source writes whose
 * words include a value of it, or the collection's own name (a "Drafts" item, of drafts), the
 * innermost such, not all that hold it.
 */
export function showUses(f: Found | null) {
  for (const fr of frames()) {
    const doc = fr.iframe.contentDocument;
    if (!doc) continue;
    doc.querySelectorAll("[data-be-uses]").forEach((e) => e.removeAttribute("data-be-uses"));
    if (!f) continue;
    const name = /\/api\/collections\/([^/?]+)/.exec(f.where)?.[1] ?? (f.source === "sync" ? f.where : "");
    // Two letters are enough (a class, "4A"): matched as whole words only.
    const look = [...new Set([...words(f.data, [], 2), ...(name ? [name.replace(/^_/, "")] : [])].map((w) => w.toLowerCase()).filter((w) => w.length >= 2))].slice(0, 400);
    if (!look.length) continue;
    const scope = (doc.querySelector("[data-be-focus]") ?? doc.body) as HTMLElement;
    // Whole words and whole phrases only: a short value inside a longer name ("app" in "Krabappel") is not it.
    const says = (el: Element) => {
      const words = (x: string) => ` ${x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
      const t = words(el.textContent ?? "");
      return look.some((w) => t.includes(words(w)));
    };
    let n = 0;
    for (const el of scope.querySelectorAll<HTMLElement>("[data-src]")) {
      if (n > 60) break;
      if (!says(el) || [...el.querySelectorAll("[data-src]")].some(says)) continue;
      el.setAttribute("data-be-uses", "");
      n++;
    }
  }
}

/** The Data rows opened, by where they came from: kept as the list is read again. */
export const opened = new Set<string>();
/** Bumped as a row is opened or closed: its code is made only while it is open. */
export const openings = signal(0);

/* ----------------------------------------------------------------- screen */


/** A frame of the board: the page shown in it, cut to the part looked into, centred. */
/**
 * The pages' look. Unlike the Playground's frames, a page of the app has a look of its own: "page"
 * leaves it be, the toggle gives the other one, a frame's own colour scheme wins.
 */
/** The app dark on its own, read from a page as it loads, before anything is changed on it. */
export const appDark = signal(false);
export const ownLook = (doc: Document) => {
  const root = doc.documentElement;
  if (root.dataset.beWas === undefined) root.dataset.beWas = (root.dataset.theme ? root.dataset.theme === "dark" : root.classList.contains("dark")) ? "dark" : "light";
  return root.dataset.beWas === "dark";
};
/** Dark, light, or (null) as the app renders it. */
export const wantDark = (own?: "light" | "dark") => (own ? own === "dark" : null);
export const applyLook = (doc: Document | null | undefined, dark: boolean | null) => {
  if (!doc?.documentElement) return;
  const was = ownLook(doc);
  lookOf(doc, dark === null ? was : dark);
};

/** A frame's own colour scheme (its ⋯ menu), by its page. */
export const frameLook = new WeakMap<HTMLIFrameElement, () => "light" | "dark" | undefined>();

/** The page as a graph in place of the frames (they keep running under it): its data from the server, through its components, to the person. */
export const graphShown = signal<boolean>(false);
/** The frames as somebody signed out: named so, they keep their own sign-in (none; see AuthStore in sluurp.js). */
export const signedOut = signal(false);
/** The screen the frames were on, opened again next time. */
export const lastScreen = pref<string>("birds-eye.screen", "");

/** The graph's components unfolded (+): their children shown. None at first: the top-level ones only. Kept as the code is edited. */
export const graphOpen = signal<Set<string>>(new Set());
/** Each page's Graph as it was left, in the admin's own settings: what is unfolded, nodes moved, the view, the pins. */
export type SavedPin = { id: string; left: number; top: number; zoom: number; w: string; h: string; cw?: number; ch?: number };
export type SavedGraph = { open: string[]; nudged: [string, { dx: number; dy: number }][]; view: { x: number; y: number; z: number } | null; pins: SavedPin[]; at?: number };
export const graphLayouts = pref<Record<string, SavedGraph>>("birds-eye.graph", {});
/** The board beside the Graph: pins from any screen, kept together (a copy of each as last drawn, live again on its screen). */
export type BoardPin = SavedPin & { mark: string; spot?: string; name: string; html: string; css: string; page?: string };
/** Where an element sits, as an edit leaves it: its file, its tag, and which of that file's such tags it is. */
export const spotOf = (el: Element) => {
  const file = fileOf(el), tag = el.tagName;
  const alike = [...el.ownerDocument.querySelectorAll(`[data-src^="${CSS.escape(file)}@"]`)].filter((e) => e.tagName === tag && fileOf(e) === file);
  return `${file}|${tag}|${alike.indexOf(el)}`;
};
/** A board pin's element found again: by its mark while that still names the same spot, else by its spot. */
export const findPinned = (doc: Document, mark: string | null, spot: string | null) => {
  const shown = (c: HTMLElement) => c.getBoundingClientRect().width > 0;
  const byMark = mark ? [...doc.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(mark)}"]`)].find(shown) : undefined;
  if (byMark && (!spot || spotOf(byMark) === spot)) return byMark;
  if (!spot) return byMark;
  const [file, tag, nth] = spot.split("|");
  const alike = [...doc.querySelectorAll<HTMLElement>(`[data-src^="${CSS.escape(file!)}@"]`)].filter((e) => e.tagName === tag && fileOf(e) === file);
  const el = alike[Number(nth)];
  return el && shown(el) ? el : undefined;
};
export const boardKept = pref<{ view: { x: number; y: number; z: number }; pins: BoardPin[] }>("birds-eye.board", { view: { x: 0, y: 0, z: 1 }, pins: [] });
export const boardWidth = pref<number>("birds-eye.board-width", 480);
export const boardOpen = pref<boolean>("birds-eye.board-open", true);
/** A node clicked in the graph: only its flow shown. With the ones clicked before, for the back button (each with its part, when a component). */
export const flowLocked = signal<{ id: string; part?: Part } | null>(null);
export const flowTrail = signal<({ id: string; part?: Part } | null)[]>([]);
/** The flow shown before: the node clicked before this one, or the whole graph; its component targeted again. */
export const flowBack = () => {
  const trail = flowTrail.peek();
  const was = trail[trail.length - 1] ?? null;
  flowTrail.set(trail.slice(0, -1));
  flowLocked.set(was);
  if (was?.part) { targeting.set(true); picked.set(was.part); }
  else picked.set(null);
};

export type GNode = { id: string; label: string; depth: number; part: Part; count: number; el: HTMLElement; interactive: boolean };
export type GSource = { id: string; label: string; kind: string; writable: boolean };
export type GEdge = { from: string; to: string; both: boolean; kind: "server" | "user" };
export const INTERACTIVE = "a[href],button,input,textarea,select,[contenteditable=true],[role=button],[role=switch],[role=checkbox],[role=tab]";

/** What the page is made of now, and how data goes through it. */
export function graphOf(): { nodes: GNode[]; sources: GSource[]; edges: GEdge[]; tree: [string, string][] } {
  const doc = live()?.iframe.contentDocument;
  const empty = { nodes: [], sources: [], edges: [], tree: [] };
  if (!doc?.body) return empty;
  // The components, as the tree has them; the copies of one (a list's rows) folded into one node.
  const nodes: GNode[] = [], tree: [string, string][] = [], stack: GNode[] = [];
  const byEl = new Map<Element, GNode>();
  const all = tree_();
  // Every copy its own node (a menu's eleven items, eleven nodes), in the page's order: the tree meets them
  // as the page has them, so the n-th of a mark here is the n-th in the page.
  const seenOf = new Map<string, number>();
  // Named by where it sits (its file and tag, under its parent), not by its byte offset: kept layouts survive edits.
  const pathSeen = new Map<string, number>();
  const copiesOf = new Map<string, HTMLElement[]>();
  all.forEach((n) => {
    stack.length = Math.min(stack.length, n.depth);
    const parent = stack[stack.length - 1] ?? null;
    const k = key(n.part);
    const c = seenOf.get(k) ?? 0;
    seenOf.set(k, c + 1);
    let copies = copiesOf.get(k);
    if (!copies) copiesOf.set(k, (copies = [...doc.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(k)}"]`)]));
    const el = copies[c];
    const at = `${parent?.id ?? ""}>${n.part.file}:${n.part.name}`;
    const nth = pathSeen.get(at) ?? 0;
    pathSeen.set(at, nth + 1);
    const id = `${at}#${nth}`;
    if (!el || nodes.length >= 160) { stack.push({ id } as GNode); return; }
    const node: GNode = { id, label: n.part.name, depth: n.depth, part: { ...n.part, nth: c }, count: 1, el, interactive: false };
    nodes.push(node);
    if (parent && nodes.some((x) => x.id === parent.id)) tree.push([parent.id, id]);
    stack.push(node);
  });
  // Copies the source cannot tell apart (one line drawing many): each named by what it shows.
  for (const n of nodes) {
    if ((seenOf.get(key(n.part)) ?? 0) < 2) continue;
    // Its first line (a folder by its heading, not all it holds); its lines apart by commas where the first is too short to say it.
    const lines = (n.el.innerText ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    const said = lines.filter((l) => /[\p{L}\p{N}]/u.test(l));
    const words = said[0] && said[0].length >= 2 ? said[0] : said.slice(0, 3).join(", ");
    if (words) n.part = { ...n.part, id: words.length > 28 ? `${words.slice(0, 27)}…` : words };
  }
  for (const node of nodes) byEl.set(node.el, node);
  /** The innermost component an element is in. */
  const nodeOf = (el: Element | null) => { for (let up = el; up; up = up.parentElement) { const n = byEl.get(up); if (n) return n; } return null; };
  // What a person can act on: the innermost component holding it.
  for (const el of [...doc.body.querySelectorAll(INTERACTIVE)].slice(0, 600)) { const n = nodeOf(el); if (n) n.interactive = true; }
  // Where the data comes from, and which components show it (the innermost ones whose words it is).
  const sources: GSource[] = [], edges: GEdge[] = [];
  const texts = new Map(nodes.map((n) => [n, n.el.innerText ?? ""]));
  const whole = (text: string, w: string) => text.includes(w) && new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(text);
  const shownBy = new Map<GNode, Set<string>>();
  // The files each node's markup comes from (its own mark and those inside it): which code draws it.
  const filesOf = new Map(nodes.map((n) => [n, new Set([fileOf(n.el), ...[...n.el.querySelectorAll("[data-src]")].map(fileOf)])]));
  const read = dataOf(true).map((f) => {
    const label = f.source === "sync" || f.source === "function" ? f.where : f.source === "collection" ? (/\/api\/collections\/([^/?]+)/.exec(f.where)?.[1] ?? f.where) : f.where.replace(/\?.*$/, "");
    return { f, id: `${f.source}:${label}`, label, said: [...new Set(words(f.data, [], 3))].slice(0, 300) };
  });
  // A value several sources hold (the school's name, in its record and in its feeds) counts for the most
  // particular of them, the one saying least: it is where the page most likely took it from.
  const holders = new Map<string, typeof read>();
  for (const r of read) for (const w of r.said) holders.set(w, [...(holders.get(w) ?? []), r]);
  const owner = (w: string) => holders.get(w)!.reduce((a, b) => (b.said.length < a.said.length ? b : a));
  for (const r of read) {
    if (sources.some((x) => x.id === r.id)) continue;
    const writable = r.f.source === "sync" || r.f.source === "collection" || r.f.source === "function";
    const said = r.said.filter((w) => owner(w) === r);
    let showing = nodes.filter((n) => said.some((w) => whole(texts.get(n)!, w)));
    // Where it is known which code asked for it: only what that code renders (when any of it shows the data).
    const asked = (r.f.from ?? []).filter((f) => nodes.some((n) => filesOf.get(n)!.has(f)));
    if (asked.length) {
      const drawn = showing.filter((n) => asked.some((f) => filesOf.get(n)!.has(f)));
      if (drawn.length) showing = drawn;
    }
    // Only the innermost: a component whose child shows it too passes it on.
    const innermost = showing.filter((n) => !showing.some((m) => m !== n && m.id.startsWith(`${n.id}>`)));
    sources.push({ id: r.id, label: r.label, kind: r.f.source, writable });
    for (const n of innermost) {
      edges.push({ from: r.id, to: n.id, both: writable && n.interactive, kind: "server" });
      shownBy.set(n, (shownBy.get(n) ?? new Set()).add(r.id));
    }
  }
  // To the person: what they can act on (both ways), and what shows them data (one way).
  for (const n of nodes) if (n.interactive || shownBy.has(n)) edges.push({ from: n.id, to: "user", both: n.interactive, kind: "user" });
  return { nodes, sources, edges, tree };
}
/** The tree read, for `graphOf` (a name apart from its local). */
export const tree_ = () => tree();

// All on the canvas's 16 px grid: nodes, pins and previews line up.
export const ROW = 32, CHIP = 176, INDENT = 16, TOP = 16;
export const onGrid = (v: number) => Math.round(v / 16) * 16;

/** Each page's theme variables, read once for a look of it. */
export const pageVars = new WeakMap<Document, { look: string; vars: string }>();
/** Each page's styles, as tags to put beside a copy of one of its parts (links made absolute). */
export const pageStyles = new WeakMap<Document, string>();
export const pageAdopted = new WeakMap<Document, number>();
/**
 * A component as its page renders it, for a tooltip: copied out of the frame, with the page's stylesheets
 * and its theme's variables, in a shadow root of its own so neither the admin's styles nor the page's
 * reach the other; scaled down to fit. `null` when it is not on screen.
 */
/** `overlay`: what opened over the page (a dialog, a menu), rendered as it is there — its opening animation too: its shadow in room round it, over the page dimmed. */
/**
 * A copy put among copies of the element's parents, as the page has them: their classes and attributes, no
 * box of their own (`display: contents`). Rules that ask where it is (`group-data-[collapsible=icon]:hidden`,
 * a parent's state) then hold for the copy as they do on the page.
 */
export function inContext(el: Element, copy: Element, doc: Document): Element {
  // Opened out: a parent collapsed (a sidebar to its icons) is copied as expanded, so the whole of it shows.
  const open = (name: string, value: string) => (name === "data-collapsible" ? "" : name === "data-state" && value === "collapsed" ? "expanded" : value);
  let inner = copy;
  for (let a = el.parentElement; a && a !== el.ownerDocument.body && a !== el.ownerDocument.documentElement; a = a.parentElement) {
    const wrap = doc.createElement(a.tagName.toLowerCase() === "html" ? "div" : a.tagName.toLowerCase());
    for (const at of a.attributes) if (at.name !== "id" && at.name !== "style" && !at.name.startsWith("data-be")) wrap.setAttribute(at.name, open(at.name, at.value));
    wrap.setAttribute("style", "display:contents");
    wrap.append(inner);
    inner = wrap;
  }
  return inner;
}

/** A pin's grips: each side and corner, [which way it widens, which way it grows, where it is]. The corner shown, the rest felt. */
export const RESIZE_GRIPS: [number, number, string][] = [
  [1, 1, "right-0 bottom-0 size-3 cursor-nwse-resize rounded-br-md border-r-2 border-b-2 border-foreground/60 opacity-0 transition-opacity group-hover/pin:opacity-100"],
  [-1, -1, "left-0 top-0 size-3 cursor-nwse-resize"],
  [1, -1, "right-0 top-0 size-3 cursor-nesw-resize"],
  [-1, 1, "left-0 bottom-0 size-3 cursor-nesw-resize"],
  [1, 0, "right-0 top-3 bottom-3 w-1.5 cursor-ew-resize"],
  [-1, 0, "left-0 top-3 bottom-3 w-1.5 cursor-ew-resize"],
  [0, 1, "bottom-0 left-3 right-3 h-1.5 cursor-ns-resize"],
  [0, -1, "top-0 left-3 right-3 h-1 cursor-ns-resize"],
];

export function previewOf(el: HTMLElement, roomW = 228, roomH = 180, overlay = false, width?: number, height?: number): HTMLElement | null {
  const doc = el.ownerDocument;
  if (!el.isConnected || !doc.body) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  // The page's sheets, and the ones its runtime added for the classes it fetched as it rendered (adopted, not in
  // a <style>: without them a dialog lost its max-width). Read again when those have grown.
  const adoptedRules = doc.adoptedStyleSheets.reduce((n, sh) => { try { return n + sh.cssRules.length; } catch { return n; } }, 0);
  let styles = pageStyles.get(doc);
  if (styles === undefined || pageAdopted.get(doc) !== adoptedRules) {
    const adopted = doc.adoptedStyleSheets.map((sh) => { try { return [...sh.cssRules].map((r) => r.cssText).join(""); } catch { return ""; } }).join("");
    styles = [...doc.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')]
      .filter((t) => !t.id.startsWith("__be-"))
      .map((t) => (t instanceof (doc.defaultView as Window & typeof globalThis).HTMLLinkElement ? `<link rel="stylesheet" href="${t.href}">` : t.outerHTML))
      .join("") + (adopted ? `<style>${adopted}</style>` : "");
    pageStyles.set(doc, styles);
    pageAdopted.set(doc, adoptedRules);
  }
  // As narrow as it can be without its parts running into each other (a row's two ends brought together),
  // never wider than on the page: measured in the page itself, a copy out of sight for a moment.
  const probe = el.cloneNode(true) as HTMLElement;
  probe.removeAttribute("id");
  probe.setAttribute("data-be-probe", "");
  probe.style.cssText += ";position:fixed;left:-100000px;top:0;right:auto;bottom:auto;transform:none;translate:none;visibility:hidden;margin:0;width:max-content;max-width:none";
  const probed = inContext(el, probe, doc);
  probed.setAttribute("data-be-probe", "");
  doc.body.append(probed);
  const natural = probe.getBoundingClientRect().width;
  // In a collapsed parent it is drawn opened out, as wide as it wants (the collapsed width was the icons').
  const collapsed = !!el.closest('[data-collapsible="icon"], [data-state="collapsed"]');
  // A width given (a pin resized by hand): laid out at it, as the page would at that width.
  const w = width ? Math.max(40, Math.round(width)) : collapsed ? Math.ceil(natural) : Math.min(r.width, Math.ceil(natural) + (natural < r.width - 24 ? 16 : 0));
  probe.style.width = `${w}px`;
  // A height given too (a pin resized): the component laid out to fill it, as a full-height view does.
  // Not a dialog's: it is its own height on the page, and stretched its rows spread apart.
  let h = height && !overlay ? Math.max(40, Math.round(height)) : probe.getBoundingClientRect().height || r.height;
  probed.remove();
  // As rendered on the page, 1:1, however large: the board has no edge for it to fit in.
  // A menu (not a dialog) is itself alone: no dimmed ground, no room round it — each time it is drawn.
  const menu = overlay && !el.matches('[role=dialog], [role=alertdialog]');
  const room = overlay && !menu ? 24 : 0;
  const k = 1;
  const host = document.createElement("div");
  host.style.cssText = `user-select:none;box-sizing:content-box;padding:${room}px;width:${Math.ceil(w * k)}px;height:${Math.ceil(h * k)}px;overflow:${menu ? "visible" : "hidden"};border-radius:4px`;
  const root = host.attachShadow({ mode: "open" });
  // The theme's variables, set on the page's root there: a shadow root has no :root of its own. Read once a page (and look).
  const look = `${doc.documentElement.className}|${doc.documentElement.dataset.theme ?? ""}`;
  let kept = pageVars.get(doc);
  if (!kept || kept.look !== look) {
    const own = doc.defaultView!.getComputedStyle(doc.documentElement);
    let vars = "";
    for (let i = 0; i < own.length; i++) if (own[i]!.startsWith("--")) vars += `${own[i]}:${own.getPropertyValue(own[i]!)};`;
    pageVars.set(doc, (kept = { look, vars }));
  }
  const vars = kept.vars;
  const body = doc.defaultView!.getComputedStyle(doc.body);
  // What shows only on hover (a row's menu button) shown: pointing at the node is the hover here.
  root.innerHTML = `${styles}${overlay ? "" : `<style>*,*::before,*::after{animation:none!important;transition:none!important}</style>`}<div class="${doc.documentElement.className}" style="${vars.replace(/"/g, "&quot;")}"><div class="${doc.body.className}" style="width:${w}px;transform:scale(${k});transform-origin:0 0;${overlay ? "display:flex;flex-direction:column;align-items:center;" : ""}background:${overlay ? "transparent" : body.backgroundColor};color:${body.color};font-family:${body.fontFamily.replace(/"/g, "'")}"></div></div>`;
  const copy = el.cloneNode(true) as HTMLElement;
  // Each part of the copy knows its original, for a press on it to be the page's (see the pins); and is as
  // selectable, and points as, as the page's is.
  const origin = new WeakMap<Element, Element>();
  const view = doc.defaultView!;
  const pair = (o: Element, c: Element) => {
    origin.set(c, o);
    const st = view.getComputedStyle(o);
    const cs = (c as HTMLElement).style;
    if (cs) {
      cs.userSelect = "none";
      if (st.cursor !== "auto") cs.cursor = st.cursor;
    }
  };
  pair(el, copy);
  const all = el.querySelectorAll("*"), mine = copy.querySelectorAll("*");
  for (let i = 0; i < all.length && i < mine.length; i++) pair(all[i]!, mine[i]!);
  // Pictures as the page shows them now: a copy's `blob:` address is the frame's own, and a canvas copies without its drawing.
  const originals = [...el.querySelectorAll<HTMLImageElement | HTMLCanvasElement>("img, canvas")];
  const copies = [...copy.querySelectorAll<HTMLImageElement | HTMLCanvasElement>("img, canvas")];
  originals.forEach((o, i) => {
    const c = copies[i];
    if (!c) return;
    try {
      const w = o instanceof HTMLCanvasElement || o.tagName === "CANVAS" ? o.width : (o as HTMLImageElement).naturalWidth;
      const h = o instanceof HTMLCanvasElement || o.tagName === "CANVAS" ? o.height : (o as HTMLImageElement).naturalHeight;
      if (!w || !h) return;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(o as CanvasImageSource, 0, 0);
      const img = document.createElement("img");
      img.src = canvas.toDataURL();
      img.className = c.getAttribute("class") ?? "";
      img.setAttribute("style", c.getAttribute("style") ?? "");
      c.replaceWith(img);
    } catch { /* from elsewhere, not to be read: left as it is */ }
  });
  copy.removeAttribute("data-be-picked");
  copy.removeAttribute("data-be-hover");
  // The live page's hover marks (Hawkeye's own, a pointer over a frame of it) are not this copy's: copied, it looked hovered for good.
  for (const n of [copy, ...copy.querySelectorAll(`[${HOV}]`)]) n.removeAttribute(HOV);
  copy.style.width = `${w}px`;
  if ((height || probe.style.height) && !overlay) { copy.style.height = `${h}px`; copy.style.maxHeight = "none"; }
  // A dialog narrower than the room it is given (its own max-width) sits in the middle of it, as on the page.
  if (overlay) copy.style.margin = "0 auto";
  copy.style.margin = "0";
  if (/^(fixed|absolute|sticky)$/.test(view.getComputedStyle(el).position)) Object.assign(copy.style, { position: "relative", inset: "auto", left: "0", top: "0", transform: "none", translate: "none" });
  root.querySelector("div > div")!.append(inContext(el, copy, document));
  // Centred in the tooltip, a little room around it.
  const frame = document.createElement("div");
  // On the page's own ground, with even room around it.
  frame.style.cssText = `user-select:none;-webkit-user-select:none;display:inline-flex;justify-content:center;align-items:center;padding:${overlay ? 0 : 12}px;min-width:${menu ? 0 : 120}px;border-radius:12px;background:${menu ? "transparent" : overlay ? `linear-gradient(rgb(0 0 0 / 0.32), rgb(0 0 0 / 0.32)), ${body.backgroundColor}` : body.backgroundColor}`;
  frame.append(host);
  (frame as PreviewFrame).__be = { from: el, origin, roomW, roomH, overlay, width, height, drawn: [w, h] };
  return frame;
}
export type PreviewFrame = HTMLElement & { __be?: { from: HTMLElement; origin: WeakMap<Element, Element>; roomW: number; roomH: number; overlay?: boolean; width?: number; height?: number; drawn?: [number, number] } };

/** What the page shows over itself: a dialog, a menu, a list of choices. */
export const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [popover]:popover-open';
export const shownNow = (doc: Document) =>
  new Set([...doc.querySelectorAll<HTMLElement>(OVERLAYS)].filter((o) => { const b = o.getBoundingClientRect(); return b.width > 0 && b.height > 0; }));
