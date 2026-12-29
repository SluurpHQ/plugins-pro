/**
 * A page as a PDF file: its words and its tables' rows, laid out for paper.
 *
 * Built here with pdfmake — Sluurp ships it (`sluurp/pdf`), fetched the first time somebody
 * exports — rather than by the browser's print dialog, which leaves margins,
 * headers, page breaks and the file's name to whichever browser it is and
 * needs a person at the dialog. This is a file, the same from every browser.
 */

import type { PageBlock, PageField, PageTable } from "@sluurp/client";
import { FEED_ICONS } from "./icons.tsx";
import { parseGrid, TINTS, whiteLines } from "@sluurp-plugins/blocks/client/grid-text.ts";
import { pagePalette } from "@sluurp-plugins/blocks/client/palette.ts";
import { parse as parseInline, type Piece } from "@sluurp-plugins/blocks/client/inline.ts";
import { sluurp } from "@sluurp-plugins/blocks/client/host.tsx";
import { pdfKit } from "./pdf-kit.ts";
import notoEmoji from "./fonts/NotoEmoji.ttf" with { type: "file" };
/** A file's name for the PDF, as the kit makes it: known once the kit has loaded, which it has before any PDF is saved. */
let fileName = (name: string) => name;
const pdfmake = () => pdfKit().then((k) => ((fileName = k.fileName), k.pdfmake()));

type Row = Record<string, unknown>;
interface Doc {
  /** The page's id: what its figures' pictures are fetched by. */
  id?: string;
  name: string;
  /** An emoji, or `icon:<name>` from the app's set. */
  icon?: string;
  description: string;
  blocks: PageBlock[];
  tables: (PageTable & { rows: Row[] })[];
  /** Notes to print under their paragraphs, by the paragraph's id. */
  notes?: Record<string, { who: string; body: string; quote: string }[]>;
  /** The page's palette, as hex: what its colours are places in. The open page's when unset. */
  palette?: string[];
}

export { pdfmake };

/**
 * An emoji or one of the app's icons as a picture. A PDF's fonts have no
 * emoji in them — pdfmake's Roboto has none, and embedding a colour emoji
 * font is megabytes — so each is drawn once, by this device's own emoji
 * font or from the icon's SVG, and put in the PDF as an image.
 */
async function picture(icon: string, px = 96): Promise<string | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const g = canvas.getContext("2d");
  if (!g) return null;
  if (icon.startsWith("icon:")) {
    const paths = FEED_ICONS[icon.slice(5)];
    if (!paths) return null;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="#44403c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    g.drawImage(img, 0, 0, px, px);
  } else {
    g.font = `${Math.round(px * 0.82)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(icon, px / 2, px / 2 + px * 0.04);
  }
  return canvas.toDataURL("image/png");
}

/**
 * Emoji in running text: set in Noto Emoji, the black-and-white one, since
 * a PDF cannot use a colour emoji font and a picture cannot sit inside a
 * line. The rest of the line stays in Roboto. The font comes with the plugin
 * (fonts/, SIL Open Font License), fetched only for a page that has emoji in its words.
 */
const EMOJI = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*/gu;
let emojiFont: Promise<string> | null = null;
function loadEmojiFont(): Promise<string> {
  emojiFont ??= (async () => {
    const bytes = new Uint8Array(await (await fetch(notoEmoji)).arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  })();
  return emojiFont;
}

/**
 * A line's inline Markdown as pdfmake's own runs: bold, italic, code,
 * struck, highlighted, links — so text still flows and breaks across pages.
 * Its emoji in the emoji font, as `runs` does.
 */
function rich(text: string): string | Record<string, unknown>[] {
  const pieces = parseInline(text);
  if (pieces.length === 1 && pieces[0]?.kind === "text") return runs(text);
  const out: Record<string, unknown>[] = [];
  const walk = (list: Piece[], look: Record<string, unknown>) => {
    for (const p of list) {
      if (p.kind === "text") for (const r of [runs(p.text)].flat()) out.push({ ...(typeof r === "string" ? { text: r } : r), ...look });
      else if (p.kind === "strong") walk(p.inner, { ...look, bold: true });
      else if (p.kind === "em") walk(p.inner, { ...look, italics: true });
      else if (p.kind === "strike") walk(p.inner, { ...look, decoration: "lineThrough" });
      else if (p.kind === "mark") walk(p.inner, { ...look, background: "#fde68a" });
      else if (p.kind === "code") out.push({ text: p.text, background: TINT, ...look });
      else if (p.kind === "url") walk(p.label, { ...look, link: p.href, color: "#1d4ed8", decoration: "underline" });
      else if (p.kind === "wiki") out.push({ text: p.person ? `@${p.name}` : p.name, color: "#1d4ed8", ...look });
      else if (p.kind === "note") out.push({ text: "*", sup: true, ...look });
    }
  };
  walk(pieces, {});
  return out;
}

/**
 * Words with emoji in them, set line by line so the emoji can be pictures in
 * colour (pdf-lines.ts); the same words as runs when that is not loaded.
 */
let setter: (typeof import("./pdf-lines.ts"))["setLines"] | null = null;
const WIDTH = 515;
function setWords(text: string, opts: { width?: number; fontSize?: number; bold?: boolean; italics?: boolean; color?: string; margin?: number[] }) {
  if (setter && text.match(EMOJI)) return setter(text, { ...opts, width: opts.width ?? WIDTH, fontSize: opts.fontSize ?? 10.5, lineHeight: 1.25 });
  return { text: rich(text), ...(opts.fontSize ? { fontSize: opts.fontSize } : {}), ...(opts.bold ? { bold: true } : {}), ...(opts.italics ? { italics: true } : {}), ...(opts.color ? { color: opts.color } : {}), ...(opts.margin ? { margin: opts.margin } : {}) };
}

/** Text as runs, its emoji in the emoji font; plain text when it has none. */
function runs(text: string): string | { text: string; font?: string }[] {
  if (!emojiFonts || !text.match(EMOJI)) return text;
  const out: { text: string; font?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(EMOJI)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    // The variation selector asks for colour, which this font does not have.
    out.push({ text: m[0].replace(/️/g, ""), font: "Emoji" });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
/** Whether the emoji font is in this export: without it, runs are plain text. */
let emojiFonts = false;

const INK = "#1c1917";
const MUTED = "#78716c";
const TINT = "#f5f5f4";
const RULE = "#e7e5e4";

/** A field's name as a heading: `due_date` as "Due date". */
const label = (name: string) => {
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const box = (checked: boolean) => ({
  width: 14,
  canvas: [
    { type: "rect", x: 0, y: 2.5, w: 9, h: 9, r: 1.5, lineWidth: 0.8, lineColor: checked ? INK : "#a8a29e", ...(checked ? { color: INK } : {}) },
    ...(checked ? [{ type: "polyline", lineWidth: 1.2, lineColor: "#ffffff", points: [{ x: 2, y: 7 }, { x: 4, y: 9 }, { x: 7.5, y: 5 }] }] : []),
  ],
});

/** A cell's value as words for the paper. */
function cell(field: PageField, value: unknown, nameOf: (id: unknown) => string) {
  if (field.type === "bool") return { stack: [box(!!value)], alignment: "center" };
  if (value === null || value === undefined || value === "") return { text: "", color: MUTED };
  if (field.type === "relation") return { text: runs(typeof value === "object" ? String((value as any).name ?? "") : nameOf(value)) };
  if (field.type === "date") return String(value).slice(0, 10);
  return { text: runs(String(value)) };
}

function table(t: Doc["tables"][number], nameOf: (id: unknown) => string) {
  const fields = t.fields;
  return {
    margin: [0, 4, 0, 10],
    table: {
      headerRows: 1,
      widths: fields.map((f) => (f.type === "bool" ? "auto" : "*")),
      body: [
        fields.map((f) => ({ text: label(f.name), bold: true, fontSize: 9, color: MUTED, alignment: f.type === "bool" ? "center" : "left" })),
        ...t.rows.map((row) => fields.map((f) => cell(f, row[f.name], nameOf))),
      ],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 0 : 0.6),
      vLineWidth: () => 0,
      hLineColor: () => RULE,
      paddingTop: () => 5,
      paddingBottom: () => 5,
      fillColor: (i: number) => (i === 0 ? TINT : null),
    },
  };
}

/** A link as it reads on paper: `[[Fractions]]` is Fractions, `[[@Lisa]]` is @Lisa. */
const unlinked = (text: string) => text.replace(/\[\[(@?)([^\[\]\n]{1,120})\]\]/g, (_, at: string, name: string) => `${at}${name.trim()}`);

/** The page's blocks for paper — consecutive list items as one list, as they read on the page. */
function content(doc: Doc, nameOf: (id: unknown) => string, pictures: Map<string, string>) {
  const out: unknown[] = [];
  const blocks = doc.blocks.map((b) => (b.text ? { ...b, text: unlinked(b.text) } : b));
  // A paragraph's notes, beneath it: small, grey, set in from the left.
  const notesAfter = (from: number, to: number) => {
    for (let j = from; j <= to; j++) {
      for (const n of doc.notes?.[blocks[j]!.id] ?? []) {
        out.push({
          stack: [
            ...(n.quote ? [{ text: `“${n.quote.length > 160 ? `${n.quote.slice(0, 160)}…` : n.quote}”`, italics: true, color: MUTED, fontSize: 8.5 }] : []),
            { text: [{ text: `${n.who}: `, bold: true }, ...[runs(n.body)].flat()], fontSize: 8.5, color: MUTED },
          ],
          margin: [14, 0, 0, 6],
        });
      }
    }
  };
  // Colours as on screen: a place in the page's palette, or one by name.
  const palette = doc.palette?.length ? doc.palette : pagePalette.peek();
  const colourOf = (name: string | undefined) => {
    if (!name) return null;
    const at = name.match(/^c(\d+)$/);
    if (at) return palette[Number(at[1]) % palette.length] ?? null;
    return TINTS[name] ?? null;
  };
  for (let i = 0; i < blocks.length; i++) {
    const start = i;
    const b = blocks[i]!;
    const text = b.text ?? "";
    const before = out.length;
    switch (b.type) {
      case "h1":
        out.push(setWords(text, { fontSize: 18, bold: true, margin: [0, 14, 0, 4] }));
        break;
      case "h2":
        out.push(setWords(text, { fontSize: 15, bold: true, margin: [0, 12, 0, 4] }));
        break;
      case "h3":
        out.push(setWords(text, { fontSize: 12.5, bold: true, margin: [0, 8, 0, 3] }));
        break;
      case "bullet":
      case "number": {
        const items: unknown[] = [];
        while (i < blocks.length && blocks[i]!.type === b.type) items.push(setWords(blocks[i++]!.text ?? "", { width: WIDTH - 14 }));
        i--;
        out.push({ [b.type === "bullet" ? "ul" : "ol"]: items, margin: [0, 2, 0, 4] });
        break;
      }
      case "todo":
        out.push({ columns: [box(!!b.checked), { text: rich(text), ...(b.checked ? { decoration: "lineThrough", color: MUTED } : {}) }], columnGap: 4, margin: [0, 1, 0, 1] });
        break;
      case "quote":
        out.push({
          table: { widths: ["*"], body: [[{ text: rich(text), italics: true }]] },
          layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 2 : 0), vLineColor: () => INK, paddingLeft: () => 10 },
          margin: [0, 4, 0, 4],
        });
        break;
      case "callout":
        out.push({
          table: {
            widths: ["*"],
            body: [[
              pictures.get(b.emoji ?? "💡")
                ? { columns: [{ image: pictures.get(b.emoji ?? "💡"), width: 13, margin: [0, 1, 0, 0] }, { text: rich(text) }], columnGap: 8 }
                : { text: rich(text) },
            ]],
          },
          layout: {
            hLineWidth: () => 0,
            vLineWidth: () => 0,
            fillColor: () => colourOf(b.color) ?? TINT,
            fillOpacity: () => (colourOf(b.color) ? 0.24 : 1),
            paddingLeft: () => 10,
            paddingRight: () => 10,
            paddingTop: () => 8,
            paddingBottom: () => 8,
          },
          margin: [0, 4, 0, 4],
        });
        break;
      case "code":
        out.push({
          table: { widths: ["*"], body: [[{ text, fontSize: 8.5, preserveLeadingSpaces: true }]] },
          layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => TINT, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 8, paddingBottom: () => 8 },
          margin: [0, 4, 0, 4],
        });
        break;
      case "divider":
        out.push({ canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.6, lineColor: RULE }], margin: [0, 8, 0, 8] });
        break;
      case "table": {
        const t = doc.tables.find((x) => x.collection === b.table);
        if (t) out.push(table(t, nameOf));
        break;
      }
      case "grid": {
        const g = parseGrid(b.text ?? "");
        // As on screen: a place or a name is its colour; a group takes the
        // palette's colours in the order groups first appear; as vivid as
        // the table was set, and not coloured at all at nothing.
        const groups = [...new Set([...g.cols, ...g.tints].filter((x) => x && !colourOf(x)))];
        const colour = (x: string) => colourOf(x) ?? (palette.length ? palette[groups.indexOf(x) % palette.length] : RULE);
        const v = 0.5;
        const off = false;
        out.push({
          table: { headerRows: 1, widths: (g.rows[0] ?? []).map(() => "*"), body: g.rows.map((r, n) => r.map((c, k) => {
            const tint = off ? "" : g.tints[n] || g.cols[k];
            const strength = g.tints[n] ? 0.1 + v * 0.32 : n === 0 ? 0.18 + v * 0.52 : 0.06 + v * 0.22;
            return { text: rich(c), bold: n === 0, ...(tint ? { fillColor: colour(tint), fillOpacity: strength } : n % 2 === 0 && n ? { fillColor: RULE, fillOpacity: 0.25 } : {}) };
          })) },
          layout: (() => {
            const white = whiteLines({ palette: "colour", seed: 0, borders: b.colours?.borders }, !off && groups.length + [...g.cols, ...g.tints].filter((x) => x && colourOf(x)).length > 0);
            const width = white ? 1.5 : 0.5;
            const colour = white ? "#ffffff" : RULE;
            return { hLineWidth: () => width, vLineWidth: () => width, hLineColor: () => colour, vLineColor: () => colour, paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 4, paddingBottom: () => 4 };
          })(),
          margin: [0, 4, 0, 6],
        });
        break;
      }
      case "html":
        out.push({ text: `[${b.name ?? "HTML"}]`, italics: true, color: MUTED, margin: [0, 4, 0, 4] });
        break;
      case "figure": {
        // Its picture, fetched before (see `prepared`); round if round.
        const pic = b.image ? pictures.get(`image:${b.image}`) : undefined;
        const w = b.span === "left" || b.span === "right" ? 240 : WIDTH;
        if (pic) out.push({ image: pic, width: w, ...(b.span === "right" ? { alignment: "right" } : b.span === "left" ? {} : { alignment: "center" }), margin: [0, 6, 0, b.text || b.credit ? 3 : 8] });
        if (b.text || b.credit) out.push({ text: [b.text, b.credit].filter(Boolean).join(" · "), fontSize: 8.5, color: MUTED, margin: [0, 0, 0, 8] });
        break;
      }
      case "pullquote":
        out.push(setWords(text, { fontSize: 16, italics: true, width: WIDTH - 80, margin: [40, 10, 40, 10] }));
        break;
      default:
        if (text.trim()) out.push(setWords(text, { margin: [0, 2, 0, 4] }));
    }
    // A block with a background of its own: what it made, in a box of that colour.
    const wash = !["callout", "grid", "table", "html", "divider"].includes(b.type) ? colourOf(b.color) : null;
    if (wash && out.length > before) {
      const made = out.splice(before);
      out.push({
        table: { widths: ["*"], body: [[{ stack: made }]] },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          fillColor: () => wash,
          fillOpacity: () => 0.16,
          paddingLeft: () => 8,
          paddingRight: () => 8,
          paddingTop: () => 5,
          paddingBottom: () => 1,
        },
        margin: [0, 3, 0, 5],
      });
    }
    notesAfter(start, i);
  }
  return out;
}

/** Make the PDF, and hand it to the browser as a download named after the page. */
/** What a set of pages needs before it is drawn: its emoji as pictures, the emoji font if its words have any. */
async function prepared(pdf: Awaited<ReturnType<typeof pdfmake>>, docs: Doc[]) {
  const wanted = new Set<string>();
  for (const doc of docs) {
    if (doc.icon) wanted.add(doc.icon);
    for (const b of doc.blocks) if (b.type === "callout") wanted.add(b.emoji ?? "💡");
  }
  const pictures = new Map<string, string>();
  for (const icon of wanted) {
    const png = await picture(icon).catch(() => null);
    if (png) pictures.set(icon, png);
  }
  const said = docs
    .flatMap((doc) => [doc.name, doc.description, ...doc.blocks.map((b) => b.text ?? ""), ...doc.tables.flatMap((t) => t.rows.map((r) => JSON.stringify(r)))])
    .join("\n");
  emojiFonts = false;
  setter = null;
  // Figures' pictures, as data: round ones cut round.
  for (const doc of docs) {
    for (const b of doc.blocks.filter((x) => x.type === "figure" && x.image && doc.id)) {
      try {
        const url = await sluurp.pages.imageObjectUrl(doc.id!, b.image!);
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.createElement("canvas");
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        [c.width, c.height] = b.shape === "circle" ? [side, side] : [img.naturalWidth, img.naturalHeight];
        const g = c.getContext("2d")!;
        if (b.shape === "circle") {
          g.beginPath();
          g.arc(side / 2, side / 2, side / 2, 0, Math.PI * 2);
          g.clip();
        }
        g.drawImage(img, (c.width - img.naturalWidth) / 2, (c.height - img.naturalHeight) / 2);
        pictures.set(`image:${b.image}`, c.toDataURL("image/png"));
      } catch {
        /* a picture not to be had is left out */
      }
    }
  }
  if (said.match(EMOJI)) {
    try {
      // Emoji in colour: their lines set by hand (pdf-lines.ts), measured with the PDF's own Roboto.
      const lines = await import("./pdf-lines.ts");
      await lines.loadPdfFont();
      setter = lines.setLines;
    } catch {
      setter = null;
    }
    try {
      // pdfmake's own, beside Roboto: since 0.3 a document takes its fonts
      // from pdfmake, not from an argument of `createPdf`.
      pdf.addVirtualFileSystem({ "NotoEmoji.ttf": await loadEmojiFont() });
      pdf.addFonts({ Emoji: { normal: "NotoEmoji.ttf", bold: "NotoEmoji.ttf", italics: "NotoEmoji.ttf", bolditalics: "NotoEmoji.ttf" } });
      emojiFonts = true;
    } catch {
      // Without it the emoji are blank, as before, and the rest is there.
    }
  }
  return { pictures };
}

/** A page's heading: its icon beside its name, big for a page, smaller for a chapter. */
function heading(doc: Doc, pictures: Map<string, string>, size: number, extra: Record<string, unknown> = {}) {
  const icon = doc.icon ? pictures.get(doc.icon) : undefined;
  return icon
    ? { columns: [{ image: icon, width: size + 6, margin: [0, 1, 0, 0] }, { text: rich(doc.name), fontSize: size, bold: true, ...extra }], columnGap: 10, margin: [0, 0, 0, 4] }
    : Object.keys(extra).length ? { text: rich(doc.name), fontSize: size, bold: true, margin: [0, 0, 0, 4], ...extra } : setWords(doc.name, { fontSize: size, bold: true, margin: [0, 0, 0, 4] });
}

/**
 * A book as one PDF: its own page first, then a table of contents with page
 * numbers, then each chapter from a new page. The contents are pdfmake's
 * own, filled in once the chapters are laid out, so the numbers are right.
 */
export async function downloadBook(
  book: Doc,
  chapters: Doc[],
  words: { contents: string; chapter: (n: number) => string },
  nameOf: (id: unknown) => string = (v) => String(v ?? ""),
) {
  const pdf = await pdfmake();
  const { pictures } = await prepared(pdf, [book, ...chapters]);
  // Awaited: a PDF that cannot be made says so, to whoever asked for it.
  await pdf
    .createPdf({
      info: { title: book.name },
      pageSize: "A4",
      pageMargins: [40, 48, 40, 48],
      defaultStyle: { fontSize: 10.5, lineHeight: 1.25, color: INK },
      footer: (page: number, pages: number) =>
        page === 1 ? null : { text: `${book.name} · ${page}/${pages}`, alignment: "center", fontSize: 8, color: MUTED, margin: [0, 16, 0, 0] },
      content: [
        heading(book, pictures, 28),
        ...(book.description ? [setWords(book.description, { color: MUTED, margin: [0, 0, 0, 8] })] : []),
        // The book's own words, without the list of chapters it renders on
        // screen: the printed contents below replace it.
        ...content({ ...book, blocks: book.blocks.filter((b) => b.type !== "contents") }, nameOf, pictures),
        { toc: { title: { text: words.contents, fontSize: 16, bold: true, margin: [0, 0, 0, 10] } }, pageBreak: "before" },
        ...chapters.flatMap((chapter, i) => [
          { text: words.chapter(i + 1), color: MUTED, fontSize: 9, pageBreak: "before", margin: [0, 0, 0, 2] },
          heading(chapter, pictures, 20, { tocItem: true, tocMargin: [0, 0, 0, 4] }),
          ...(chapter.description ? [setWords(chapter.description, { color: MUTED, margin: [0, 0, 0, 8] })] : []),
          ...content(chapter, nameOf, pictures),
        ]),
      ],
    })
    .download(fileName(book.name || "book"));
}

export async function downloadPdf(doc: Doc, nameOf: (id: unknown) => string = (v) => String(v ?? "")) {
  const pdf = await pdfmake();
  const { pictures } = await prepared(pdf, [doc]);
  await pdf
    .createPdf({
      info: { title: doc.name },
      pageSize: "A4",
      pageMargins: [40, 48, 40, 48],
      defaultStyle: { fontSize: 10.5, lineHeight: 1.25, color: INK },
      // Small, in the serif alone: an emoji there would be a box.
      footer: (page: number, pages: number) => ({ text: `${doc.name.replace(EMOJI, "").trim()} · ${page}/${pages}`, alignment: "center", fontSize: 8, color: MUTED, margin: [0, 16, 0, 0] }),
      content: [
        heading(doc, pictures, 24),
        ...(doc.description ? [setWords(doc.description, { color: MUTED, margin: [0, 0, 0, 8] })] : []),
        ...content(doc, nameOf, pictures),
      ],
    })
    .download(fileName(doc.name || "page"));
}

/**
 * An article as a PDF, set as it reads: the page's own layout (flow.ts) on
 * A4, each column a sheet, its lines round its pictures and its drop cap,
 * in the same serif it is measured with — embedded — and its emoji in colour.
 */
export async function downloadArticle(doc: { id: string; name: string; description?: string; byline?: string; blocks: PageBlock[]; cover?: { png: string; h: number } }) {
  const [pdf, flow] = await Promise.all([pdfmake(), import("@sluurp-plugins/blocks/client/flow.ts")]);
  const files: Record<string, string> = {};
  const family: Record<string, string> = {};
  for (const [face, url] of Object.entries(flow.PDF_FONT.faces)) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    files[`${flow.PDF_FONT.name}-${face}.ttf`] = btoa(binary);
    family[face] = `${flow.PDF_FONT.name}-${face}.ttf`;
  }
  pdf.addVirtualFileSystem(files);
  pdf.addFonts({ [flow.PDF_FONT.name]: family });
  const made = await flow.articlePdf(doc.blocks, doc.id, { title: doc.name, deck: doc.description, byline: doc.byline, cover: doc.cover });
  const made2 = pdf
    .createPdf({
      info: { title: doc.name },
      ...made,
      // Small, in the serif alone: an emoji there would be a box.
      footer: (page: number, pages: number) => ({ text: `${doc.name.replace(EMOJI, "").trim()} · ${page}/${pages}`, alignment: "center", fontSize: 8, color: MUTED, margin: [0, 20, 0, 0], font: flow.PDF_FONT.name }),
    })
;
  await made2.download(fileName(doc.name || "article"));
}
