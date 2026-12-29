/**
 * Recording a play: what a person does in a story's preview, written as the
 * code that does it again — `userEvent.click(await canvas.findByRole("button",
 * { name: "Save" }))` — as Playwright's codegen and Storybook's recorder do.
 * Elements are found as a person finds them (role and name, a label, a
 * placeholder, the words on them), never by their classes.
 *
 * With `checking` on, or with Alt held, a click in the preview is not a
 * click: it adds a check of what was clicked (that it shows, what it holds).
 */
import { roleOf, nameOf, within } from "@sluurp/client/test";

const J = (v: unknown) => JSON.stringify(v);

/** Element tests by tag, not `instanceof`: a story drawn in a frame has its own HTMLInputElement. */
const isElement = (v: unknown): v is Element => !!v && (v as Node).nodeType === 1;
const isInput = (v: unknown): v is HTMLInputElement => isElement(v) && v.tagName === "INPUT";
const isTextarea = (v: unknown): v is HTMLTextAreaElement => isElement(v) && v.tagName === "TEXTAREA";
const isSelect = (v: unknown): v is HTMLSelectElement => isElement(v) && v.tagName === "SELECT";

/** What a click lands on, as a person means it: the button, not the icon in it. */
export const meant = (target: EventTarget | null): Element | null => {
  if (!(isElement(target))) return null;
  return target.closest("button, a[href], input, textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=switch], [role=radio], [role=combobox], [role=textbox], label, h1, h2, h3, h4, h5, h6, p, li, td, th, span") ?? target;
};

/** How to find `el` again inside `root`, as code: the most human way that finds just it. */
export function query(el: Element, root: Element): string {
  const canvas = within(root);
  const role = roleOf(el);
  const name = nameOf(el);
  const pick = (all: Element[], one: string, many: (i: number) => string) => {
    if (all.length <= 1) return one;
    const i = all.indexOf(el);
    return i >= 0 ? many(i) : one;
  };
  if (role && name && name.length <= 80) {
    const all = canvas.queryAllByRole(role, { name });
    return pick(all, `await canvas.findByRole(${J(role)}, { name: ${J(name)} })`, (i) => `(await canvas.findAllByRole(${J(role)}, { name: ${J(name)} }))[${i}]`);
  }
  const placeholder = el.getAttribute("placeholder");
  if (placeholder) return `await canvas.findByPlaceholderText(${J(placeholder)})`;
  const words = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (words && words.length <= 80) {
    const all = canvas.queryAllByText(words);
    return pick(all, `await canvas.findByText(${J(words)})`, (i) => `(await canvas.findAllByText(${J(words)}))[${i}]`);
  }
  if (role) {
    const all = canvas.queryAllByRole(role);
    return pick(all, `await canvas.findByRole(${J(role)})`, (i) => `(await canvas.findAllByRole(${J(role)}))[${i}]`);
  }
  const id = el.getAttribute("data-testid");
  if (id) return `await canvas.findByTestId(${J(id)})`;
  return `canvasElement.querySelector(${J(el.tagName.toLowerCase())})!`;
}

const textual = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  isTextarea(el) ||
  (isInput(el) && !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file"].includes(el.type));

/**
 * Start recording in `root` (the preview). `add` receives each line as it
 * is written; `checking()` says whether a click is a check. Returns the stop.
 */
export function startRecording(root: Element, add: (line: string) => void, checking: () => boolean): () => void {
  const document = root.ownerDocument;
  // Typing, gathered per field: one line for what was typed, not one a key.
  let typing: { el: HTMLInputElement | HTMLTextAreaElement; was: string; enter: boolean } | null = null;
  const flush = () => {
    if (!typing) return;
    const { el, was, enter } = typing;
    typing = null;
    const q = query(el, root);
    const now = el.value;
    if (was && !now.startsWith(was)) add(`await userEvent.clear(${q});`);
    const typed = (was && now.startsWith(was) ? now.slice(was.length) : now) + (enter ? "{Enter}" : "");
    if (typed) add(`await userEvent.type(${q}, ${J(typed)});`);
  };
  const inside = (e: Event) => !!e.target && typeof (e.target as Node).nodeType === "number" && root.contains(e.target);

  const onClick = (e: MouseEvent) => {
    if (!inside(e)) return;
    const el = meant(e.target);
    if (!el) return;
    // Alt+click checks too, without leaving the preview: a modal dialog open
    // in it takes a click outside (on the Check button) as closing it.
    if (checking() || e.altKey) {
      // A check, not a click: the page is left as it is.
      e.preventDefault();
      e.stopPropagation();
      flush();
      const q = query(el, root);
      if (isInput(el) && (el.type === "checkbox" || el.type === "radio")) add(el.checked ? `await expect(${q}).toBeChecked();` : `await expect(${q}).not.toBeChecked();`);
      else if (textual(el) || isSelect(el)) add(`await expect(${q}).toHaveValue(${J((el as HTMLInputElement).value)});`);
      else add(`await expect(${q}).toBeVisible();`);
      return;
    }
    // A click into a field is where typing starts: said by what is typed.
    if (textual(el)) return;
    flush();
    add(`await userEvent.click(${query(el, root)});`);
  };
  const onInput = (e: Event) => {
    if (!inside(e)) return;
    const el = e.target;
    if (!(isElement(el)) || !textual(el)) return;
    if (typing?.el !== el) {
      flush();
      // What it held before this typing: from the input's own last value.
      const was = (el as any).__recordedWas ?? el.defaultValue ?? "";
      typing = { el, was, enter: false };
    }
  };
  const onFocus = (e: FocusEvent) => {
    if (!inside(e)) return;
    const el = e.target;
    if (isElement(el) && textual(el)) (el as any).__recordedWas = el.value;
  };
  const onChange = (e: Event) => {
    if (!inside(e)) return;
    const el = e.target;
    if (isSelect(el)) {
      flush();
      add(`await userEvent.selectOptions(${query(el, root)}, ${J(el.value)});`);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!inside(e) && !(e.key === "Escape" && root.contains(document.activeElement))) return;
    if (e.key === "Enter" && typing && e.target === typing.el) {
      typing.enter = true;
      flush();
      return;
    }
    // Enter elsewhere presses a button, and that press is recorded as its click.
    if (e.key === "Escape" || e.key === "Tab") {
      flush();
      add(`await userEvent.keyboard(${J(`{${e.key}}`)});`);
    }
  };
  document.addEventListener("click", onClick, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("focusin", onFocus, true);
  document.addEventListener("change", onChange, true);
  document.addEventListener("keydown", onKey, true);
  return () => {
    flush();
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("focusin", onFocus, true);
    document.removeEventListener("change", onChange, true);
    document.removeEventListener("keydown", onKey, true);
  };
}

/** The lines recorded as a story's play, ready to put in its story. */
export const asPlay = (lines: string[]) =>
  `play: async ({ canvasElement }) => {\n  const canvas = within(canvasElement);\n${lines.map((l) => `  ${l}`).join("\n")}\n},`;
