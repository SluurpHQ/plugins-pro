/**
 * A page, as its writers write it and its readers read it: its cover, icon
 * and title, its words in the block editor — or, read as an article, set by
 * Pretext as a magazine sets it — its notes, footnotes, chapters and
 * contents, and the menu of what may be done with it.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { computed, effect, signal } from "@sluurp/twist/signals";
import { useModel, useSignal } from "@sluurp/react";
import type { PageColumn, PageCover, PageDef as Page, PageField, PageLook, PageTable } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tip } from "@/components/sluurp/tip";
import { PaletteEditor } from "@/components/sluurp/palette-editor";
import { SATURATION_CHOSEN, saturate, saturationTrack, paletteTheme } from "@sluurp/client/palettes";
import { BlockEditor, type AssistAction, type Block } from "@sluurp-plugins/blocks/client/blocks.tsx";
import { AddCover, CoverBand, freshCover } from "@sluurp-plugins/blocks/client/page-cover.tsx";
import { ArticleHead } from "@sluurp-plugins/blocks/client/magazine.tsx";
import { accentIndex, accentOf, basePagePalette, defaultPalette, onPalettePasted, pagePalette, pageSaturation, paletteColour, toned, washOf } from "@sluurp-plugins/blocks/client/palette.ts";
import { TINTS } from "@sluurp-plugins/blocks/client/grid-text.ts";
import { highlightsShown, loadHighlights, showHighlights } from "@sluurp-plugins/blocks/client/highlights.ts";
import { appPanels, complain, formatDateTime, immersiveStyle, language, notify, sluurp, t, type Key } from "@sluurp-plugins/blocks/client/host.tsx";
import { closeAgent, openAgent } from "./agent-state.ts";
import { ActionButton, Pill } from "./cells.tsx";
import { ContentsBlock, ChapterNav } from "./books.tsx";
import { ChangesDialog, HistoryDialog, PageDialog, PublishDialog } from "./dialogs.tsx";
import type { Side } from "./diff.tsx";
import { PagesBlock, PropsPanel, propsOf } from "./folder.tsx";
import { HighlightLayer } from "./highlights-ui.tsx";
import { FeedIcon, ICON, typeIcon } from "./icons.tsx";
import { makeNotes, NotePreview, NotesSheet, type Notes } from "./notes.tsx";
import { headerTint, hueOf } from "./tint.ts";
import { TableBlock } from "./table.tsx";
import { ContentsSheet, contentsOpen, ScrollTop, Toc } from "./toc.tsx";
import { Confirm, Empty } from "./ui.tsx";
import {
  isPerson, keepReadingMargin, showReadingMargin, label as fieldLabel, loadPages, loadPeople, nameOf, pageLinks, pages, people, personName, phone, readingInUrl, readingKept, readingMargin,
  readingMode, readingOf, setReadingMode, setReadingPage, setSpellcheck, settledPayments, since, spellcheck,
} from "./state.ts";
// Reading mode's own highlight of chosen words.
import "./reading-choice.ts";

/** A row of a menu of our own, as the kit's menus draw theirs: one size for every menu. */
const MENU_ROW = "flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left font-[family-name:var(--sans)] text-[0.8125rem] hover:bg-accent [&_svg]:size-4";

/** What the magazine layout sets (see flow.ts); an article with words in it is set so, what else it holds drawn between. */
const FLOWS = new Set(["text", "h1", "h2", "h3", "bullet", "number", "quote", "pullquote", "figure", "divider"]);
/** What paper sets as reading mode does: the words, their pictures, coloured blocks, callouts and tables. */
const paperSet = (blocks: Block[]) => blocks.length > 0 && blocks.every((b) => FLOWS.has(b.type) || b.type === "callout" || b.type === "grid");

// Paper, and the agent: fetched when asked for, not with the page.
const pdf = () => import("./page-pdf.ts");
const Agent = React.lazy(() => import("./agent.tsx").then((m) => ({ default: m.Agent })));

/**
 * The cover band as it shows, drawn into a picture for paper: its colour or
 * gradient, then its picture where and as large as it stands, faded sides and
 * blurred fill included. Its height per 1000 of its width comes with it.
 */
async function coverPicture(band: HTMLElement): Promise<{ png: string; h: number } | undefined> {
  // Not shown (no room for it): no cover on paper either.
  if (!band.clientWidth || !band.clientHeight) return undefined;
  const W = 1600, ratio = band.clientHeight / band.clientWidth, H = Math.round(W * ratio), k = W / band.clientWidth;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  // White round its corners: the picture is a JPEG, with nothing see-through.
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, H);
  g.beginPath();
  g.roundRect(0, 0, W, H, 12 * k);
  g.clip();
  const css = getComputedStyle(band);
  g.fillStyle = css.backgroundColor;
  g.fillRect(0, 0, W, H);
  const load = (src: string) => new Promise<HTMLImageElement>((ok, fail) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = fail;
    img.src = src;
  });
  // Its gradient's layers, last first as CSS paints them: the swirls stretched over it, the grain tiled.
  const urls = [...css.backgroundImage.matchAll(/url\("(.+?)"\)/g)].map((m) => m[1]!).reverse();
  for (const url of urls) {
    const img = await load(url);
    if (img.width && img.width <= 300) {
      g.fillStyle = g.createPattern(img, "repeat")!;
      g.fillRect(0, 0, W, H);
    } else g.drawImage(img, 0, 0, W, H);
  }
  for (const el of band.querySelectorAll("img")) {
    const img = await load(el.currentSrc || el.src);
    const r = el.getBoundingClientRect(), b = band.getBoundingClientRect();
    const [x, y, w, h] = [(r.left - b.left) * k, (r.top - b.top) * k, r.width * k, r.height * k];
    const st = getComputedStyle(el);
    g.save();
    g.filter = st.filter !== "none" ? `blur(${24 * k}px)` : "none";
    g.globalAlpha = Number(st.opacity);
    if (st.maskImage && st.maskImage !== "none") {
      // Its faded sides: drawn on its own, then its edges taken back to nothing.
      const off = document.createElement("canvas");
      off.width = W;
      off.height = H;
      const o = off.getContext("2d")!;
      o.drawImage(img, x, y, w, h);
      o.globalCompositeOperation = "destination-in";
      const fade = o.createLinearGradient(x, 0, x + w, 0);
      fade.addColorStop(0, "rgba(0,0,0,0)");
      fade.addColorStop(0.18, "#000");
      fade.addColorStop(0.82, "#000");
      fade.addColorStop(1, "rgba(0,0,0,0)");
      o.fillStyle = fade;
      o.fillRect(0, 0, W, H);
      g.drawImage(off, 0, 0);
    } else g.drawImage(img, x, y, w, h);
    g.restore();
  }
  return { png: c.toDataURL("image/jpeg", 0.9), h: ratio * 1000 };
}

/**
 * The columns a table starts with when one is added to a page: its rows'
 * names, and nothing else — which columns it needs is its writer's to say.
 */
const starterFields = (): PageField[] => [{ name: nameOf(t("pages.default-title")), type: "text" }];

/** A highlighter, for highlights' controls. */
const HighlightIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 11-6 6v3h9l3-3" /><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></svg>;

/** A page's coloured surfaces, made from its palette: its own rule, on its words alone. */
const THEMED = ["background", "foreground", "card", "card-foreground", "popover", "popover-foreground", "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "border", "input", "ring"];

/** What a page screen is and does, made once for it: run inside an owner, its effects end with it. */
function makeScreen(id: string, showChanges: boolean) {
  // A page opens as it was left on this device — read, or ready to write in — so a refresh keeps it; one never read
  // opens ready to write in. The address says so first (`…/read`), then how it was left here.
  setReadingPage(id);
  readingMode.set(readingInUrl() || readingOf(id));
  // The reader's highlights on this page, kept in this browser.
  loadHighlights(id);
  immersiveStyle();
  // As it was left, at once: not waiting for the page to arrive to hide what is around it.
  if (readingMode.peek()) document.documentElement.setAttribute("data-reading", "");
  const page = signal<Page | null>(null);
  // Decided once the page is in (who may edit it): until then, as the app set it at its start.
  effect(() => {
    if (page()) document.documentElement.toggleAttribute("data-reading", readingMode());
  });
  // Whoever may not write here opens it in reading mode, and may leave it; writers open it ready to write in.
  let opened = "";
  effect(() => {
    const p = page();
    if (!p || p.may.edit || p.id === opened) return;
    opened = p.id;
    if (readingKept(p.id) === null && !readingMode.peek()) readingMode.set(true);
  });
  const gone = signal(false);
  const editing = signal(false);
  const look = signal<PageLook>({});
  const cover = signal<PageCover | null>(null);
  const tone = signal<"light" | "dark">("dark");
  // The header's colour while this page shows; the app's again after.
  const tint = signal<[number, number, number] | null>(null);
  // The cover's colours as kept with it: the header in them from the page's first frame, not once the picture is read.
  effect(() => {
    const kept = cover()?.colours;
    if (kept) tint.set(kept.top);
  });
  /** The cover's colours: the page's palette, until it is given one of its own. */
  const coverPalette = signal<string[] | null>(null);
  /** The palette as chosen, before its vibrancy: what a throw of the dice changes. */
  const basePalette = () => {
    const own = look().palette;
    return own?.length ? own : coverPalette() ?? defaultPalette();
  };
  effect(() => {
    basePagePalette.set(basePalette());
    pageSaturation.set(look().saturation ?? SATURATION_CHOSEN);
    pagePalette.set(saturate(basePalette(), look().saturation ?? SATURATION_CHOSEN));
  });
  // The cover as the page shows it: none while it is switched off, though it is kept, and comes back as it was.
  const shown = computed(() => (look().noCover ? null : cover()));
  // A palette chosen for the page gives it its colour — header and tint — before its cover does. Which colour leads
  // is settled on the palette as chosen; the vibrancy only changes how that one colour looks.
  const chosenAccent = () => {
    const own = look().palette;
    const at = accentIndex(own, look().accent);
    return own && at >= 0 ? accentOf(saturate(own, look().saturation ?? SATURATION_CHOSEN), at) : null;
  };
  // The header in the page's colour, once the page is in: the app's own until then.
  effect(() => {
    if (!page()) return;
    const now = chosenAccent() ?? (shown() ? tint() : null);
    // A cover whose colours are still being read: the header waits for them.
    if (!now && shown() && !tint()) return;
    headerTint.set(now);
  });
  // The cover's hue on the page's buttons and boxes, when it has one to give.
  const accent = computed(() => hueOf(chosenAccent() ?? (shown() ? tint() : null)));
  // A coloured page is themed as an app is — its surfaces, borders, muted words, primary and ring all made from its
  // palette, light and dark — by a rule of its own, on its words alone: its menus, dialogs and agent keep the app's.
  const themeClass = `page-theme-${Math.random().toString(36).slice(2, 8)}`;
  const themeRule = document.createElement("style");
  document.head.append(themeRule);
  effect(() => {
    if (!accent()) return void (themeRule.textContent = "");
    const vars = (mode: "light" | "dark") => {
      const theme = paletteTheme(pagePalette(), mode, accentIndex(basePalette(), look().palette ? look().accent : undefined));
      return THEMED.map((k) => `--${k}: ${theme[k]};`).join(" ");
    };
    const dark = vars("dark");
    themeRule.textContent = `.${themeClass} { ${vars("light")} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .${themeClass} { ${dark} } }
:root[data-theme="dark"] .${themeClass} { ${dark} }`;
  });
  const saveCover = async (next: PageCover | null) => {
    // Choosing a cover shows it, whatever the switch said.
    if (next && look.peek().noCover) void setLook({ noCover: false });
    const before = cover.peek();
    cover.set(next);
    try {
      await sluurp.pages.update(id, { cover: next });
      // The copy this browser keeps for the page's first frame, as it is now: its cover's colours in it.
      void sluurp.kept(`page.${id}`, () => sluurp.pages.read(id), () => {}).catch(() => {});
    } catch (error) {
      cover.set(before);
      complain(error);
    }
  };
  const uploadCover = async (file: Blob) => {
    const saved = await sluurp.pages.setCover(id, file);
    cover.set(saved.cover ?? null);
  };
  // Back from paying for a row: the server has ticked it once the provider said so; say how it went, once, and drop
  // `?paid=` from the address.
  {
    const url = new URL(location.href);
    const paid = url.searchParams.get("paid");
    if (paid) {
      url.searchParams.delete("paid");
      history.replaceState(null, "", url.toString());
      // Asked of the Payments plugin's endpoint: Pages does not need the plugin's client (paid pages are optional).
      sluurp
        .send(`/payments/${encodeURIComponent(paid)}`)
        .then((p: { status: string }) => {
          if (p.status === "paid") notify(t("pages.paid-thanks"));
          else if (p.status === "failed") complain(t("pages.not-paid"));
          else notify(t("pages.paid-pending"), { kind: "info" });
          settledPayments.set(settledPayments.peek() + 1);
        })
        .catch(complain);
    }
  }
  /**
   * How the page looks. A writer's choices are the page's, kept on the
   * server for everybody; a reader's — the type, small words, the full
   * width — are that reader's own, kept in this browser for this page.
   */
  const MY_LOOK = `sluurp.pages.look.${id}`;
  const myLook = (): Partial<PageLook> => {
    try {
      return JSON.parse(localStorage.getItem(MY_LOOK) ?? "{}") as Partial<PageLook>;
    } catch {
      return {};
    }
  };
  // As this browser last had it, at once, then as the server has it now, if that is any different.
  sluurp
    .kept(`page.${id}`, () => sluurp.pages.read(id), (p) => {
      // As its writers left it, with this reader's own way of reading on top.
      look.set({ ...(p.look ?? {}), ...(p.may.edit ? {} : myLook()) });
      cover.set(p.cover ?? null);
      // A reader's first opening, here: in reading mode from its first frame, not after it.
      if (!p.may.edit && readingKept(p.id) === null && !readingMode.peek()) readingMode.set(true);
      page.set(p);
    })
    .catch(() => gone.set(true));
  const mayShape = () => !!page.peek()?.may.edit && !look.peek().locked;
  const setLook = async (change: Partial<PageLook>) => {
    const before = look.peek();
    look.set({ ...before, ...change });
    if (!mayShape()) {
      try {
        localStorage.setItem(MY_LOOK, JSON.stringify({ ...myLook(), ...change }));
      } catch {}
      return;
    }
    try {
      await sluurp.pages.update(id, { look: look.peek() });
    } catch (error) {
      look.set(before);
      complain(error);
    }
  };
  // A palette pasted into a table on the page is the page's.
  onPalettePasted((colours) => void (page.peek()?.may.edit && setLook({ palette: colours, accent: undefined })));

  let saving: Promise<unknown> = Promise.resolve();
  /** What the page says now: its writer's latest, saved or on its way, not what it said when it was opened. */
  let latest: Block[] | null = null;
  // Printed from the browser's menu, the page is the PDF's sheets (flow.ts's articleSheets), set beforehand — a print
  // cannot wait — and again a little after each change.
  let sheetsTimer: ReturnType<typeof setTimeout> | undefined;
  const sheetsSoon = () => {
    clearTimeout(sheetsTimer);
    sheetsTimer = setTimeout(async () => {
      const p = page.peek();
      const holder = document.querySelector<HTMLElement>("[data-print-sheets]") ?? document.body.appendChild(document.createElement("div"));
      holder.setAttribute("data-print-sheets", "");
      if (!p || !paperSet(latest ?? p.blocks)) return holder.replaceChildren();
      try {
        const by = personName(p.created_by ?? "");
        const band = document.querySelector<HTMLElement>("[data-cover]");
        const flow = await import("@sluurp-plugins/blocks/client/flow.ts");
        const sheets = await flow.articleSheets(latest ?? p.blocks, p.id, {
          name: p.name, title: p.name, deck: p.description,
          byline: [by ? `By ${by}` : "", p.created_at ? formatDateTime(p.created_at) : ""].filter(Boolean).join("  ·  "),
          cover: band ? await coverPicture(band).catch(() => undefined) : undefined,
        });
        // Its own paper: A4, no margin of the browser's (the sheets have theirs) — only while there are sheets.
        const paper = Object.assign(document.createElement("style"), { textContent: "@page { size: A4; margin: 0; }" });
        if (page.peek()?.id === p.id) holder.replaceChildren(paper, sheets);
      } catch {
        holder.replaceChildren();
      }
    }, 1500);
  };
  effect(() => {
    if (page()) sheetsSoon();
  });
  /** The next save follows a model's words: what the page said before is kept as a version. */
  let checkpointNext = false;
  /** The draft differs from what was published — kept up with each save, not only on reading the page. */
  const draftNow = signal<boolean | null>(null);
  const saveBlocks = (blocks: Block[]) => {
    latest = blocks;
    sheetsSoon();
    const checkpoint = checkpointNext;
    checkpointNext = false;
    saving = saving.then(() =>
      sluurp.pages
        .update(id, { blocks, ...(checkpoint ? { checkpoint: true } : {}) })
        // Whether the draft now differs from what was published, as each save finds it.
        .then((saved) => draftNow.set(!!saved?.draft))
        .catch(complain),
    );
  };
  const notes = makeNotes(page);
  // Looked at: what was published is no longer new to this reader.
  const wasNew = signal(false);
  let marked = "";
  effect(() => {
    const p = page();
    if (!p || !p.published || marked === p.id) return;
    marked = p.id;
    if (p.unread) wasNew.set(true);
    // Read, in the list too: no longer new, without asking for the list again.
    sluurp.pages
      .seen(p.id)
      .then(() => pages.set(pages.peek().map((x) => (x.id === p.id ? { ...x, unread: false } : x))))
      .catch(() => {});
  });
  /** Nothing to change on screen: locked by its writers, or being read. */
  const quiet = computed(() => !!look().locked || readingMode());
  effect(() => {
    // Locked or being read, the agent goes with the rest of what writes.
    if (quiet()) closeAgent();
  });
  const looking = signal(false);
  const publishing = signal(false);
  const changes = signal(showChanges);
  /**
   * A table asked to be deleted outright, and the answer the menu waits on:
   * taking the table and its rows away cannot be undone, so it is asked plainly first.
   */
  const droppingTable = signal<{ collection: string; go: (gone: boolean) => void } | null>(null);

  /** The page as it stands — the latest words, the rows as they are now — as a PDF. */
  const exporting = signal(false);
  const exportPdf = async (p: Page, withNotes = false) => {
    exporting.set(true);
    try {
      await saving;
      if (p.tables.some((x) => x.fields.some(isPerson))) await loadPeople();
      const tables = await Promise.all(p.tables.map(async (x) => ({ ...x, rows: (await sluurp.collection(x.collection).listAll({ sort: "created_at" })) as Record<string, unknown>[] })));
      // Set as reading mode sets it whenever all of it is something paper can show.
      if (paperSet(latest ?? p.blocks) && !withNotes) {
        const by = personName(p.created_by ?? "");
        const band = document.querySelector<HTMLElement>("[data-cover]");
        await (await pdf()).downloadArticle({
          id: p.id, name: p.name, description: p.description,
          byline: [by ? `By ${by}` : "", p.created_at ? formatDateTime(p.created_at) : ""].filter(Boolean).join("  ·  "),
          blocks: latest ?? p.blocks,
          cover: band ? await coverPicture(band).catch(() => undefined) : undefined,
        });
        return;
      }
      await (await pdf()).downloadPdf(
        { id: p.id, name: p.name, icon: p.icon, description: p.description, blocks: latest ?? p.blocks, tables, ...(withNotes ? { notes: notes.forPdf() } : {}) },
        personName,
      );
    } catch (error) {
      complain(error);
    } finally {
      exporting.set(false);
    }
  };
  /**
   * The book this page is, as one PDF: the page, then every chapter as it
   * reads now, each with its tables' rows. Chapters one may not read are not
   * in the list the server gives, so not in the file either.
   */
  const exportBook = async (p: Page) => {
    exporting.set(true);
    try {
      await saving;
      const withRows = async (tables: Page["tables"]) =>
        Promise.all(tables.map(async (x) => ({ ...x, rows: (await sluurp.collection(x.collection).listAll({ sort: "created_at" })) as Record<string, unknown>[] })));
      const { items } = await sluurp.pages.chapters(p.id);
      const chapters = [];
      for (const c of items) {
        const read = await sluurp.pages.read(c.id).catch(() => null);
        if (!read) continue;
        if (read.tables.some((x) => x.fields.some(isPerson))) await loadPeople();
        chapters.push({ name: read.name, icon: read.icon, description: read.description, blocks: read.blocks, tables: await withRows(read.tables) });
      }
      await (await pdf()).downloadBook(
        { name: p.name, icon: p.icon, description: p.description, blocks: latest ?? p.blocks, tables: await withRows(p.tables) },
        chapters,
        { contents: t("blocks.contents"), chapter: (n) => t("pages.chapter-n", { n }) },
        personName,
      );
    } catch (error) {
      complain(error);
    } finally {
      exporting.set(false);
    }
  };
  /** Drawn anew from the server's copy, so the editor shows what was brought back or applied. */
  const reload = async (fresh?: Page | null) => {
    await saving;
    latest = null;
    draftNow.set(null);
    const p = fresh ?? (await sluurp.pages.read(id).catch(() => null));
    if (!p) return;
    page.set(null);
    page.set(p);
  };
  const leaveOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !readingMode.peek() || e.defaultPrevented) return;
    if (document.querySelector("[role=dialog]") || (e.target as HTMLElement).closest?.("input,textarea,[contenteditable=true],[contenteditable=plaintext-only]")) return;
    setReadingMode(false);
  };
  addEventListener("keydown", leaveOnEscape);
  const end = () => {
    removeEventListener("keydown", leaveOnEscape);
    clearTimeout(sheetsTimer);
    document.querySelector("[data-print-sheets]")?.replaceChildren();
    // Left for another place — not this page drawn anew, which keeps it.
    if (!location.hash.includes(id)) document.documentElement.removeAttribute("data-reading");
    // Leaving the page gives the header its own colour back.
    headerTint.set(null);
    themeRule.remove();
  };
  return {
    id, page, gone, editing, look, setLook, cover, shown, tone, tint, coverPalette, basePalette, saveCover, uploadCover, accent, themeClass,
    saveBlocks, notes, wasNew, quiet, looking, publishing, changes, draftNow, droppingTable, exporting, exportPdf, exportBook, reload, end,
    latest: () => latest,
    checkpoint: () => (checkpointNext = true),
  };
}

type Screen = ReturnType<typeof makeScreen>;
const ScreenContext = React.createContext<Screen>(null!);
const useScreen = () => React.useContext(ScreenContext);

/** The app's panels for this page: a button each, opening its side sheet. */
function PanelChips({ p }: { p: Page }) {
  const [open, setOpen] = React.useState<string | null>(null);
  return (
    <>
      {appPanels().filter((panel) => panel.may?.(p) ?? true).map((panel) => (
        <React.Fragment key={panel.name}>
          <Tip label={panel.label()}>
            <Button variant="ghost" size="icon" className="size-8 text-muted-foreground [&_svg]:size-4" aria-label={panel.label()} onClick={() => setOpen(panel.name)}>{panel.icon()}</Button>
          </Tip>
          <Sheet open={open === panel.name} onOpenChange={(on) => setOpen(on ? panel.name : null)}>
            <SheetContent className="w-full sm:max-w-md">
              <SheetHeader><SheetTitle>{panel.label()}</SheetTitle></SheetHeader>
              {open === panel.name && panel.render(p)}
            </SheetContent>
          </Sheet>
        </React.Fragment>
      ))}
    </>
  );
}

/** In the header: into reading mode, and back out. */
function ReadChip({ real }: { real: Page }) {
  const [reading] = useSignal(readingMode);
  const words = t(reading ? "pages.reading-leave" : "pages.reading");
  return (
    <Tip label={words}>
      <Button variant="ghost" size="icon" className={reading ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary" : "text-muted-foreground"} aria-label={words} aria-pressed={reading} onClick={() => setReadingMode(!reading)}>
        {/* What pressing it does: into reading with a book, back to writing with a pencil — or, for a reader, out with an X. */}
        {reading ? (real.may.edit ? ICON.pencil() : ICON.x()) : ICON.book()}
      </Button>
    </Tip>
  );
}

const FONTS: { value: NonNullable<PageLook["font"]>; key: Key; family: string }[] = [
  { value: "default", key: "pages.font-default", family: "var(--sans)" },
  { value: "serif", key: "pages.font-serif", family: '"Source Serif 4 Variable", "Source Serif 4", Georgia, serif' },
  { value: "mono", key: "pages.font-mono", family: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace' },
];

/** A row of the page's menu that switches something on and off. */
function SwitchRow({ icon, words, on, onChange }: { icon: React.ReactNode; words: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={MENU_ROW}>
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1">{words}</span>
      <Switch checked={on} onCheckedChange={onChange} aria-label={words} />
    </label>
  );
}

/**
 * The page's "…": how it is set — its font, small text, full width — for
 * whoever may edit it, and exporting it and its settings.
 */
function PageMenu({ p }: { p: Page }) {
  const s = useScreen();
  const [look] = useSignal(s.look);
  const [shown] = useSignal(s.shown);
  const [coverPalette] = useSignal(s.coverPalette);
  const [exporting] = useSignal(s.exporting);
  const [spell] = useSignal(spellcheck);
  const [highlights] = useSignal(highlightsShown);
  const [notesCount] = useSignal(() => s.notes.count("note"));
  const [commentsCount] = useSignal(() => s.notes.count("comment"));
  const [open, setOpen] = React.useState(false);
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const item = (icon: React.ReactNode, words: string, fn: () => void, extra: React.ReactNode = null, cls = "") => (
    <button type="button" className={`${MENU_ROW} ${cls}`} disabled={exporting} onClick={run(fn)}>
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1">{words}</span>
      {extra}
    </button>
  );
  const base = s.basePalette();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={t("pages.menu")}>
        <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label={t("pages.menu")} />}>{ICON.more()}</PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="w-72 p-1">
        <div className="grid">
          {/* How it reads: the page's own for its writers, this reader's own for everybody else. */}
          <div className="grid grid-cols-3 gap-1 p-1">
            {FONTS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={(look.font ?? "default") === f.value}
                className={`grid place-items-center gap-0.5 rounded-md py-2 transition-colors hover:bg-accent ${(look.font ?? "default") === f.value ? "bg-accent text-primary" : "text-foreground"}`}
                onClick={() => void s.setLook({ font: f.value })}
              >
                <span className="text-2xl leading-none" style={{ fontFamily: f.family }}>Ag</span>
                <span className="text-xs text-muted-foreground">{t(f.key)}</span>
              </button>
            ))}
          </div>
          <div className="my-1 border-t border-border" />
          <SwitchRow icon={<HighlightIcon />} words={t("pages.highlights-show")} on={highlights} onChange={showHighlights} />
          <SwitchRow icon={ICON.text()} words={t("pages.small-text")} on={!!look.small} onChange={(on) => void s.setLook({ small: on })} />
          <SwitchRow icon={ICON.width()} words={t("pages.full-width")} on={look.full !== false} onChange={(on) => void s.setLook({ full: on })} />
          <div className="my-1 border-t border-border" />
          {p.may.edit && (
            <>
              <SwitchRow icon={ICON.lock()} words={t("pages.lock")} on={!!look.locked} onChange={(on) => { setOpen(false); void s.setLook({ locked: on }); }} />
              {/* Offered to start new pages from, as it stands: its words, its tables' columns and views, its look — not its rows. */}
              <SwitchRow
                icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="18" height="7" x="3" y="3" rx="1" /><rect width="9" height="7" x="3" y="14" rx="1" /><rect width="5" height="7" x="16" y="14" rx="1" /></svg>}
                words={t("pages.template-use")}
                on={!!(look as PageLook & { template?: boolean }).template}
                onChange={(on) => { void s.setLook({ template: on } as Partial<PageLook>); setTimeout(() => loadPages(true), 600); }}
              />
              <SwitchRow icon={ICON.spell()} words={t("pages.spellcheck")} on={spell} onChange={setSpellcheck} />
              {/* On: the kept cover back, or a fresh one if there never was one. */}
              <SwitchRow icon={ICON.image()} words={t("pages.show-cover")} on={!!shown} onChange={(on) => void (on ? (s.cover.peek() ? s.setLook({ noCover: false }) : s.saveCover(freshCover())) : s.setLook({ noCover: true }))} />
              <div className="my-1 border-t border-border" />
              {/* The palette everything coloured on the page is picked from: the kit's editor. */}
              <PaletteEditor
                className="px-2 py-1.5"
                label={<span className="text-[0.8125rem]">{t("pages.palette")}</span>}
                /* Chosen: a pill back to what it had before — its cover's colours, or the default. */
                resetLabel={t(coverPalette ? "pages.palette-pill-cover" : "pages.palette-pill-default")}
                value={look.palette?.length ? look.palette : null}
                fallback={base}
                paint={toned}
                onValueChange={(next) => {
                  if (!next) return void s.setLook({ palette: undefined, accent: undefined });
                  // One colour thrown again: the header keeps the colour it has.
                  const one = next.length === base.length && next.filter((c, i) => c !== base[i]).length === 1;
                  const accent = one ? accentIndex(base, look.palette ? look.accent : undefined) : -1;
                  void s.setLook({ palette: next, accent: accent < 0 ? undefined : accent });
                }}
                /* How colourful the palette is shown: the colours kept, only their strength changed. */
                saturation={look.saturation}
                onSaturationChange={(saturation, resting) => (resting ? void s.setLook({ saturation }) : s.look.set({ ...s.look.peek(), saturation }))}
                track={saturationTrack(base, accentIndex(base, look.palette ? look.accent : undefined))}
              />
              <div className="my-1 border-t border-border" />
            </>
          )}
          {item(ICON.download(), t(exporting ? "loading" : "pages.export-pdf"), () => void s.exportPdf(p))}
          {(s.latest() ?? p.blocks).some((b) => b.type === "contents") && item(ICON.book(), t("pages.export-book"), () => void s.exportBook(p))}
          {commentsCount > 0 && item(ICON.download(), t("pages.export-pdf-notes"), () => void s.exportPdf(p, true))}
          {notesCount > 0 && item(ICON.note(), t("pages.notes-mine"), () => s.notes.openAll("note"), <span className="text-xs tabular-nums text-muted-foreground">{notesCount}</span>)}
          {commentsCount > 0 && item(ICON.notes(), t("pages.notes"), () => s.notes.openAll("comment"), <span className="text-xs tabular-nums text-muted-foreground">{commentsCount}</span>)}
          {p.may.edit && item(ICON.publish(), t("pages.publish-menu"), () => s.publishing.set(true), p.draft ? <span className="size-1.5 rounded-full bg-amber-500" /> : null)}
          {p.published && item(ICON.history(), t("pages.changes"), () => s.changes.set(true))}
          {p.may.ai && item(ICON.sparkles(), t("pages.agent"), openAgent)}
          {/* A phone's way to the contents, which a wide window shows at its edge. */}
          {item(ICON.contents(), t("pages.contents"), () => contentsOpen.set(true), null, "lg:hidden")}
          {/* Its history: what changed and when for everybody, the words themselves for its writers. */}
          {item(ICON.history(), t("pages.history"), () => s.looking.set(true))}
          {p.may.edit && item(ICON.settings(), t("pages.settings"), () => s.editing.set(true))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The page's buttons in its header: the app's panels, reading mode, and its menu. */
function PageButtons({ real }: { real: Page }) {
  const [reading] = useSignal(readingMode);
  return (
    <span data-reading-hide="" className="contents">
      <PanelChips p={real} />
      <ReadChip real={real} />
      {!reading && <PageMenu p={real} />}
    </span>
  );
}

/**
 * Its name and what it is for, written where they stand. Kept when the
 * writing point leaves them or on Enter; Escape puts back what was there.
 */
function Written({ as, p, field, className, onSaved }: { as: "h1" | "p"; p: Page; field: "name" | "description"; className: string; onSaved?: (p: Page) => void }) {
  const ref = React.useRef<HTMLElement>(null);
  const was = (field === "name" ? p.name : p.description) ?? "";
  React.useLayoutEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.textContent = was;
  }, [was]);
  const keep = async (el: HTMLElement) => {
    const now = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (now === was || (field === "name" && !now)) return void (el.textContent = was);
    try {
      const saved = await sluurp.pages.update(p.id, { [field]: now });
      onSaved?.(saved);
      loadPages(true);
    } catch (error) {
      el.textContent = was;
      complain(error);
    }
  };
  return React.createElement(as, {
    ref,
    className,
    ...(p.may.edit
      ? {
          contentEditable: "plaintext-only",
          suppressContentEditableWarning: true,
          "data-placeholder": field === "name" ? t("pages.name-placeholder") : t("pages.description"),
          onBlur: (e: React.FocusEvent<HTMLElement>) => void keep(e.currentTarget),
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
            const el = e.currentTarget;
            if (e.key === "Enter") {
              e.preventDefault();
              el.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              el.textContent = was;
              el.blur();
            }
          },
        }
      : {}),
  });
}

/**
 * A page's icon, title and subtitle: under its cover, or set on it at the
 * bottom left. Whoever may edit the page drags the icon into the band or out
 * of it; the block follows the pointer, and lands where it is let go.
 */
function TitleBlock({ p, cover, tone, saveCover, menu, onSaved }: { p: Page; cover: PageCover | null; tone: "light" | "dark"; saveCover: (c: PageCover | null) => Promise<void>; menu: React.ReactNode; onSaved?: (p: Page) => void }) {
  useSignal(people);
  const [isPhone] = useSignal(phone);
  useSignal(people);
  // Who changed it last, by name.
  React.useEffect(() => void loadPeople(), []);
  // On a phone always on the band: the band is short there, and the words under it pushed the page's own down.
  const inside = !!cover && (!!cover.inside || isPhone);
  // Written in whichever of dark or light the band is not, where it sits.
  const light = inside && tone === "light";
  // Being edited: a veil of the surface under it, white or black.
  const editBg = !inside ? "focus-visible:bg-background/60" : light ? "focus-visible:bg-white/50" : "focus-visible:bg-black/30";
  const [shift, setShift] = React.useState<[number, number] | null>(null);
  const block = React.useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    if (!p.may.edit || !cover || e.button !== 0) return;
    e.preventDefault();
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 4) return;
      moved = true;
      setShift([m.clientX - x0, m.clientY - y0]);
    };
    const up = (u: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setShift(null);
      if (!moved) return;
      const band = block.current?.parentElement?.querySelector("[data-cover]")?.getBoundingClientRect();
      const over = !!band && u.clientX >= band.left && u.clientX <= band.right && u.clientY >= band.top && u.clientY <= band.bottom;
      if (over !== inside) void saveCover({ ...cover, inside: over });
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
  const who = personName(p.editors?.[0] ?? p.created_by);
  const key = p.published && !p.may.edit ? "pages.changed-published" : "pages.changed-edited";
  const editable = "outline-none empty:before:pointer-events-none empty:before:text-muted-foreground/60 empty:before:content-[attr(data-placeholder)] focus-visible:rounded-sm focus-visible:ring-1 focus-visible:ring-ring/70";
  return (
    <div
      ref={block}
      className={`group/head flex flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-4 [:root[data-cover-moving]_&]:pointer-events-none ${inside
        // In the banner's own grid cell, at its foot: the cell is as tall as the taller of the two, so the banner holds its title.
        ? `relative z-10 col-start-1 row-start-1 self-end rounded-b-xl px-4 pb-4 pt-16 sm:px-8 sm:pb-7 ${light ? "text-neutral-900" : "text-white"}`
        : "relative"} ${shift ? "z-30 opacity-90" : ""}`}
      // A shade from clear to dark — or to light, under dark text — behind the title, so it reads on whatever part of the picture it is on.
      style={{
        ...(inside ? { background: `linear-gradient(to top, ${light ? "rgba(255,255,255,0.72), rgba(255,255,255,0.35) 55%" : "rgba(0,0,0,0.62), rgba(0,0,0,0.28) 55%"}, transparent)` } : {}),
        ...(shift ? { transform: `translate(${shift[0]}px, ${shift[1]}px)` } : {}),
      }}
    >
      <span className="group/icon relative shrink-0">
        <span
          className={`flex size-16 touch-none text-4xl sm:size-20 sm:text-5xl select-none items-center justify-center rounded-xl ${inside ? "bg-white/90 shadow-sm" : "ms-surface bg-muted"} ${p.may.edit && cover ? (shift ? "cursor-grabbing" : "cursor-grab") : ""}`}
          onPointerDown={drag}
        ><FeedIcon icon={p.icon || "icon:hash"} size={52} /></span>
        {/* No cover yet: one to add, on the icon while it is hovered. */}
        {!cover && p.may.edit && <AddCover onSave={saveCover} onIcon />}
      </span>
      {/* On a phone the words take a row of their own under the icon: beside it they had half the width. */}
      <div className="grid min-w-0 flex-1 gap-1.5 max-sm:order-3 max-sm:basis-full">
        <Written
          as="h1"
          p={p}
          field="name"
          onSaved={onSaved}
          className={`line-clamp-2 break-words text-2xl font-bold sm:text-3xl leading-tight tracking-tight ${p.may.edit ? `${editable} ${editBg}` : "sm:truncate"} ${inside && !light ? "drop-shadow-sm" : ""}`}
        />
        {(p.description || p.may.edit) && (
          <Written
            as="p"
            p={p}
            field="description"
            onSaved={onSaved}
            className={`line-clamp-2 text-base font-medium sm:line-clamp-none ${p.may.edit ? `outline-none empty:before:content-[attr(data-placeholder)] ${!inside ? "empty:before:text-muted-foreground/60" : light ? "empty:before:text-[var(--cover-ink-faint,#404040)]" : "empty:before:text-white/60"} focus-visible:rounded-sm focus-visible:ring-1 focus-visible:ring-ring/70 ${editBg}` : ""} ${!inside ? "text-muted-foreground" : light ? "text-[var(--cover-ink-soft,#262626)]" : "text-white/85"}`}
          />
        )}
        {/* When it last changed, and by whom: at a glance, not in a dialog. */}
        {p.updated_at && (
          <p className={`pt-0.5 text-xs ${!inside ? "text-muted-foreground" : light ? "text-[var(--cover-ink-soft,#262626)]" : "text-white/70"}`}>
            {t(who ? `${key}-by` : key, { when: since(p.updated_at), who })}
          </p>
        )}
      </div>
      <div className={`flex shrink-0 items-center gap-1 max-sm:ms-auto ${!inside ? "" : light ? "self-start [&_button]:text-neutral-900 [&_button:hover]:bg-black/10 [&_button:hover]:text-neutral-900" : "self-start [&_button]:text-white [&_button:hover]:bg-white/15 [&_button:hover]:text-white"}`}>
        {menu}
      </div>
    </div>
  );
}

/**
 * The notes written in the page's words, under it: `[^like this]` becomes a
 * number where it stands and a line here, in reading order. The numbers are
 * put on the marks themselves once the words are drawn, so nothing has to
 * count them as they are written.
 */
function Footnotes({ page }: { page: Page | null }) {
  const [list, setList] = React.useState<string[]>([]);
  React.useEffect(() => {
    const count = () => {
      const words = document.querySelector("main") ?? document.body;
      const marks = [...words.querySelectorAll("sup[data-note]")] as HTMLElement[];
      marks.forEach((mark, i) => (mark.textContent = String(i + 1)));
      const next = marks.map((mark) => mark.getAttribute("data-note") ?? "");
      setList((now) => (now.length === next.length && now.every((x, i) => x === next[i]) ? now : next));
    };
    // A few passes, since a page arrives in pieces: its words, then its tables; again whenever the words change.
    const waits = [0, 150, 600, 1500].map((wait) => setTimeout(count, wait));
    let soon: ReturnType<typeof setTimeout> | undefined;
    const watching = new MutationObserver(() => {
      clearTimeout(soon);
      soon = setTimeout(count, 120);
    });
    const words = document.querySelector("main");
    if (words) watching.observe(words, { childList: true, subtree: true, characterData: true });
    return () => {
      waits.forEach(clearTimeout);
      clearTimeout(soon);
      watching.disconnect();
    };
  }, [page]);
  if (!list.length) return null;
  return (
    <section className="grid gap-2 border-t pt-4">
      <h2 className="text-sm font-semibold text-muted-foreground">{t("pages.notes-foot")}</h2>
      <ol className="grid gap-1.5">
        {list.map((note, i) => (
          <li key={i} className="flex gap-2 text-sm text-muted-foreground">
            <span className="shrink-0 font-medium text-primary">{String(i + 1)}</span>
            <span className="min-w-0 flex-1">{note}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * A look at a page before going to it: hovering a link in the words holds
 * its name, what it is for, and how it begins, in a card beside it. What is
 * read is kept for this visit, so the second hover shows at once.
 */
function LinkPreviews() {
  const [card, setCard] = React.useState<{ page: { name: string; icon: string; description: string }; lines: string[]; left: number; top: number; below: number; at: DOMRect } | null>(null);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const known = new Map<string, Promise<{ name: string; icon: string; description: string; blocks: Block[] } | null>>();
    const read = (id: string) => {
      if (!known.has(id)) known.set(id, sluurp.pages.read(id).then((p) => p as never).catch(() => null));
      return known.get(id)!;
    };
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let over: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(waiting);
      over = null;
      setCard(null);
    };
    const show = async (link: HTMLElement) => {
      const id = (link.getAttribute("href") ?? "").split("/").pop() ?? "";
      if (!id) return;
      const page = await read(id);
      if (!page || over !== link) return;
      const lines = (page.blocks ?? [])
        // Its words, plainly: no tags, and a link reading as its name.
        .map((b) => ((b as { text?: string }).text ?? "").replace(/<[^>]*>/g, " ").replace(/\[\[@?([^\]]{1,120})\]\]/g, "$1").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 3);
      const at = link.getBoundingClientRect();
      setCard({ page, lines, left: at.left, top: at.top, below: at.bottom + 8, at });
    };
    const enter = (e: Event) => {
      const link = (e.target as HTMLElement | null)?.closest?.('a[data-link="page"]') as HTMLElement | null;
      if (!link || link === over) return;
      hide();
      over = link;
      // A moment's hovering, so a pointer crossing the words shows nothing.
      waiting = setTimeout(() => void show(link), 350);
    };
    const leave = (e: Event) => {
      const to = (e as MouseEvent).relatedTarget as HTMLElement | null;
      if (over && to?.closest?.('a[data-link="page"]') === over) return;
      hide();
    };
    document.addEventListener("mouseover", enter, true);
    document.addEventListener("mouseout", leave, true);
    addEventListener("scroll", hide, { capture: true, passive: true });
    return () => {
      hide();
      document.removeEventListener("mouseover", enter, true);
      document.removeEventListener("mouseout", leave, true);
      removeEventListener("scroll", hide, { capture: true });
    };
  }, []);
  // Beside the link, below it where there is room and above it where there is not.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || !card) return;
    const b = el.getBoundingClientRect();
    el.style.left = `${Math.round(Math.max(8, Math.min(card.left, innerWidth - b.width - 8)))}px`;
    el.style.top = `${Math.round(card.below + b.height > innerHeight - 8 ? Math.max(8, card.top - b.height - 8) : card.below)}px`;
  }, [card]);
  if (!card) return null;
  return createPortal(
    <div ref={box} className="pointer-events-none fixed z-50 w-72 rounded-xl border bg-popover p-3 text-popover-foreground shadow-md">
      <div className="flex items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={card.page.icon || "icon:hash"} size={14} /></span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{card.page.name}</span>
      </div>
      {card.page.description && <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{card.page.description}</p>}
      {card.lines.length > 0 && <div className="mt-2 grid gap-1 border-t pt-2 text-xs text-muted-foreground">{card.lines.map((l, i) => <p key={i} className="line-clamp-2">{l}</p>)}</div>}
    </div>,
    document.body,
  );
}

/** Each page's article as last set, shown while it is set again (no flash). */
const setShown = new Map<string, HTMLElement>();

/** A run of an article's words set by Pretext, into a box of its own: its flow drawn by hand, not by React. */
function FlowRun({ blocks, page, drop, face, aside, wash, emoji, heads, alone, onSet }: {
  blocks: Block[]; page: string; drop: boolean; face: "default" | "serif" | "mono"; aside: (block: string) => Node | null;
  wash?: string; emoji?: string; heads: boolean; alone: boolean; onSet: () => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    let current = true;
    void import("@sluurp-plugins/blocks/client/flow.ts").then((m) => {
      if (!current || !box.current) return;
      const flow = m.ArticleFlow(blocks, page, drop, aside, face);
      // In px, for a coloured block: the flow reads it as a number.
      if (wash) flow.style.setProperty("--article-inset", "16px");
      // A run opening with a heading has the room above it a heading has within a run; one that is a heading alone keeps close to what it heads.
      if (!wash && heads) flow.style.marginTop = "1rem";
      if (!wash && heads && alone) flow.style.marginBottom = "-0.5rem";
      box.current.replaceChildren(flow);
      const ready = (flow as HTMLElement & { ready?: Promise<void> }).ready ?? Promise.resolve();
      void ready.finally(() => current && onSet());
    }).catch(() => current && onSet());
    return () => {
      current = false;
    };
  }, [blocks, face, drop]);
  if (!wash) return <div ref={box} />;
  // As the editor washes it: the colour round the words, taking no room; a callout's emoji at its start.
  return emoji ? (
    <div style={{ position: "relative", background: wash, padding: "0.75rem 0 0.75rem 2.25rem", borderRadius: "0.75rem", margin: "0.5rem auto", width: "100%", maxWidth: "calc(100% - 2 * var(--article-inset))", boxSizing: "border-box" }}>
      <span aria-hidden="true" style={{ position: "absolute", left: "1rem", top: "0.8rem", fontSize: "1.25rem", lineHeight: 1.6 }}>{emoji}</span>
      <div ref={box} />
    </div>
  ) : (
    <div style={{ background: wash, padding: "0.75rem 0", borderRadius: "0.75rem", margin: "0.5rem auto", width: "100%", maxWidth: "calc(100% - 2 * var(--article-inset))" }}>
      <div ref={box} />
    </div>
  );
}

/**
 * Read (by a reader, or in reading mode), an article is set as a magazine
 * sets it: its runs of words laid out round their figures and across columns
 * (flow.ts), and what Pretext cannot set — a table, a board, a chart — drawn
 * between them. Shown whole once every run is set: the first time the page
 * waits unseen; set again, what was shown stays until the new one is ready.
 */
function Article({ p, blocks, face, editor }: { p: Page; blocks: Block[]; face: "default" | "serif" | "mono"; editor: (blocks: Block[], editable: boolean, also?: () => HTMLElement | null) => React.ReactNode }) {
  const s = useScreen();
  const [reading] = useSignal(readingMode);
  const lang = language();
  const box = React.useRef<HTMLDivElement>(null);
  const before = React.useRef<HTMLDivElement>(null);
  // Beside each paragraph, a reader's handle: its notes, to read or add to — the hosts made by the flow, filled by React.
  const [asides, setAsides] = React.useState<{ host: HTMLElement; block: string }[]>([]);
  const aside = React.useCallback((block: string) => {
    // Reading mode is for reading: no Ask or Comment beside the words, nor on words chosen.
    if (reading) return null;
    const b = blocks.find((x) => x.id === block);
    if (!b || !["text", "h1", "h2", "h3", "quote", "bullet", "number"].includes(b.type) || !(b.text ?? "").trim()) return null;
    const host = document.createElement("span");
    host.className = "contents";
    queueMicrotask(() => setAsides((now) => [...now.filter((x) => x.host.isConnected), { host, block }]));
    return host;
  }, [blocks, reading]);
  // What is set, in runs: a block given a colour is a run of its own, set on its wash.
  const runs = React.useMemo(() => {
    const out: { flows: boolean; tone: string; blocks: Block[]; emoji?: string }[] = [];
    for (const b of blocks) {
      // A callout set as a run of its own too: its words on its box's colour, its emoji beside them.
      if (b.type === "callout" && (b.text ?? "").trim()) {
        out.push({ flows: true, tone: b.color || "callout", blocks: [{ ...b, type: "text" }], emoji: b.emoji ?? "💡" });
        continue;
      }
      const flows = FLOWS.has(b.type);
      const tone = flows ? b.color ?? "" : "";
      const last = out[out.length - 1];
      if (last && last.flows === flows && !last.tone && !tone) last.blocks.push(b);
      else out.push({ flows, tone, blocks: [b] });
    }
    // A heading ending a run heads what comes next: it leaves its run, to stand just above that, not alone at a column's foot.
    for (let i = out.length - 2; i >= 0; i--) {
      const last = out[i]!.blocks[out[i]!.blocks.length - 1]!;
      if (out[i]!.flows && out[i]!.blocks.length > 1 && /^h[1-3]$/.test(last.type)) {
        out[i]!.blocks.pop();
        out.splice(i + 1, 0, { flows: true, tone: "", blocks: [last] });
      }
    }
    return out;
  }, [blocks]);
  const flowing = runs.filter((r) => r.flows).length;
  const [set, setSet] = React.useState(0);
  const done = set >= flowing;
  // The first time, the page's content waits unseen (its background shows at once); never longer than 1.5 s.
  React.useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>("main");
    const kept = setShown.get(p.id);
    if (kept && before.current) before.current.replaceChildren(kept.cloneNode(true));
    if (!main || kept) return;
    main.dataset.setting = "";
    const stop = setTimeout(() => delete main.dataset.setting, 1500);
    return () => clearTimeout(stop);
  }, [p.id, runs, face]);
  React.useLayoutEffect(() => {
    if (!done || !box.current) return;
    const main = document.querySelector<HTMLElement>("main");
    setShown.set(p.id, box.current);
    before.current?.replaceChildren();
    if (main) delete main.dataset.setting;
    // Its ground remembered, for the next load to paint before anything else (the app's index.html).
    try {
      if (main) localStorage.setItem("sluurp.ground", getComputedStyle(main).backgroundColor);
    } catch {}
  }, [done]);
  React.useEffect(() => setSet(0), [runs, face]);
  const onSet = React.useCallback(() => setSet((n) => n + 1), []);
  // The drop cap only in reading mode, and on the first run with words in it.
  let drop = reading;
  return (
    <div style={{ position: "relative" }}>
      {!done && <div ref={before} aria-hidden="true" />}
      <div ref={box} className="grid gap-4" style={done || !setShown.has(p.id) ? undefined : { position: "absolute", inset: "0 0 auto 0", visibility: "hidden" }}>
        {runs.map((r, i) => {
          // On the reading column too, as the words above and below it are.
          if (!r.flows) return <div key={i} lang={lang} className="[&_p]:[text-align:justify] [&_p]:[hyphens:auto]">{editor(r.blocks, false)}</div>;
          const colour = r.tone ? paletteColour(r.tone) ?? TINTS[r.tone] ?? null : null;
          // A callout's box: its colour a shade stronger, or the grey the editor gives it.
          const wash = r.tone ? (colour ? washOf(colour, r.emoji ? 24 : 16) : r.emoji ? "color-mix(in oklab, var(--muted) 70%, transparent)" : "transparent") : undefined;
          const thisDrop = !r.tone && drop;
          if (!r.tone && r.blocks.some((b) => b.type === "text")) drop = false;
          return (
            <FlowRun
              key={i}
              blocks={r.blocks}
              page={p.id}
              drop={thisDrop}
              face={face}
              aside={aside}
              wash={wash}
              emoji={r.emoji}
              heads={/^h[1-3]$/.test(r.blocks[0]!.type)}
              alone={r.blocks.length === 1}
              onSet={onSet}
            />
          );
        })}
        {/* Choosing words in the set page: an editor of none of them, unseen, whose Ask and Comment answer for the words chosen in the lines Pretext drew. */}
        <div className="h-0 overflow-visible [&_[data-block]]:hidden">{editor([], false, () => box.current)}</div>
      </div>
      {asides.map(({ host, block }) =>
        createPortal(
          <Tip label={t("blocks.note-about")}>
            <Button variant="ghost" size="icon" className="size-6 text-muted-foreground/70 hover:text-foreground [&_svg]:size-4" aria-label={t("blocks.note-about")} onClick={() => s.notes.openBlock(block, "note")}>
              {ICON.bot()}
            </Button>
          </Tip>,
          host,
          `${block}`,
        ),
      )}
    </div>
  );
}

/** The page's words: its editor, or — read as an article — set by Pretext. */
function Words({ p }: { p: Page }) {
  const s = useScreen();
  const [look] = useSignal(s.look);
  const [reading] = useSignal(readingMode);
  const [notes] = useSignal(s.notes.notes);
  const tables = React.useRef([...p.tables]);
  // Each table as first drawn on this page: drawn again as the page draws itself, a table rebuilt lost what was open in it.
  const editor = (blocks: Block[], editable: boolean, also?: () => HTMLElement | null) => (
    <BlockEditor
      blocks={blocks}
      editable={editable}
      also={also}
      page={p.id}
      chartSources={() => p.tables.map((x, i) => ({ collection: x.collection, name: p.tables.length > 1 ? t("chart.table-n", { n: i + 1 }) : t("chart.this-table") }))}
      onChange={s.saveBlocks}
      look={() => s.look.peek()}
      links={pageLinks}
      notes={notes}
      {...(p.may.edit && p.may.ai
        ? {
            assist: async (text: string, action: AssistAction, options: { language?: string; around?: string }) => (await sluurp.pages.assist(p.id, text, action, options)).text,
            onAssisted: (undo: () => void) => {
              s.checkpoint();
              notify(t("blocks.assist-kept"), { undo });
            },
          }
        : {})}
      table={(b: Block) => {
        const table = tables.current.find((x) => x.collection === b.table);
        return table ? <TableBlock key={table.collection} host={p} table={table} /> : null;
      }}
      contents={() => <ContentsBlock book={p.id} title={p.name} />}
      pages={(b: Block, change: (next: Block) => void) => <PagesBlock host={p} block={b} change={change} />}
      action={(b: Block) => <ActionButton page={p} block={b} />}
      newTable={async () => {
        try {
          const made = await sluurp.pages.addTable(p.id, starterFields());
          tables.current.push(made);
          return made.collection;
        } catch (error) {
          complain(error);
          return null;
        }
      }}
      dropTable={(collection: string) => new Promise<boolean>((go) => s.droppingTable.set({ collection, go }))}
    />
  );
  // What the page says now: its writer's latest, saved or on its way — switching modes keeps every change.
  const blocks = s.latest() ?? p.blocks;
  // An article — and only an article — is set by Pretext, when it is read; any other page is as its editor draws it.
  const set = (!p.may.edit || reading) && reading && blocks.some((b) => b.type === "text");
  if (set) return <Article p={p} blocks={blocks} face={(look.font ?? "default") as "default" | "serif" | "mono"} editor={editor} />;
  return <>{editor(blocks, p.may.edit)}</>;
}

/** Reading mode chosen: its one way out, top right, and the reader's own margins. */
function ReadingControls() {
  const [kept] = useSignal(readingMargin);
  // The thumb follows the pointer at once; the words follow a frame at a time.
  const [margin, setMargin] = React.useState(kept);
  React.useEffect(() => setMargin(kept), [kept]);
  const value = (v: number | readonly number[]) => (Array.isArray(v) ? v[0]! : (v as number));
  return (
    <div className="fixed right-6 top-3 z-50 flex gap-1.5 print:hidden">
      {/* The margins, the reader's own: the words stay centred. */}
      <Popover>
        <Tip label={t("pages.reading-margins")}>
          <PopoverTrigger render={<Button variant="ghost" size="icon" className="size-9 shrink-0 aspect-square rounded-full bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground" aria-label={t("pages.reading-margins")} />}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4v16" /><path d="M20 4v16" /><path d="M9 8h6" /><path d="M9 12h6" /><path d="M9 16h6" /></svg>
          </PopoverTrigger>
        </Tip>
        <PopoverContent side="bottom" align="end" className="w-56">
          <div className="grid gap-2">
            <span className="text-sm">{t("pages.reading-margins")}</span>
            <Slider min={0} max={25} step={1} aria-label={t("pages.reading-margins")} value={margin} onValueChange={(v) => (setMargin(value(v)), showReadingMargin(value(v)))} onValueCommitted={(v) => keepReadingMargin(value(v))} />
          </div>
        </PopoverContent>
      </Popover>
      <Tip label={t("pages.reading-leave")}>
        <Button variant="ghost" size="icon" className="size-9 shrink-0 aspect-square rounded-full bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground" aria-label={t("pages.reading-leave")} onClick={() => setReadingMode(false)}>{ICON.x()}</Button>
      </Tip>
    </div>
  );
}

/** The page, once it is in. */
function PageBody({ real }: { real: Page }) {
  useSignal(people);
  // Who wrote it, by name: reading mode's byline as much as the title's "edited by" (kept, so asked once).
  React.useEffect(() => void loadPeople(), []);
  const s = useScreen();
  const [quiet] = useSignal(s.quiet);
  const [look] = useSignal(s.look);
  const [accent] = useSignal(s.accent);
  const [reading] = useSignal(readingMode);
  const [shown] = useSignal(s.shown);
  const [tone] = useSignal(s.tone);
  const [isPhone] = useSignal(phone);
  const [draftNow] = useSignal(s.draftNow);
  const [wasNew] = useSignal(s.wasNew);
  const [all] = useSignal(pages);
  // Locked or being read, its writers see it as its readers do: nothing to change, no agent.
  const p: Page = quiet ? { ...real, may: { ...real.may, edit: false, ai: false } } : real;
  /** An article's head set on its cover: on a phone, whenever it has one. */
  const onBand = isPhone && !!shown;
  const props = propsOf(p, () => all);
  const set = (saved: Page) => s.page.set(saved);
  const band = <CoverBand cover={() => s.shown()} editable={p.may.edit} pageId={p.id} onSave={s.saveCover} onUpload={s.uploadCover} tone={s.tone} tint={s.tint} palette={s.coverPalette} />;
  const main = () => document.querySelector("main");
  return (
    // Its sections — the header, the page: on a phone 8px apart, the page's padding; wider, 32.
    <div className={`grid w-full grid-cols-[minmax(0,1fr)] gap-2 sm:gap-8 sm:px-12 sm:pt-5 ${look.full !== false ? "" : "max-w-4xl"} ${accent ? `page-tinted ${s.themeClass}` : ""} ${reading ? "article-body" : ""}`}>
      {reading ? (
        // An article: its section, headline, deck and byline, the page's buttons beside them, and its picture under them, wide.
        // On a phone, its head set on the picture, at the foot of it, on a shade that keeps the words readable.
        <div className={`relative grid grid-cols-[minmax(0,1fr)] ${onBand ? "gap-0" : "gap-6"}`}>
          <div className={onBand ? `article-on-band relative z-10 col-start-1 row-start-1 self-end rounded-b-xl px-4 pb-4 pt-12 ${tone === "light" ? "is-light" : "is-dark"}` : "relative"}>
            <div className="min-w-0"><ArticleHead page={p} section={all.find((x) => x.id === p.parent)} author={personName(p.created_by ?? "") ?? ""} onSaved={set} /></div>
            {!onBand && <div data-reading-hide="" className="absolute right-0 top-0 flex items-center gap-1"><PageButtons real={real} /></div>}
          </div>
          <div className={onBand ? "col-start-1 row-start-1 grid" : "contents"}>{band}</div>
          {onBand && <div data-reading-hide="" className="flex items-center justify-end gap-1 pt-2"><PageButtons real={real} /></div>}
        </div>
      ) : (
        <div className="relative grid grid-cols-[minmax(0,1fr)] gap-6">
          {band}
          <TitleBlock p={p} cover={shown} tone={tone} saveCover={s.saveCover} menu={<PageButtons real={real} />} onSaved={set} />
        </div>
      )}
      {/* In a folder: its values for the folder's properties, under its title. */}
      {props.length > 0 && <PropsPanel page={p} props={props} onSaved={set} />}
      {p.may.edit && p.published && (draftNow ?? p.draft) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
          <span className="size-2 shrink-0 rounded-full bg-amber-500" />
          <span className="min-w-0 flex-1 text-muted-foreground">{t("pages.draft-waiting")}</span>
          <Button variant="ghost" size="sm" onClick={() => s.changes.set(true)}>{t("pages.changes")}</Button>
          <Button size="sm" onClick={() => s.publishing.set(true)}>{t("pages.publish")}</Button>
        </div>
      )}
      {wasNew && p.published && (
        <div className="flex flex-wrap items-start gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-medium">{t("pages.updated", { when: formatDateTime(p.published.at) })}</span>
            {p.published.changelog && <span className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">{p.published.changelog}</span>}
          </span>
          <Button variant="ghost" size="sm" onClick={() => s.changes.set(true)}>{t("pages.changes-see")}</Button>
          <Button variant="ghost" size="icon" className="size-8" aria-label={t("pages.cancel")} onClick={() => s.wasNew.set(false)}>{ICON.x()}</Button>
        </div>
      )}
      {/* What opens from the words themselves — a day's calendar, a cell's menu — takes the page's colours; the page's own menu keeps the app's. */}
      <div className="contents" data-page-words="true" data-scope={accent ? s.themeClass : ""}>
        <Words key={`${p.id}:${quiet}`} p={p} />
      </div>
      <PageDialog key={real.updated_at} open={s.editing} page={real} onSaved={(saved) => { set(saved); loadPages(true); }} />
      <TableDrop p={p} />
      <Footnotes page={real} />
      <ChapterNav page={p} />
      <Toc root={main} />
      <div data-reading-hide="" className="contents"><ContentsSheet root={main} title={t("pages.contents")} /></div>
      {reading && <ReadingControls />}
      <ScrollTop root={main} />
      <HighlightLayer />
      <LinkPreviews />
    </div>
  );
}

/** A table asked to be deleted outright: asked plainly first. */
function TableDrop({ p }: { p: Page }) {
  const s = useScreen();
  const [asked] = useSignal(s.droppingTable);
  return (
    <ConfirmDrop
      open={!!asked}
      onCancel={() => {
        s.droppingTable.set(null);
        asked?.go(false);
      }}
      onAction={async () => {
        s.droppingTable.set(null);
        if (!asked) return;
        try {
          await sluurp.pages.removeTable(p.id, asked.collection);
          asked.go(true);
        } catch (error) {
          complain(error);
          asked.go(false);
        }
      }}
    />
  );
}

const ConfirmDrop = ({ open, onCancel, onAction }: { open: boolean; onCancel: () => void; onAction: () => void }) => (
  <Confirm open={open} onOpenChange={(on) => !on && onCancel()} title={t("pages.delete-table")} description={t("pages.delete-table-confirm")} action={t("pages.delete-table")} destructive onAction={onAction} />
);

/** The agent, to a page's writers and not while it is read: its code fetched then. */
function AgentPanel() {
  const s = useScreen();
  const [quiet] = useSignal(s.quiet);
  const [p] = useSignal(s.page);
  const shown = !quiet && !!p?.may.edit && !!p?.may.ai;
  // Hidden while locked or not for this writer, never taken away: taken away, it would stop following the page's width.
  return (
    <div className={shown ? "w-full" : "hidden"}>
      {shown && (
        <React.Suspense fallback={null}>
          <Agent page={() => s.page()} onApplied={async () => { loadPages(true); await s.reload(); }} />
        </React.Suspense>
      )}
    </div>
  );
}

/**
 * Which drawing of the page this is: a copy the screen is given (the server's, after this browser's; one brought
 * back or published) is drawn anew, its editor and boards made from it, not kept from the copy before.
 */
const drawings = new WeakMap<Page, number>();
let drawn = 0;
const drawing = (p: Page) => drawings.get(p) ?? (drawings.set(p, ++drawn), drawn);

/** A page, by id: the screen the app's route shows. */
export function PageScreen({ id, showChanges = false }: { id: string; showChanges?: boolean }) {
  const s = useModel(`page:${id}:${showChanges}`, () => makeScreen(id, showChanges));
  React.useEffect(() => s.end, []);
  const [gone] = useSignal(s.gone);
  const [real] = useSignal(s.page);
  const [spell] = useSignal(spellcheck);
  const [accent] = useSignal(s.accent);
  return (
    <ScreenContext.Provider value={s}>
      {/* Its own boundary: a part loading below never discards this screen's model, made once as it first draws. */}
      <React.Suspense fallback={null}>
      {/* Inherited by everything written on the page: its title, its subtitle, its blocks. */}
      <div spellCheck={spell} style={accent ? ({ "--page-hue": accent.hue, "--page-sat": `${accent.sat}%` } as React.CSSProperties) : undefined}>
        {gone ? <Empty message={t("pages.gone")} /> : !real ? <div className="grid gap-4"><Skeleton className="h-14 w-1/2" /><Skeleton className="h-64 w-full" /></div> : <PageBody key={drawing(real)} real={real} />}
        <AgentPanel />
        <NotesSheet notes={s.notes} />
        <NotePreview notes={s.notes} />
        <PublishDialog open={s.publishing} page={real} onPublished={(p) => { s.draftNow.set(null); s.page.set(p); loadPages(true); }} />
        <ChangesDialog
          open={s.changes}
          page={real}
          current={() => {
            const p = s.page.peek();
            return p ? { name: p.name, description: p.description, blocks: (s.latest() ?? p.blocks) as Side["blocks"] } : null;
          }}
          onRestored={(p) => void s.reload(p)}
        />
        <HistoryDialog open={s.looking} page={real} onRestored={(p) => { void s.reload(p); loadPages(true); }} />
      </div>
    </React.Suspense>
    </ScreenContext.Provider>
  );
}

/* ------------------------------------------------------------ shared */

/** A shared table: its rows as they are, nothing to change. */
function SharedTable({ table, columns, view }: { table: PageTable & { rows: Record<string, any>[] }; columns: Record<string, PageColumn>; view?: { hidden?: string[]; order?: string[] } }) {
  // As its first view shows it: hidden columns hidden, in their order.
  const order = view?.order ?? [];
  const at = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length + table.fields.findIndex((f) => f.name === name));
  const fields = table.fields.filter((f) => !(view?.hidden ?? []).includes(f.name)).sort((a, b) => at(a.name) - at(b.name));
  const label = (name: string) => columns[name]?.title?.trim() || fieldLabel(name);
  const cell = (f: PageField, v: any): React.ReactNode => {
    if (f.type === "bool") return <span className="flex justify-center"><Checkbox checked={!!v} disabled aria-label={label(f.name)} /></span>;
    if (f.type === "select") return <span className="flex justify-center"><Pill field={f} value={String(v ?? "")} /></span>;
    if (f.type === "date") return v ? String(v).slice(0, 10) : "";
    if (v && typeof v === "object") return v.name ?? "";
    return v === null || v === undefined ? "" : String(v);
  };
  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              {fields.map((f) => (
                <th key={f.name} className={`h-8 border-r px-3 text-left text-xs font-medium last:border-r-0 ${f.type === "bool" || f.type === "select" ? "text-center" : ""}`}>
                  <span className={`flex items-center gap-1.5 ${f.type === "bool" || f.type === "select" ? "justify-center" : ""}`}>{columns[f.name]?.icon ? <span className="text-sm leading-none">{columns[f.name]!.icon}</span> : typeIcon(f.type)}{label(f.name)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i} className="border-b last:border-b-0">
                {fields.map((f) => <td key={f.name} className="border-r px-3 py-2 text-sm last:border-r-0">{cell(f, row[f.name])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** A shared page's cover and title, its palette its own. */
function SharedHead({ token, p }: { token: string; p: Awaited<ReturnType<typeof sluurp.pages.shared>> }) {
  const st = useModel(`shared:${token}`, () => {
    const tone = signal<"light" | "dark">("dark");
    const cover = signal(p.look?.noCover ? null : (p.cover ?? null));
    const fromCover = signal<string[] | null>(null);
    effect(() => {
      const base = p.look?.palette?.length ? p.look.palette : fromCover() ?? defaultPalette();
      basePagePalette.set(base);
      pageSaturation.set(p.look?.saturation ?? SATURATION_CHOSEN);
      pagePalette.set(saturate(base, p.look?.saturation ?? SATURATION_CHOSEN));
    });
    return { tone, cover, fromCover };
  });
  const [tone] = useSignal(st.tone);
  const [cover] = useSignal(st.cover);
  return (
    <React.Suspense fallback={null}>
    <div className="relative mb-4 grid grid-cols-[minmax(0,1fr)] gap-6">
      <CoverBand cover={() => st.cover()} editable={false} shareToken={token} tone={st.tone} palette={st.fromCover} />
      <TitleBlock p={{ ...(p as unknown as Page), may: { edit: false } as Page["may"] }} cover={cover} tone={tone} saveCover={async () => {}} menu={null} />
    </div>
    </React.Suspense>
  );
}

/**
 * A page opened by its link: no sign-in, no sidebar, no way into the rest
 * of the app — the page, as its maker wrote it, and nothing to change.
 */
export function SharedPage({ token }: { token: string }) {
  const [got, setGot] = React.useState<Awaited<ReturnType<typeof sluurp.pages.shared>> | null>(null);
  const [gone, setGone] = React.useState(false);
  React.useEffect(() => {
    sluurp.pages.shared(token).then(setGot).catch(() => setGone(true));
  }, [token]);
  return (
    <div className="min-h-svh bg-background px-4 py-10 sm:px-8">
      {gone ? <div className="mx-auto max-w-md pt-20"><Empty message={t("pages.share-gone")} /></div> : !got ? (
        <div className="mx-auto grid max-w-3xl gap-4"><Skeleton className="h-14 w-1/2" /><Skeleton className="h-64 w-full" /></div>
      ) : (
        <article className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-6">
          <SharedHead token={token} p={got} />
          <BlockEditor
            blocks={got.blocks}
            editable={false}
            onChange={() => {}}
            table={(b: Block) => {
              const table = got.tables.find((x) => x.collection === b.table);
              return table ? <SharedTable table={table} columns={got.columns?.[table.collection] ?? {}} view={got.views?.[table.collection]?.[0]} /> : null;
            }}
            newTable={async () => null}
            look={() => got.look ?? {}}
          />
        </article>
      )}
    </div>
  );
}

