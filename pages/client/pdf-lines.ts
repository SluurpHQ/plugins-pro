/**
 * A line of a PDF set by hand, for colour emoji: pdfmake lays text out itself
 * and cannot put a picture inside a line, and no PDF font carries colour
 * emoji (an OpenType SVG or COLR font is drawn in one colour, from its
 * outlines). So a paragraph with emoji in it is set here instead — its lines
 * broken by Pretext with the PDF's own Roboto, measured in the page — and
 * every run of words and every emoji placed where it goes: the words as
 * words, each emoji as a picture drawn by this device's colour emoji font.
 *
 * Loaded only for a PDF with emoji in its words.
 */
import { layoutNextRichInlineLineRange, materializeRichInlineLineRange, prepareRichInline } from "@chenglou/pretext/rich-inline";
import { pdfKit } from "./pdf-kit.ts";
import { parse, type Piece } from "@sluurp-plugins/blocks/client/inline.ts";

const FAMILY = "Sluurp PDF Roboto";
/** pdfmake's Roboto: its bold is the Medium. */
const FACES = [
  ["Roboto-Regular.ttf", "400", "normal"],
  ["Roboto-Medium.ttf", "700", "normal"],
  ["Roboto-Italic.ttf", "400", "italic"],
  ["Roboto-MediumItalic.ttf", "700", "italic"],
] as const;

let loaded: Promise<void> | null = null;
/** The PDF's Roboto, from pdfmake's own files, into the page to measure with. */
export function loadPdfFont(): Promise<void> {
  loaded ??= Promise.all(
    FACES.map(async ([file, weight, style]) => {
      const b64 = (await pdfKit()).fontFiles[file];
      if (!b64) return;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const face = new FontFace(FAMILY, bytes, { weight, style });
      await face.load();
      document.fonts.add(face);
    }),
  ).then(() => {});
  return loaded;
}

export const EMOJI = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*/gu;

type Look = { bold: boolean; italic: boolean; href?: string; strike?: boolean; mark?: boolean; link?: boolean; code?: boolean };
type Item = Look & { text: string };

function itemsOf(text: string, bold: boolean, italic: boolean): Item[] {
  const out: Item[] = [];
  const walk = (pieces: Piece[], b: boolean, it: boolean, extra: Partial<Item> = {}) => {
    for (const p of pieces) {
      if (p.kind === "text") out.push({ text: p.text, bold: b, italic: it, ...extra });
      else if (p.kind === "strong") walk(p.inner, true, it, extra);
      else if (p.kind === "em") walk(p.inner, b, true, extra);
      else if (p.kind === "strike") walk(p.inner, b, it, { ...extra, strike: true });
      else if (p.kind === "mark") walk(p.inner, b, it, { ...extra, mark: true });
      else if (p.kind === "code") out.push({ text: p.text, bold: false, italic: false, code: true, ...extra });
      else if (p.kind === "url") walk(p.label, b, it, { ...extra, href: p.href, link: true });
      else if (p.kind === "wiki") out.push({ text: p.person ? `@${p.name}` : p.name, bold: b, italic: it, link: true });
      else if (p.kind === "note") out.push({ text: "*", bold: b, italic: it });
    }
  };
  walk(parse(text), bold, italic);
  return out;
}
const fontOf = (i: Look, size: number) => `${i.italic ? "italic " : ""}${i.bold ? 700 : 400} ${size}px "${FAMILY}"`;

let ctx: CanvasRenderingContext2D | null = null;
const measure = (font: string, text: string) => {
  ctx ??= document.createElement("canvas").getContext("2d")!;
  ctx.font = font;
  return ctx.measureText(text).width;
};

const pngs = new Map<string, string>();
/** An emoji in colour, drawn once by this device's emoji font. */
export function emojiPng(e: string) {
  let png = pngs.get(e);
  if (!png) {
    const px = 96;
    const c = document.createElement("canvas");
    c.width = c.height = px;
    const g = c.getContext("2d")!;
    g.font = `${px * 0.82}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(e, px / 2, px / 2 + px * 0.04);
    png = c.toDataURL("image/png");
    pngs.set(e, png);
  }
  return png;
}

/**
 * Words set line by line `width` wide, as pdfmake's content: a block as tall
 * as its lines, its runs and emoji placed inside it. Kept on one sheet.
 */
export function setLines(text: string, opts: { width: number; fontSize: number; lineHeight?: number; bold?: boolean; italics?: boolean; color?: string; margin?: number[]; link?: string }) {
  const size = opts.fontSize;
  const lh = Math.round(size * (opts.lineHeight ?? 1.25) * 100) / 100;
  const items = itemsOf(text, !!opts.bold, !!opts.italics);
  const prepared = prepareRichInline(items.map((i) => ({ text: i.text, font: fontOf(i, size) })));
  const placed: any[] = [];
  let cursor: any = undefined;
  let y = 0;
  for (let range = layoutNextRichInlineLineRange(prepared, opts.width, cursor); range; range = layoutNextRichInlineLineRange(prepared, opts.width, cursor)) {
    const line = materializeRichInlineLineRange(prepared, range);
    let x = 0;
    for (const f of line.fragments) {
      x += f.gapBefore;
      const item = items[f.itemIndex]!;
      const font = fontOf(item, size);
      // The run cut at its emoji: the words as words, the emoji as pictures.
      let at = x, last = 0;
      const put = (s: string) => {
        if (!s) return;
        placed.push({
          text: s, fontSize: size, bold: item.bold, italics: item.italic,
          color: item.link ? "#1d4ed8" : opts.color,
          relativePosition: { x: at, y: y + (lh - size) / 2 - size * 0.12 },
          ...(item.href ? { link: item.href } : {}),
          ...(item.link ? { decoration: "underline" } : item.strike ? { decoration: "lineThrough" } : {}),
          ...(item.mark ? { background: "#fde68a" } : {}),
          ...(item.code ? { background: "#f5f5f4" } : {}),
        });
        at += measure(font, s);
      };
      for (const m of f.text.matchAll(EMOJI)) {
        put(f.text.slice(last, m.index));
        const w = measure(font, m[0]);
        const px = size * 1.05;
        placed.push({ image: emojiPng(m[0]), width: px, height: px, relativePosition: { x: at + (w - px) / 2, y: y + (lh - px) / 2 } });
        at += w;
        last = m.index! + m[0].length;
      }
      put(f.text.slice(last));
      x += f.occupiedWidth;
    }
    cursor = range.end;
    y += lh;
  }
  // What gives the block its height: an invisible rule as tall as its lines.
  placed.push({ canvas: [{ type: "rect", x: 0, y: 0, w: 0.01, h: Math.max(lh, y), lineWidth: 0, lineColor: "white" }] });
  return { stack: placed, unbreakable: true, ...(opts.margin ? { margin: opts.margin } : {}) };
}
