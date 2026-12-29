/**
 * A board: a dotted canvas where a class puts its thinking — stickies, text,
 * shapes, sections — as FigJam has it. One block of a page, so it lives in a
 * lesson, keeps its history and is found by search.
 *
 * Everything is placed in board units, a pixel at 100%; the view is a pan and
 * a zoom over them. Moving and resizing change the elements directly while the
 * pointer is down and are kept once, when it lets go, so a drag is one change
 * and one undo, not a hundred.
 *
 * - The toolbar at the bottom: select, hand, sticky, text, shape, section,
 *   connector. A connector joins two things with an arrow, and its label
 *   says how they are related: a concept map.
 * - Wheel pans; Ctrl or a pinch zooms, about the pointer. Space, the middle
 *   button or the hand tool drags the view.
 * - Live: everybody on the page sees each change as it is made, and each
 *   other's pointer with a name tag. A change is sent as what it put and
 *   removed — to the room at once, and to the server, which merges it into
 *   the board — never as the whole board, so people on it together do not
 *   undo each other; and undo takes back one's own change only.
 * - A click selects, Shift adds; a drag on empty board selects what it
 *   covers. A double click writes. Delete removes, Ctrl+D duplicates,
 *   Ctrl+Z undoes, Ctrl+Shift+Z redoes, Escape lets go.
 */
import type { BoardItem, BoardLink, PageBlock } from "@sluurp/client";
import { collect, computed, effect, onCleanup, signal, untrack as quietly } from "@sluurp/twist/signals";
import { liveCursors } from "@sluurp/client/cursors";
import { complain, me, sluurp, t } from "@sluurp-plugins/blocks/client/host.tsx";

export type Tool = "select" | "hand" | "sticky" | "text" | "shape" | "section" | "connector" | "stamp" | "pen" | "eraser" | "laser" | "mind";

/** Inks: the page's own ink first, which is dark on light and light on dark. */
export const INKS: Record<string, string> = { ink: "var(--foreground)", red: "#e03131", blue: "#1971c2", green: "#2f9e44", orange: "#f08c00", purple: "#9c36b5" };
export const WIDTHS = [2, 4, 8];

/** Strokes and fills, as Excalidraw offers them: the page's ink first. */
export const STROKES: Record<string, string> = { ink: "var(--foreground)", red: "#e03131", green: "#2f9e44", blue: "#1971c2", orange: "#f08c00" };
/** A shape's background: none, plain, black, then the papers' colours (`STICKY`, below). */
export const FILLS: Record<string, string> = { none: "transparent", card: "var(--card)", ink: "#1e1e1e" };
const colourOf = (table: Record<string, string>, v: string | undefined, fallback: string) => table[v ?? fallback] ?? v ?? table[fallback];
const DASH: Record<string, number[] | undefined> = { solid: undefined, dashed: [10, 8], dotted: [2, 7] };
/** A number from an id: the same sketch of a shape on every screen, every time. */
const seedOf = (id: string) => [...id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7) % 2147483646 + 1;

/** rough.js, loaded the first time a board is drawn: the hand-drawn look (Excalidraw's). */
const roughGen = signal<any>(null);
let roughAsked = false;
const wantRough = () => {
  if (roughAsked) return;
  roughAsked = true;
  import("roughjs").then((m: any) => roughGen.set((m.default ?? m).generator())).catch(() => {});
};

/** Where a speech bubble's tail points, relative to its box: below its left third unless moved. */
const tailOf = (i: BoardItem): [number, number] => i.tail ?? [Math.round(i.w * 0.3), i.h + 28];

/** A shape's outline as one path, inside its box less `pad`: what both the plain and the sketched look draw. */
const outline = (i: BoardItem, pad: number): string => {
  const w = Math.max(1, i.w - 2 * pad), h = Math.max(1, i.h - 2 * pad);
  const cx = i.w / 2, cy = i.h / 2;
  const shape = i.shape ?? "rect";
  if (shape === "ellipse" || shape === "circle") {
    const rx = shape === "circle" ? Math.min(w, h) / 2 : w / 2, ry = shape === "circle" ? rx : h / 2;
    return `M${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} Z`;
  }
  if (shape === "diamond") return `M${cx},${pad} L${i.w - pad},${cy} L${cx},${i.h - pad} L${pad},${cy} Z`;
  if (shape === "star") {
    const pts: string[] = [];
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.42 : 1;
      pts.push(`${(cx + Math.cos(a) * (w / 2) * r).toFixed(1)},${(cy + Math.sin(a) * (h / 2) * r).toFixed(1)}`);
    }
    return `M${pts.join(" L")} Z`;
  }
  const c = i.round === false ? 0 : Math.min(12, w / 4, h / 4);
  const x0 = pad, y0 = pad, x1 = pad + w, y1 = pad + h;
  // A bubble's tail leaves the edge nearest where it points, as wide as it can be there.
  let top = "", bottom = "";
  if (shape === "callout") {
    const [tx, ty] = tailOf(i);
    const bx = Math.min(x1 - c - 14, Math.max(x0 + c + 14, tx)), half = Math.min(14, (w - 2 * c) / 4);
    if (ty < cy) top = ` L${bx - half},${y0} L${tx},${ty} L${bx + half},${y0}`;
    else bottom = ` L${bx + half},${y1} L${tx},${ty} L${bx - half},${y1}`;
  }
  const corner = (x: number, y: number, ex: number, ey: number) => (c ? ` Q${x},${y} ${ex},${ey}` : ` L${x},${y}`);
  return `M${x0 + c},${y0}${top} L${x1 - c},${y0}${corner(x1, y0, x1, y0 + c)} L${x1},${y1 - c}${corner(x1, y1, x1 - c, y1)}${bottom} L${x0 + c},${y1}${corner(x0, y1, x0, y1 - c)} L${x0},${y0 + c}${corner(x0, y0, x0 + c, y0)} Z`;
};

/** A shape as SVG: sketched by rough.js as sloppy as asked, or plain until it has loaded. */
const artOf = (i: BoardItem, gen: any): string => {
  const sw = i.strokeWidth ?? 2;
  const stroke = colourOf(STROKES, i.stroke, "ink");
  const fill = colourOf(FILLS, i.fill, "card");
  const pad = sw / 2 + 1;
  const dash = DASH[i.strokeStyle ?? "solid"];
  const solid = (i.fillStyle ?? "solid") === "solid";
  const d = outline(i, pad);
  if (!gen) return `<path d="${d}" style="stroke:${stroke};stroke-width:${sw};fill:${solid ? fill : "none"}${dash ? `;stroke-dasharray:${dash.join(" ")}` : ""}"/>`;
  const rough = i.rough ?? 0;
  const o: Record<string, unknown> = {
    seed: seedOf(i.id), roughness: rough, bowing: rough ? 1 : 0, stroke, strokeWidth: sw,
    disableMultiStroke: rough === 0, preserveVertices: rough === 0,
    ...(fill !== "transparent" ? { fill, fillStyle: i.fillStyle ?? "solid", fillWeight: sw / 2, hachureGap: sw * 4 } : {}),
    ...(dash ? { strokeLineDash: dash } : {}),
  };
  const drawable = gen.path(d, o);
  return (gen.toPaths(drawable) as { d: string; stroke: string; strokeWidth: number; fill: string }[])
    .map((q) => `<path d="${q.d}" style="stroke:${q.stroke};stroke-width:${q.strokeWidth};fill:${q.fill}${dash && q.fill === "none" && q.stroke === stroke ? `;stroke-dasharray:${dash.join(" ")}` : ""}"/>`)
    .join("");
};

/** A stroke through its points, smoothed: a curve to each midpoint, the points as its handles. */
const strokePath = (pts: [number, number][]) => {
  const [first, ...rest] = pts;
  if (!first) return "";
  const [fx, fy] = first;
  if (pts.length < 3) return `M${fx},${fy} ` + rest.map(([x, y]) => `L${x},${y}`).join(" ") + (pts.length === 1 ? ` L${fx + 0.1},${fy}` : "");
  let d = `M${fx},${fy}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i]!, [nx, ny] = pts[i + 1]!;
    d += ` Q${x},${y} ${(x + nx) / 2},${(y + ny) / 2}`;
  }
  const [lx, ly] = pts[pts.length - 1]!;
  return d + ` L${lx},${ly}`;
};

/** The shapes' pictures in the panel. */
export const SHAPE_ICONS: Record<string, string> = {
  rect: '<rect x="3" y="6" width="18" height="12" rx="2"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="6"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  diamond: '<path d="M12 3 21 12 12 21 3 12z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>',
  callout: '<path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9l-4 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
};

/** What a vote can be: a click with one on a note is a vote, a second takes it back. */
export const STAMPS = ["👍", "⭐", "❤️", "✅", "❓", "🎉"];
export const MINUTES = [1, 3, 5, 10];

/** Sticky colours: paper, the same in light and dark, with dark ink. */
export const STICKY: Record<string, string> = {
  yellow: "#ffe27a",
  orange: "#ffc38a",
  pink: "#ffb3d9",
  purple: "#d9c2ff",
  blue: "#a8d4ff",
  green: "#b0ecbd",
  gray: "#e3e3e3",
};
export const COLOURS = Object.keys(STICKY);
Object.assign(FILLS, STICKY);

/** What a tool puts on the board, at the size it starts at. */
type Placed = "sticky" | "text" | "shape" | "section";
const SIZES: Record<Placed, [number, number]> = {
  sticky: [180, 180],
  text: [240, 44],
  shape: [160, 110],
  section: [520, 360],
};

export const ICON: Record<Tool, string> = {
  select: '<path d="M4.04 2.3a.5.5 0 0 0-.68.64l6.27 17.18a.5.5 0 0 0 .93.01l2.51-6.39a2 2 0 0 1 1.13-1.13l6.39-2.51a.5.5 0 0 0-.01-.93z"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v1"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  sticky: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/>',
  text: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  shape: '<circle cx="8" cy="8" r="5"/><rect x="11" y="11" width="10" height="10" rx="1"/>',
  section: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/>',
  connector: '<circle cx="5" cy="19" r="2"/><path d="M6.5 17.5 17 7"/><path d="M11 7h6v6"/>',
  pen: '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  laser: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  mind: '<circle cx="12" cy="12" r="3"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><circle cx="5" cy="19" r="2"/><path d="m14.1 9.9 3.5-3.5"/><path d="M9.9 9.9 6.4 6.4"/><path d="m14.1 14.1 3.5 3.5"/><path d="m9.9 14.1-3.5 3.5"/>',
  stamp: '<path d="M5 22h14"/><path d="M19.27 13.73A2.5 2.5 0 0 0 17.5 13h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1.5c0-.66-.26-1.3-.73-1.77Z"/><path d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-3-3c-1.69 0-3 1-3 3 0 2 1 2 1 3.5V13"/>',
};
export const IMAGE_ICON = '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>';
export const TIMER_ICON = '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>';
/** An element with its class and attributes: the canvas is drawn by hand, not by React. */
const h = (tag: string, cls = "", attrs: Record<string, string> = {}) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

const uid = () => Math.random().toString(36).slice(2, 10);
const nameOf = () => {
  const who = me();
  return (who?.first_name as string) || (who?.name as string) || (who?.email ?? "").split("@")[0] || "";
};


/** The board's own look, added once, the first time a board is drawn. */
const CSS = `
.board { position: relative; overflow: hidden; border-radius: 12px; border: 1px solid var(--border); background: var(--background); touch-action: none; user-select: none; }
.board-viewport { position: absolute; inset: 0; isolation: isolate; outline: none; cursor: default;
  background-image: radial-gradient(circle, color-mix(in oklab, var(--foreground) 14%, transparent) 0.8px, transparent 1.2px); }
/* Reading mode: a picture of the board, as its author left it: no dots, border or zoom; nothing moved, dragged or zoomed. */
:root[data-reading] .board { border-color: transparent; background: color-mix(in oklab, var(--foreground) 6%, transparent); }
:root[data-reading] .board-viewport { background-image: none; pointer-events: none; }
.board-viewport[data-tool="hand"], .board-viewport.can-pan { cursor: grab; }
.board-viewport.is-panning { cursor: grabbing; }
.board-viewport:is([data-tool="sticky"], [data-tool="text"], [data-tool="shape"], [data-tool="section"]) { cursor: crosshair; }
.board-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.board-item { position: absolute; box-sizing: border-box; }
.board-item.is-selected { outline: 2px solid var(--brand, var(--ring)); outline-offset: 2px; }
.board-words { width: 100%; height: 100%; overflow: hidden; outline: none; white-space: pre-wrap; overflow-wrap: anywhere; cursor: inherit; }
.board-words[contenteditable="plaintext-only"] { cursor: text; user-select: text; }
.board-sticky { background: var(--paper); color: #1d1d1b; padding: 14px 14px 22px; font-size: 15px; line-height: 1.35;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 6px 14px -6px rgb(0 0 0 / 0.25); border-radius: 2px; }
.board-author { position: absolute; left: 14px; bottom: 6px; font-size: 10px; color: rgb(0 0 0 / 0.45); pointer-events: none; }
.board-text { font-size: 22px; line-height: 1.3; color: var(--foreground); padding: 4px 2px; }
.board-shape { display: flex; align-items: center; justify-content: center; text-align: center; padding: 10px;
  border: 2px solid color-mix(in oklab, var(--foreground) 70%, transparent); background: var(--card); color: var(--card-foreground); font-size: 15px; border-radius: 10px; }
.board-shape.shape-ellipse { border-radius: 50%; }
.board-shape.shape-diamond { border: 0; background: transparent; }
.board-shape.shape-diamond::before { content: ""; position: absolute; inset: 0; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
  background: color-mix(in oklab, var(--foreground) 70%, transparent); z-index: -1; }
.board-shape.shape-diamond::after { content: ""; position: absolute; inset: 3px; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%); background: var(--card); z-index: -1; }
.board-section { border: 2px solid color-mix(in oklab, var(--paper) 90%, var(--foreground) 10%);
  background: color-mix(in oklab, var(--paper) 22%, transparent); border-radius: 14px; }
.board-section-label { position: absolute; left: 0; top: -44px; max-width: 100%; padding: 6px 14px; border-radius: 10px;
  background: var(--paper); color: #1d1d1b; font-size: 17px; font-weight: 500; white-space: nowrap; }
.board-section-label { display: flex; align-items: center; }
.board-section-label .board-words { width: auto; height: auto; white-space: nowrap; }
.board-resize { position: absolute; right: -4px; bottom: -4px; width: 8px; height: 8px; border-radius: 2px; display: none;
  background: var(--brand, var(--ring)); border: 1.5px solid var(--background); cursor: nwse-resize; }
.board-item.is-selected .board-resize { display: block; }
.board-resize, .board-link-handle, .board-tail { transform: scale(calc(1 / var(--z, 1))); }
.board-tail { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; display: none;
  background: var(--background); border: 2px solid var(--brand, var(--ring)); cursor: move; }
.board-item.is-selected .board-tail { display: block; }
.board-lines { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; z-index: 0; pointer-events: none; }
.board-lines path.line { fill: none; stroke: color-mix(in oklab, var(--foreground) 75%, transparent); stroke-width: 2; }
.board-lines path.hit { fill: none; stroke: transparent; stroke-width: 14; pointer-events: stroke; cursor: pointer; }
.board-lines g.is-selected path.line { stroke: var(--brand, var(--ring)); stroke-width: 3; filter: drop-shadow(0 0 3px color-mix(in oklab, var(--brand, var(--ring)) 60%, transparent)); }
.board-lines .head { fill: color-mix(in oklab, var(--foreground) 75%, transparent); }
.board-lines g.is-selected .head { fill: var(--brand, var(--ring)); }
.board-lines path.draft { fill: none; stroke: var(--brand, var(--ring)); stroke-width: 2; stroke-dasharray: 6 5; }
.board-labels { position: absolute; left: 0; top: 0; z-index: 0; }
.board-label { position: absolute; transform: translate(-50%, -50%); width: max-content; max-width: 220px; padding: 2px 8px; border-radius: 6px; font-size: 13px; line-height: 1.35;
  background: var(--background); color: var(--foreground); border: 1px solid var(--border); white-space: pre-wrap; text-align: center; outline: none; cursor: pointer; }
.board-label:empty { display: none; }
.board-label[contenteditable="plaintext-only"] { display: block; min-width: 60px; cursor: text; user-select: text; border-color: var(--brand, var(--ring)); }
.board-label.is-selected { border-color: var(--brand, var(--ring)); }
.board-link-handle { position: absolute; right: -4px; top: 50%; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%; display: none;
  background: var(--background); border: 2px solid var(--brand, var(--ring)); cursor: crosshair; }
.board-item.is-selected .board-link-handle { display: block; }
.board-section .board-link-handle { display: none !important; }
.board-viewport[data-tool="connector"] .board-item { cursor: crosshair; }
.board-stamp { display: flex; align-items: center; justify-content: center; line-height: 1;
  filter: drop-shadow(0 1px 1px rgb(0 0 0 / 0.25)); }
.board-stamp .board-words { display: none; }
.board-stamp.is-selected { outline-offset: 0; border-radius: 50%; }
.board-votes { margin-left: 8px; padding: 0 7px; border-radius: 999px; font-size: 13px; background: rgb(255 255 255 / 0.7); color: #1d1d1b; }
.board-stamps { position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; padding: 4px 6px;
  border-radius: 12px; background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
.board-stamps button { height: 32px; min-width: 32px; padding: 0 6px; border-radius: 8px; font-size: 18px; color: var(--foreground); }
.board-stamps button.is-on { background: color-mix(in oklab, var(--foreground) 12%, transparent); }
.board-stamps .board-clear { font-size: 13px; }
.board-timer { position: absolute; left: 12px; top: 12px; display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; border-radius: 12px;
  background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); z-index: 2; }
.board-timer-time { font: 600 26px/1 ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; color: var(--foreground); min-width: 4.2ch; }
.board-timer.is-done .board-timer-time { color: var(--destructive); }
.board-timer.is-paused .board-timer-time { opacity: 0.55; }
.board-timer button { height: 30px; min-width: 30px; padding: 0 8px; border-radius: 8px; font-size: 13px; color: var(--foreground); }
.board-timer button:hover, .board-stamps button:hover { background: var(--accent); }
.board-timer svg { width: 16px; height: 16px; }
.board-timer-menu { position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%); display: flex; gap: 4px; padding: 6px;
  border-radius: 12px; background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
.board-timer-menu button { height: 32px; padding: 0 10px; border-radius: 8px; font-size: 13px; color: var(--foreground); }
.board-timer-menu button:hover { background: var(--accent); }
.board-ink { pointer-events: none; }
.board-ink svg { position: absolute; inset: 0; overflow: visible; }
.board-ink path { fill: none; stroke-linecap: round; stroke-linejoin: round; pointer-events: visibleStroke; }
.board-ink.is-selected { outline-style: dashed; pointer-events: auto; cursor: move; }
.board-ink.is-erasing { opacity: 0.25; }
.board-image img { width: 100%; height: 100%; object-fit: contain; display: block; border-radius: 4px; pointer-events: none; }
.board-image { background: color-mix(in oklab, var(--muted) 60%, transparent); border-radius: 4px; }
.board-draft { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; z-index: 99999; }
.board-draft path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.board-laser { position: absolute; inset: 0; pointer-events: none; z-index: 5; }
.board-laser svg { width: 100%; height: 100%; overflow: visible; }
.board-laser path { fill: none; stroke: #ff2d2d; stroke-linecap: round; }
.board-laser circle { fill: #ff4d4d; }
.board-laser svg { filter: drop-shadow(0 0 3px #ff2d2d); }
.board-viewport:is([data-tool="pen"], [data-tool="laser"]) { cursor: crosshair; }
.board-viewport[data-tool="eraser"] { cursor: cell; }
.board-pens { position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; padding: 6px 8px;
  border-radius: 12px; background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
.board-pens .board-width { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 8px; }
.board-pens .board-width span { display: block; width: 16px; border-radius: 99px; background: currentColor; }
.board-pens .board-width.is-on { background: var(--primary); color: var(--primary-foreground); }
.board-mind { background: var(--paper); color: #1d1d1b; border: 0; border-radius: 12px; font-weight: 500; box-shadow: 0 1px 2px rgb(0 0 0 / 0.1); }
.board-mind.is-root { font-size: 19px; font-weight: 600; border-radius: 16px; }
.board-lines path.branch { fill: none; stroke-width: 3; stroke-linecap: round; }
.board-ideas { font-size: 13px; padding: 0 10px; height: 28px; border-radius: 8px; color: var(--foreground); display: inline-flex; align-items: center; gap: 4px; }
.board-ideas:hover { background: var(--accent); }
.board-ideas svg { width: 14px; height: 14px; }
.board-ideas[disabled] { opacity: 0.5; }
.board-shape:not(.board-mind) { border: 0; background: transparent; }
.board-shape.shape-diamond::before, .board-shape.shape-diamond::after { content: none; }
.board-art { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; z-index: -1; pointer-events: none; }
.board-bar { position: absolute; z-index: 5; display: flex; align-items: center; padding: 4px; border-radius: 12px; overflow: hidden;
  background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
/* The items scroll inside the bar; the arrows sit beside them, never on them. */
.board-bar-scroll { display: flex; align-items: center; gap: 2px; min-width: 0; min-height: 0; overflow: auto; scrollbar-width: none; }
.board-bar-scroll::-webkit-scrollbar { display: none; }
.board-bar-top { top: 12px; left: 50%; transform: translateX(-50%); max-width: calc(100% - 24px); }
.board-bar-left, .board-bar-right { top: 50%; transform: translateY(-50%); flex-direction: column; max-height: calc(100% - 128px); }
.board-bar-left .board-bar-scroll, .board-bar-right .board-bar-scroll { flex-direction: column; }
/* Where a bar has more past an end: a faded arrow there; room for both while it overflows. */
.board-bar::before, .board-bar::after { content: ""; flex: none; pointer-events: none; display: none; opacity: 0; transition: opacity 120ms;
  background: no-repeat center / 12px; }
.board-bar-top::before, .board-bar-top::after { align-self: stretch; width: 16px; }
.board-bar-left::before, .board-bar-right::before, .board-bar-left::after, .board-bar-right::after { align-self: stretch; height: 16px; }
.board-bar-top::before { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m15 18-6-6 6-6'/%3E%3C/svg%3E"); }
.board-bar-top::after { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 18 6-6-6-6'/%3E%3C/svg%3E"); }
:is(.board-bar-left, .board-bar-right)::before { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m18 15-6-6-6 6'/%3E%3C/svg%3E"); }
:is(.board-bar-left, .board-bar-right)::after { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E"); }
.board-bar[data-more]:not([data-more=""])::before, .board-bar[data-more]:not([data-more=""])::after { display: block; }
.board-bar[data-more~="start"]::before, .board-bar[data-more~="end"]::after { opacity: 0.8; }
.board-bar-left { left: 12px; }
.board-bar-right { right: 12px; }
.board-bar .grp { display: flex; gap: 2px; }
.board-bar-left .grp, .board-bar-right .grp { flex-direction: column; }
.board-bar-left .board-sep, .board-bar-right .board-sep { width: 22px; height: 1px; margin: 4px 0; flex: none; }
.board-bar .opt { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 8px; color: var(--foreground); flex: none; }
.board-bar .opt:hover { background: var(--accent); }
.board-bar .opt.is-on { background: var(--primary); color: var(--primary-foreground); }
.board-bar .opt.is-on:has(.dot) { background: color-mix(in oklab, var(--foreground) 12%, transparent); }
.board-bar .opt svg { width: 18px; height: 18px; }
.board-bar .opt.value .num { display: none; }
.board-bar .opt.value:hover .num, .board-bar .opt.value.is-dragging .num, .board-bar .opt.value:focus-visible .num { display: block; position: relative; color: var(--foreground); font-size: 12px; }
.board-bar .opt.value:hover, .board-bar .opt.value.is-dragging, .board-bar .opt.value:focus-visible {
  background: linear-gradient(to top, var(--primary) var(--fill), color-mix(in oklab, var(--primary) 25%, transparent) var(--fill)); }
.board-bar .opt.value:hover svg, .board-bar .opt.value.is-dragging svg, .board-bar .opt.value:focus-visible svg { display: none; }
.board-bar .opt.value { width: 32px; font-size: 10px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--foreground); font-weight: 500; cursor: ns-resize; touch-action: none; user-select: none; }
.board-bar .dot { width: 20px; height: 20px; border-radius: 6px; border: 1px solid rgb(0 0 0 / 0.15); }
/* A line's colour: the ring it draws, 2px inside, no fill. */
.board-bar .dot.hollow { border: 0; background: transparent; }
.board-bar .none { background: repeating-conic-gradient(#ccc 0 25%, transparent 0 50%) 0 0 / 8px 8px; }
.board-marquee { position: absolute; border: 1px solid var(--brand, var(--ring)); background: color-mix(in oklab, var(--brand, var(--ring)) 10%, transparent); pointer-events: none; }
.board-toolbar { transition: opacity 150ms ease-out; }
@media (hover: hover) { .board:not(:hover):not(:has(:focus-visible)) .board-toolbar { opacity: 0; pointer-events: none; } }
.board-toolbar { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; padding: 4px;
  border-radius: 12px; background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
.board-tool { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 8px; color: var(--foreground); }
.board-tool svg { width: 18px; height: 18px; }
.board-tool:hover { background: var(--accent); }
.board-tool.is-on { background: var(--primary); color: var(--primary-foreground); }
.board-sep { width: 1px; height: 22px; margin: 0 4px; background: var(--border); }
.board-colours { position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%); display: flex; gap: 6px; padding: 6px 8px;
  border-radius: 12px; background: var(--popover); border: 1px solid var(--border); box-shadow: 0 4px 16px -6px rgb(0 0 0 / 0.2); }
.board-swatch { width: 22px; height: 22px; border-radius: 50%; border: 1px solid rgb(0 0 0 / 0.12); }
.board-swatch.is-on { outline: 2px solid var(--foreground); outline-offset: 2px; }
.board-swatch.shape-rect { border-radius: 4px; background: var(--card); border: 2px solid var(--foreground); }
.board-swatch.shape-ellipse { background: var(--card); border: 2px solid var(--foreground); }
.board-swatch.shape-diamond { transform: rotate(45deg) scale(0.8); border-radius: 2px; background: var(--card); border: 2px solid var(--foreground); }
`;
// One stylesheet, its text the module's current CSS (an edited board brings its new rules).
export const style = () => {
  let el = document.querySelector<HTMLStyleElement>('style[data-sluurp="board"]');
  if (!el) {
    el = document.createElement("style");
    el.dataset.sluurp = "board";
    document.head.append(el);
  }
  if (el.textContent !== CSS) el.textContent = CSS;
};
// Loaded again by a hot update, a board already on the page gets the new rules now, not at its next mount.
if (typeof document !== "undefined" && document.querySelector('style[data-sluurp="board"]')) style();

/**
 * What a change did, as Figma's multiplayer has it: things and links made
 * whole (`put`, `links`), fields changed (`set`: an id and only those
 * fields), ids removed. Two people changing different fields of one note
 * both keep theirs.
 */
type Fields = { id: string } & Record<string, unknown>;
type Ops = { put: BoardItem[]; links: BoardLink[]; set: Fields[]; remove: string[] };
type State = { items: BoardItem[]; links: BoardLink[] };
const none = (o: Ops) => !o.put.length && !o.links.length && !o.set.length && !o.remove.length;
const empty = (): Ops => ({ put: [], links: [], set: [], remove: [] });
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The change from one state to another: what is new whole, what changed by field. */
const diff = (a: State, b: State): Ops => {
  const was = new Map<string, Record<string, unknown>>([...a.items, ...a.links].map((x) => [x.id, x as any]));
  const is = new Set([...b.items, ...b.links].map((x) => x.id));
  const ops = empty();
  const fields = (x: Record<string, unknown>, old: Record<string, unknown>) => {
    const out: Fields = { id: x.id as string };
    for (const k of new Set([...Object.keys(x), ...Object.keys(old)])) if (k !== "id" && !same(x[k], old[k])) out[k] = x[k] ?? null;
    if (Object.keys(out).length > 1) ops.set.push(out);
  };
  for (const i of b.items) {
    const old = was.get(i.id);
    if (!old) ops.put.push(i);
    else if (old !== (i as any)) fields(i as any, old);
  }
  for (const l of b.links) {
    const old = was.get(l.id);
    if (!old) ops.links.push(l);
    else if (old !== (l as any)) fields(l as any, old);
  }
  ops.remove = [...was.keys()].filter((id) => !is.has(id));
  return ops;
};

/** A state with a change made to it. `skip` names fields not to take (ours, unconfirmed). */
const apply = (st: State, ops: Ops, skip?: (id: string, field: string) => boolean): State => {
  const gone = new Set(ops.remove);
  const put = new Map(ops.put.map((i) => [i.id, i]));
  const putL = new Map(ops.links.map((l) => [l.id, l]));
  const sets = new Map<string, Fields[]>();
  for (const f of ops.set) sets.set(f.id, [...(sets.get(f.id) ?? []), f]);
  const merge = <T extends { id: string }>(x: T): T => {
    const list = sets.get(x.id);
    if (!list) return x;
    let out: any = x;
    for (const f of list) {
      for (const [k, v] of Object.entries(f)) {
        if (k === "id" || skip?.(x.id, k)) continue;
        if (out === x) out = { ...x };
        if (v === null) delete out[k];
        else out[k] = v;
      }
    }
    return out;
  };
  const items: BoardItem[] = [];
  for (const i of st.items) if (!gone.has(i.id)) items.push(merge(put.get(i.id) ?? i));
  for (const i of ops.put) if (!st.items.some((x) => x.id === i.id)) items.push(i);
  const here = new Set(items.map((i) => i.id));
  const links: BoardLink[] = [];
  for (const l of st.links) if (!gone.has(l.id)) links.push(merge(putL.get(l.id) ?? l));
  for (const l of ops.links) if (!st.links.some((x) => x.id === l.id)) links.push(l);
  return { items, links: links.filter((l) => here.has(l.from) && here.has(l.to)) };
};

/**
 * What would take a change back, from the board as it is now: made things
 * removed, removed things put back whole (with their links), fields put back
 * to what they are now. Asked at the moment of undoing — not remembered from
 * when the change was made — so a redo after an undo puts back only what the
 * undo took, never over what somebody else did meanwhile (Figma's rule).
 */
const inverse = (ops: Ops, st: State): Ops => {
  const out = empty();
  const byId = new Map<string, any>([...st.items, ...st.links].map((x) => [x.id, x]));
  for (const i of ops.put) if (!byId.has(i.id)) out.remove.push(i.id); else out.set.push({ ...byId.get(i.id) });
  for (const l of ops.links) if (!byId.has(l.id)) out.remove.push(l.id); else out.set.push({ ...byId.get(l.id) });
  for (const f of ops.set) {
    const x = byId.get(f.id);
    if (!x) continue;
    const back: Fields = { id: f.id };
    for (const k of Object.keys(f)) if (k !== "id") back[k] = x[k] ?? null;
    out.set.push(back);
  }
  const removed = new Set(ops.remove);
  for (const id of ops.remove) {
    const x = byId.get(id);
    if (!x) continue;
    if (st.items.includes(x)) out.put.push(x);
    else out.links.push(x);
  }
  // Links that went with a thing removed come back with it.
  for (const l of st.links) if ((removed.has(l.from) || removed.has(l.to)) && !removed.has(l.id)) out.links.push(l);
  return out;
};

const TAGS = ["#e11d48", "#ea580c", "#ca8a04", "#16a34a", "#0d9488", "#0284c7", "#4f46e5", "#9333ea", "#db2777", "#0891b2"];
const tint = (s: string) => TAGS[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TAGS.length];

export interface BoardProps {
  block: PageBlock;
  /** The page it is on: with it, the board is live for everybody there. */
  page?: string;
  editable: boolean;
  onChange: (next: PageBlock) => void;
  /** As tall as its box, rather than the height kept with it: a board on a call's stage, say. */
  fill?: boolean;
}


/**
 * A board's canvas, drawn into `box` and kept live; what it hands back is what its toolbars and panels (see
 * board-view.tsx) read and do. Run inside an owner: its effects, room and listeners end with it.
 */
export function createBoard(box: HTMLElement, { block, editable, onChange, page }: BoardProps) {
  style();
  wantRough();
  const items = signal<BoardItem[]>(block.board?.items ?? []);
  const links = signal<BoardLink[]>(block.board?.links ?? []);
  /** What a drag is doing before it is kept: the lines follow it. */
  const ghost = signal<{ ids: Set<string>; dx: number; dy: number; size?: { id: string; w: number; h: number } } | null>(null);
  /** A connector being rendered: from a thing to the pointer. */
  const draft = signal<{ from: string; x: number; y: number; start?: { x: number; y: number } } | null>(null);
  const selected = signal<Set<string>>(new Set());
  const editing = signal<string | null>(null);
  const tool = signal<Tool>("select");
  // Where its author left it, pan and zoom: what a reader first sees. The author's moves kept, a moment after they stop.
  const view = signal(block.board?.view ?? { x: 40, y: 40, zoom: 1 });
  if (editable) {
    let timer = 0;
    let last = JSON.stringify(view.peek());
    effect(() => {
      const v = view();
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const now = JSON.stringify(v);
        if (now === last) return;
        last = now;
        block = { ...block, board: { ...(block.board ?? { items: [] }), items: items.peek(), links: links.peek(), view: v } };
        onChange(block);
      }, 800);
    });
  }

  // --- changes: made here, ordered by the server, seen everywhere -------

  const room = page ? `page:${page}` : "";
  const by = Math.random().toString(36).slice(2);
  const socket = page && sluurp?.socket ? sluurp.socket() : null;
  if (socket) socket.join(room);

  const now = (): State => ({ items: items(), links: links() });
  const show = (st: State) => {
    items.set(st.items);
    links.set(st.links);
    onChange({ ...block, board: { ...(block.board ?? {}), items: st.items, links: st.links, view: view.peek() } });
  };

  /**
   * Ours, sent and not yet come back from the server: each field by id, how
   * many changes of it are in flight. A change of somebody else's to such a
   * field is not shown — ours reached the server after it, so ours is what
   * the board will say, and showing theirs would flicker back and forth.
   */
  const unconfirmed = new Map<string, number>();
  const keysOf = (ops: Ops) => [
    ...ops.put.flatMap((i) => Object.keys(i).map((k) => `${i.id}.${k}`)),
    ...ops.links.flatMap((l) => Object.keys(l).map((k) => `${l.id}.${k}`)),
    ...ops.set.flatMap((f) => Object.keys(f).filter((k) => k !== "id").map((k) => `${f.id}.${k}`)),
  ];
  const hold = (ops: Ops, d: number) => {
    for (const k of keysOf(ops)) {
      const n = (unconfirmed.get(k) ?? 0) + d;
      if (n > 0) unconfirmed.set(k, n);
      else unconfirmed.delete(k);
    }
  };
  /** Changes of ours not yet taken by the server, to put back after a reconnect. */
  const inFlight: Ops[] = [];
  /** While the page is read again: every change made or heard since, to put on top of what the read says. */
  let since: Ops[] | null = null;

  /** Kept by the server, which numbers it and says it to everybody on the page. */
  let sending = Promise.resolve();
  const send = (ops: Ops) => {
    if (!page || none(ops)) return;
    hold(ops, +1);
    inFlight.push(ops);
    since?.push(ops);
    // One after another, so the server has them in the order they were made.
    sending = sending
      .then(() => sluurp.send(`/pages/${encodeURIComponent(page)}/board/${encodeURIComponent(block.id)}`, { method: "POST", body: { ...ops, by } }))
      .then(
        () => {
          const at = inFlight.indexOf(ops);
          if (at >= 0) inFlight.splice(at, 1);
        },
        () => {
          // Refused (the page gone, rights taken away): not ours to hold on to.
          hold(ops, -1);
          const at = inFlight.indexOf(ops);
          if (at >= 0) inFlight.splice(at, 1);
        },
      );
  };

  // Undo takes back one's own change, computed from the board as it is at
  // the moment of undoing: never the board as it was, which would take back
  // the others' changes too.
  const past: Ops[] = [];
  const future: Ops[] = [];
  const change = (next: State) => {
    const before = now();
    const forward = diff(before, next);
    if (none(forward)) return;
    past.push(inverse(forward, before));
    if (past.length > 100) past.shift();
    future.length = 0;
    show(next);
    send(forward);
  };
  const commit = (next: BoardItem[], nextLinks: BoardLink[] = links()) => {
    // A link whose end has gone goes with it.
    const ids = new Set(next.map((i) => i.id));
    change({ items: next, links: nextLinks.filter((l) => ids.has(l.from) && ids.has(l.to)) });
  };
  const step = (from: Ops[], to: Ops[]) => {
    const ops = from.pop();
    if (!ops) return;
    const st = now();
    to.push(inverse(ops, st));
    show(apply(st, ops));
    send(ops);
  };
  const undo = () => step(past, future);
  const redo = () => step(future, past);

  /** Somebody's change, as the server ordered it. Ours comes back too: then it is confirmed. */
  const heard = (d: { by?: string; ops: Ops }) => {
    const ops = { ...empty(), ...d.ops };
    if (d.by === by) {
      hold(ops, -1);
      return;
    }
    since?.push(ops);
    show(apply(now(), ops, (id, k) => unconfirmed.has(`${id}.${k}`)));
  };

  /**
   * Back after being away: the board as the server has it now, with ours
   * that it has not taken yet put on top — whatever was said meanwhile was
   * not heard, so it is read.
   */
  // The page was read before the socket was in the room, and whatever was drawn in between was said to nobody here:
  // read again once it is in, every time (a reconnect too). Only the latest read counts.
  let reads = 0;
  const catchUp = async () => {
    if (!page) return;
    const mine = ++reads;
    const during: Ops[] = (since = []);
    const sent = [...inFlight];
    try {
      const fresh = await sluurp.send(`/pages/${encodeURIComponent(page)}`);
      if (mine !== reads) return;
      since = null;
      const board = (fresh.blocks ?? []).find((b: PageBlock) => b.id === block.id)?.board;
      if (!board) return;
      // Ours not yet taken when it asked, then all that came while it was out, in order.
      let st: State = { items: board.items ?? [], links: board.links ?? [] };
      for (const ops of [...sent, ...during]) st = apply(st, ops);
      if (JSON.stringify(st) !== JSON.stringify(now())) show(st);
    } catch {
      if (mine === reads) since = null;
      /* still away: the next reconnect asks again */
    }
  };

  const updateLink = (id: string, patch: Partial<BoardLink>) =>
    commit(items(), links().map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const editingLink = signal<string | null>(null);

  const top = () => items().reduce((m, i) => Math.max(m, i.z), 0);
  /**
   * A place above everything, with a fraction of chance in it: two people
   * bringing different things to the front at the same moment would both
   * take "top + 1" and tie; with the fraction, one is above the other, the
   * same on every screen (Figma orders by fractions too).
   */
  const above = (n = 0) => Math.floor(top()) + 1 + n + Math.random() * 0.9;
  // --- mind maps: nodes joined by branches, laid out to the right --------

  const parentOf = (id: string) => links().find((l) => l.branch && l.to === id)?.from;
  const childrenOf = (id: string, list = links()) => list.filter((l) => l.branch && l.from === id).map((l) => l.to);
  const BRANCH = ["yellow", "pink", "blue", "green", "orange", "purple"];

  /**
   * The tree a node is in, laid out tidily: each child to the right of its
   * parent, children one under another, a parent across from the middle of
   * its children. Only the tree's own nodes move.
   */
  const tidy = (st: State, anyNode: string): BoardItem[] => {
    let root = anyNode;
    for (let up = st.links.find((l) => l.branch && l.to === root); up; up = st.links.find((l) => l.branch && l.to === root)) root = up.from;
    const byId = new Map(st.items.map((i) => [i.id, i]));
    const kids = (id: string) => childrenOf(id, st.links).map((k) => byId.get(k)!).filter(Boolean).sort((a, b) => a.y - b.y);
    const GAP_X = 70, GAP_Y = 18;
    const height = new Map<string, number>();
    const measure = (id: string): number => {
      const n = byId.get(id)!;
      const ks = kids(id);
      const h = Math.max(n.h, ks.reduce((sum, k) => sum + measure(k.id), 0) + GAP_Y * Math.max(0, ks.length - 1));
      height.set(id, h);
      return h;
    };
    measure(root);
    const placed = new Map<string, { x: number; y: number }>();
    const place = (id: string, x: number, top: number) => {
      const n = byId.get(id)!;
      const h = height.get(id)!;
      placed.set(id, { x, y: Math.round(top + h / 2 - n.h / 2) });
      let y = top;
      for (const k of kids(id)) {
        place(k.id, x + n.w + GAP_X, y);
        y += height.get(k.id)! + GAP_Y;
      }
    };
    const r0 = byId.get(root)!;
    // The centre stays where it is; the rest arranges itself around it.
    place(root, r0.x, r0.y + r0.h / 2 - height.get(root)! / 2);
    const dy = r0.y - placed.get(root)!.y;
    return st.items.map((i) => {
      const at = placed.get(i.id);
      return at && (at.x !== i.x || at.y + dy !== i.y) ? { ...i, x: at.x, y: at.y + dy } : i;
    });
  };

  /** A child under a node, or a sibling beside it; written straight away. */
  const grow = (id: string, as: "child" | "sibling") => {
    const parent = as === "child" ? id : parentOf(id);
    if (!parent) return;
    const p = items().find((i) => i.id === parent)!;
    const depth = (() => { let d = 0; for (let x = parentOf(parent); x; x = parentOf(x)) d++; return d; })();
    const colour = depth === 0 ? BRANCH[childrenOf(parent).length % BRANCH.length] : p.color ?? "yellow";
    const below = childrenOf(parent).map((k) => items().find((i) => i.id === k)!).filter(Boolean);
    const node: BoardItem = {
      id: uid(), kind: "shape", shape: "rect", mind: true, color: colour, text: "",
      x: p.x + p.w + 70, y: below.length ? Math.max(...below.map((b) => b.y + b.h)) + 18 : p.y, w: 170, h: 52, z: above(),
    };
    const link: BoardLink = { id: uid(), from: parent, to: node.id, branch: true };
    const st = { items: [...items(), node], links: [...links(), link] };
    change({ items: tidy(st, parent), links: st.links });
    selected.set(new Set([node.id]));
    editing.set(node.id);
  };

  /** Ideas under a node, asked of the page's model, put on as its children. */
  const thinking = signal(false);
  const ideas = async (id: string) => {
    if (!page || thinking()) return;
    const node = items().find((i) => i.id === id);
    if (!node?.text?.trim()) return;
    const path: string[] = [];
    for (let x = parentOf(id); x; x = parentOf(x)) path.unshift(items().find((i) => i.id === x)?.text ?? "");
    const have = childrenOf(id).map((k) => items().find((i) => i.id === k)?.text ?? "");
    thinking.set(true);
    try {
      const out = await sluurp.send(`/pages/${encodeURIComponent(page)}/board/${encodeURIComponent(block.id)}/ideas`, { method: "POST", body: { topic: node.text, path, have } });
      let st = now();
      const depth = path.length;
      for (const text of out.ideas as string[]) {
        const n = childrenOf(id, st.links).length;
        const child: BoardItem = {
          id: uid(), kind: "shape", shape: "rect", mind: true, text,
          color: depth === 0 ? BRANCH[n % BRANCH.length] : node.color ?? "yellow",
          x: node.x + node.w + 70, y: node.y + n * 70, w: 170, h: 52, z: above(),
        };
        st = { items: [...st.items, child], links: [...st.links, { id: uid(), from: id, to: child.id, branch: true }] };
      }
      change({ items: tidy(st, id), links: st.links });
    } catch (error) {
      complain(error);
    } finally {
      thinking.set(false);
    }
  };

  /** A board's pictures, fetched once each with the sign-in. */
  const pictures = new Map<string, Promise<string>>();
  const pictureOf = (image: string) => {
    if (!pictures.has(image)) pictures.set(image, sluurp.pages.imageObjectUrl(page!, image));
    return pictures.get(image)!;
  };
  onCleanup(() => {
    for (const p of pictures.values()) p.then((u) => URL.revokeObjectURL(u)).catch(() => {});
  });

  /** A picture put on the board: made smaller if it is large, kept with the page, placed in view. */
  const putPicture = async (file: Blob, at?: { x: number; y: number }) => {
    if (!page || !file.type.startsWith("image/") || file.type.includes("svg")) return;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    let blob: Blob = file;
    if (scale < 1 || file.size > 1_500_000) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await new Promise<Blob>((ok) => canvas.toBlob((b) => ok(b!), file.type === "image/png" ? "image/png" : "image/jpeg", 0.85));
    }
    const image = await sluurp.pages.putImage(page, blob);
    const w = Math.min(420, bitmap.width), h = Math.round((w * bitmap.height) / bitmap.width);
    const r = viewport.getBoundingClientRect();
    const c = at ?? toBoard(r.left + r.width / 2, r.top + r.height / 2);
    commit([...items(), { id: uid(), kind: "image", x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w, h, z: above(), image, author: nameOf() }]);
    tool.set("select");
  };

  // --- the pen, the eraser, the laser -----------------------------------

  const pen = signal("ink");
  const penWidth = signal(4);
  const draftInk = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  draftInk.setAttribute("class", "board-draft");

  /** Everybody's laser, in board units: a trail that fades in a second. Said, never kept. */
  const laserLayer = h("div", "board-laser");
  const laserSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  laserLayer.append(laserSvg);
  const trails = new Map<string, { x: number; y: number; t: number }[]>();
  let laserFrame = 0;
  const drawLasers = () => {
    laserFrame = 0;
    const now = Date.now(), life = 400;
    const v = view();
    let out = "";
    for (const [who, pts] of trails) {
      while (pts[0] && pts[0].t < now - life) pts.shift();
      if (!pts.length) { trails.delete(who); continue; }
      // A line thinning and fading towards its tail, and the older part breaking into sparks that shrink away.
      const at = pts.map((p) => [p.x * v.zoom + v.x, p.y * v.zoom + v.y, (now - p.t) / life] as const);
      for (let k = 1; k < at.length; k++) {
        const [x0, y0] = at[k - 1]!, [x1, y1, age] = at[k]!;
        out += `<path d="M${x0},${y0}L${x1},${y1}" style="stroke-width:${(4.5 * (1 - age)).toFixed(2)};opacity:${(1 - age).toFixed(2)}"/>`;
      }
      for (let k = 0; k < at.length; k += 2) {
        const [x, y, age] = at[k]!;
        if (age < 0.25) continue;
        const a = (k * 2.39996) % (Math.PI * 2), d = age * 14;
        out += `<circle cx="${(x + Math.cos(a) * d).toFixed(1)}" cy="${(y + Math.sin(a) * d).toFixed(1)}" r="${(2.4 * (1 - age)).toFixed(2)}" style="opacity:${(1 - age).toFixed(2)}"/>`;
      }
    }
    laserSvg.innerHTML = out;
    if (trails.size) laserFrame = requestAnimationFrame(drawLasers);
  };
  const laserAt = (who: string, x: number, y: number) => {
    const pts = trails.get(who) ?? [];
    pts.push({ x, y, t: Date.now() });
    trails.set(who, pts);
    if (!laserFrame) laserFrame = requestAnimationFrame(drawLasers);
  };
  onCleanup(() => cancelAnimationFrame(laserFrame));

  /** Whether a pen stroke passes within `r` of a point on the board. */
  const nearInk = (i: BoardItem, x: number, y: number, r: number) =>
    (i.points ?? []).some(([px, py]) => Math.hypot(i.x + px - x, i.y + py - y) < r + (i.width ?? 4) / 2);

  /** Whether a thing's middle lies in another's box. */
  const inside = (i: BoardItem, box: BoardItem) => {
    const cx = i.x + i.w / 2, cy = i.y + i.h / 2;
    return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
  };
  const stamp = signal(STAMPS[0]);
  /** A vote: the stamp chosen, where it was clicked, on what it was clicked on. A second of one's own takes it back. */
  const vote = (at: { x: number; y: number }, on: string | undefined) => {
    const me_ = nameOf();
    const mine = items().find((i) => i.kind === "stamp" && i.on === on && i.text === stamp() && i.author === me_ && on);
    if (mine) return commit(items().filter((i) => i.id !== mine.id));
    commit([...items(), { id: uid(), kind: "stamp", x: Math.round(at.x - 24), y: Math.round(at.y - 24), w: 48, h: 48, z: above(), text: stamp(), author: me_, ...(on ? { on } : {}) }]);
  };
  /** CSS stacks by whole numbers: each thing's place in the order is its z-index. */
  const ranks = computed(() => {
    // Votes above everything, so a note brought to the front never covers one.
    const sorted = [...items()].sort((a, b) => Number(a.kind === "stamp") - Number(b.kind === "stamp") || a.z - b.z || (a.id < b.id ? -1 : 1));
    const below = sorted.filter((i) => i.z < 0).length;
    // Sections (below zero) stay under the lines, the rest above them.
    return new Map(sorted.map((i, n) => [i.id, n < below ? n - below : n - below + 1]));
  });
  const update = (id: string, patch: Partial<BoardItem>) =>
    commit(items().map((i) => (i.id === id ? { ...i, ...patch } : i)));

  // --- the elements ---------------------------------------------------

  const viewport = h("div", "board-viewport", { tabindex: "0", "data-no-cut-tip": "", "aria-label": t("board.canvas") });
  const world = h("div", "board-world");
  const marquee = h("div", "board-marquee");
  marquee.hidden = true;
  const SVG = "http://www.w3.org/2000/svg";
  const lines = document.createElementNS(SVG, "svg");
  lines.setAttribute("class", "board-lines");
  const labels = h("div", "board-labels");
  world.append(lines, labels, draftInk);
  viewport.append(world, marquee);

  effect(() => {
    const v = view();
    world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    world.style.setProperty("--z", String(v.zoom));
    // The dots move with the board and grow with it, so it reads as a surface; zoomed out, every other one
    // goes, so they never crowd closer than 16px.
    let gap = 24 * v.zoom;
    while (gap < 16) gap *= 2;
    viewport.style.backgroundSize = `${gap}px ${gap}px`;
    viewport.style.backgroundPosition = `${v.x}px ${v.y}px`;
  });

  /** Where on the board a point on the screen is. */
  const toBoard = (clientX: number, clientY: number) => {
    const r = viewport.getBoundingClientRect();
    const v = view();
    return { x: (clientX - r.left - v.x) / v.zoom, y: (clientY - r.top - v.y) / v.zoom };
  };

  const zoomAbout = (factor: number, clientX?: number, clientY?: number) => {
    const r = viewport.getBoundingClientRect();
    const v = view();
    const px = (clientX ?? r.left + r.width / 2) - r.left;
    const py = (clientY ?? r.top + r.height / 2) - r.top;
    const zoom = Math.min(4, Math.max(0.2, v.zoom * factor));
    const k = zoom / v.zoom;
    view.set({ zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
  };

  /** Everything in sight, with a margin: for the projector. */
  const fit = (most = 2) => {
    const list = items().filter((i) => i.kind !== "timer");
    if (!list.length) return view.set({ x: 40, y: 40, zoom: 1 });
    const r = viewport.getBoundingClientRect();
    const minX = Math.min(...list.map((i) => i.x)), minY = Math.min(...list.map((i) => i.y));
    const maxX = Math.max(...list.map((i) => i.x + i.w)), maxY = Math.max(...list.map((i) => i.y + i.h));
    const zoom = Math.min(most, Math.max(0.2, Math.min((r.width - 80) / (maxX - minX), (r.height - 120) / (maxY - minY))));
    view.set({ zoom, x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - 60 - (maxY - minY) * zoom) / 2 - minY * zoom });
  };

  /** How a thing's words sit: where the panel put them, else centred in a shape and from the top left elsewhere. */
  const wordsStyle = (i: BoardItem) => {
    const shape = i.kind === "shape";
    const align = i.align ?? (shape ? "center" : "left");
    const v = { top: "flex-start", middle: "center", bottom: "flex-end" }[i.valign ?? (shape ? "middle" : "top")];
    return `display:flex;flex-direction:column;justify-content:${v};text-align:${align};` +
      (i.fontSize ? `font-size:${i.fontSize}px;` : "") + (i.bold ? "font-weight:700;" : "") + (i.italic ? "font-style:italic;" : "");
  };

  const Item = (item: BoardItem) => {
    const el = h("div", "", { "data-id": item.id });
    effect(() => {
      el.className = `board-item board-${item.kind}${selected().has(item.id) ? " is-selected" : ""}${item.shape ? ` shape-${item.shape}` : ""}${item.mind ? ` board-mind${parentOf(item.id) ? "" : " is-root"}` : ""}`;
    });
    effect(() => {
      el.style.cssText = `left:${item.x}px;top:${item.y}px;width:${item.w}px;height:${item.h}px;z-index:${ranks().get(item.id) ?? 1};${item.opacity != null && item.opacity < 100 ? `opacity:${item.opacity / 100};` : ""}${
        item.kind === "sticky" || item.kind === "section" || item.mind ? `--paper:${STICKY[item.color ?? (item.kind === "section" ? "purple" : "yellow")]};` : ""
      }`;
    });
    const words = h("div", "board-words");
    words.textContent = item.text ?? "";
    if (item.kind !== "section") words.setAttribute("style", wordsStyle(item));
    if (item.kind === "ink") {
      const w = item.width ?? 4;
      const ink = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const dash = DASH[item.strokeStyle ?? "solid"];
      ink.innerHTML = `<path d="${strokePath(item.points ?? [])}" style="stroke:${INKS[item.color ?? "ink"] ?? item.color};stroke-width:${w}${dash ? `;stroke-dasharray:${dash.map((d) => d * w / 2).join(" ")}` : ""}"/>`;
      el.append(ink);
      return el;
    }
    if (item.kind === "image") {
      const img = document.createElement("img");
      img.alt = item.text ?? "";
      if (page && item.image) pictureOf(item.image).then((url) => (img.src = url)).catch(() => {});
      el.append(img);
      if (editable) el.append(h("span", "board-resize", { "data-resize": "" }), h("span", "board-link-handle", { "data-link-from": "" }));
      return el;
    }
    if (item.kind === "shape" && !item.mind) {
      const art = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      art.setAttribute("class", "board-art");
      art.setAttribute("viewBox", `0 0 ${item.w} ${item.h}`);
      art.setAttribute("preserveAspectRatio", "none");
      effect(() => { art.innerHTML = artOf(item, roughGen()); });
      el.append(art);
      if (editable && item.shape === "callout") {
        const [tx, ty] = tailOf(item);
        el.append(h("span", "board-tail", { "data-tail": "", style: `left:${tx}px;top:${ty}px` }));
      }
    }
    if (item.kind === "stamp") {
      el.style.fontSize = `${Math.round(item.h * 0.8)}px`;
      if (item.author) el.setAttribute("aria-label", item.author);
      el.append(item.text ?? "", words);
      if (editable) el.append(h("span", "board-resize", { "data-resize": "" }));
      return el;
    }
    if (item.kind === "section") {
      const label = h("div", "board-section-label");
      // The votes on what is in it, counted as they come.
      const votes = h("span", "board-votes");
      effect(() => {
        const n = items().filter((i) => i.kind === "stamp" && inside(i, item)).length;
        votes.hidden = !n;
        votes.textContent = n === 1 ? t("board.votes.one") : t("board.votes.other", { n });
      });
      label.append(words, votes);
      el.append(label);
    } else el.append(words);
    if (item.kind === "sticky" && item.author) el.append(Object.assign(h("div", "board-author"), { textContent: item.author }));
    if (editable) el.append(h("span", "board-resize", { "data-resize": "" }), h("span", "board-link-handle", { "data-link-from": "" }));

    effect(() => {
      const on = editing() === item.id;
      words.contentEditable = on ? "plaintext-only" : "false";
      // Once the note is on the page: a new one is built before it is
      // placed, and an element not in the document takes no focus.
      if (on) queueMicrotask(() => {
        words.focus();
        const range = document.createRange();
        range.selectNodeContents(words);
        const sel = getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      });
    });
    words.addEventListener("blur", () => {
      if (editing() !== item.id) return;
      editing.set(null);
      const text = words.textContent ?? "";
      if (text !== (item.text ?? "")) update(item.id, { text });
    });
    words.addEventListener("keydown", (e: KeyboardEvent) => {
      e.stopPropagation();
      if (item.mind && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
        e.preventDefault();
        const as = e.key === "Tab" || !parentOf(item.id) ? "child" : "sibling";
        words.blur();
        // After the words are kept, the new node beside them.
        queueMicrotask(() => grow(item.id, as));
        return;
      }
      if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        words.blur();
        viewport.focus();
      }
    });
    return el;
  };

  /** A thing's box as it is on screen now, a drag included. */
  type Box = { x: number; y: number; w: number; h: number; round?: boolean; diamond?: boolean };
  const boxOf = (i: BoardItem): Box => {
    const g = ghost();
    const moved = g?.ids.has(i.id);
    const size = g?.size?.id === i.id ? g.size : null;
    return { x: i.x + (moved ? g!.dx : 0), y: i.y + (moved ? g!.dy : 0), w: size?.w ?? i.w, h: size?.h ?? i.h, round: i.kind === "shape" && (i.shape === "ellipse" || i.shape === "circle"), diamond: i.kind === "shape" && i.shape === "diamond" };
  };
  /** Where a line from a box's middle towards a point leaves the box. */
  const edge = (b: Box, tx: number, ty: number) => {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const dx = tx - cx, dy = ty - cy;
    if (!dx && !dy) return { x: cx, y: cy };
    // An ellipse is met on its outline, not on the box around it.
    if (b.round) {
      const k = 1 / Math.sqrt((dx / (b.w / 2)) ** 2 + (dy / (b.h / 2)) ** 2);
      return { x: cx + dx * k, y: cy + dy * k };
    }
    if (b.diamond) {
      const k = 1 / (Math.abs(dx) / (b.w / 2) + Math.abs(dy) / (b.h / 2));
      return { x: cx + dx * k, y: cy + dy * k };
    }
    const k = Math.min(Math.abs(b.w / 2 / (dx || 1e-9)), Math.abs(b.h / 2 / (dy || 1e-9)));
    return { x: cx + dx * k, y: cy + dy * k };
  };
  const arrowHead = (x: number, y: number, fromX: number, fromY: number) => {
    const a = Math.atan2(y - fromY, x - fromX);
    const l = 11, w = 0.45;
    return `M${x},${y} L${x - l * Math.cos(a - w)},${y - l * Math.sin(a - w)} L${x - l * Math.cos(a + w)},${y - l * Math.sin(a + w)} Z`;
  };

  effect(() => {
    const byId = new Map(items().map((i) => [i.id, i]));
    const sel = selected();
    const d = draft();
    const editingNow = editingLink();
    let out = "";
    const spots: { id: string; x: number; y: number; text: string }[] = [];
    for (const l of links()) {
      const a = byId.get(l.from), b = byId.get(l.to);
      if (!a || !b) continue;
      const A = boxOf(a), B = boxOf(b);
      const p = edge(A, B.x + B.w / 2, B.y + B.h / 2);
      const q = edge(B, A.x + A.w / 2, A.y + A.h / 2);
      // The line stops short of the box, so the arrow's point touches it.
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const qx = q.x - ((q.x - p.x) / len) * 4, qy = q.y - ((q.y - p.y) / len) * 4;
      const path = `M${p.x},${p.y} L${qx},${qy}`;
      if (l.branch) {
        // A mind map's branch: from the parent's side to the child's, a smooth curve, no arrow.
        const right = B.x + B.w / 2 >= A.x + A.w / 2;
        const sx = right ? A.x + A.w : A.x, sy = A.y + A.h / 2;
        const ex = right ? B.x : B.x + B.w, ey = B.y + B.h / 2;
        const mx = (sx + ex) / 2;
        const curve = `M${sx},${sy} C${mx},${sy} ${mx},${ey} ${ex},${ey}`;
        const colour = STICKY[b.color ?? "purple"] ?? STICKY.purple;
        out += `<g data-link="${l.id}" class="${sel.has(l.id) ? "is-selected" : ""}"><path class="branch" d="${curve}" stroke="color-mix(in oklab, ${colour} 70%, var(--foreground) 30%)"/><path class="hit" d="${curve}"/></g>`;
        continue;
      }
      const colour = l.stroke ? colourOf(STROKES, l.stroke, "ink") : "";
      const sw = l.strokeWidth ?? 2;
      const dash = DASH[l.strokeStyle ?? "solid"];
      const look = `${colour ? `stroke:${colour};` : ""}stroke-width:${sw}${dash ? `;stroke-dasharray:${dash.join(" ")}` : ""}${l.opacity != null && l.opacity < 100 ? `;opacity:${l.opacity / 100}` : ""}`;
      const gen = roughGen();
      const drawn = gen && (l.rough ?? 0) > 0
        ? (gen.toPaths(gen.line(p.x, p.y, qx, qy, { seed: seedOf(l.id), roughness: l.rough, stroke: "x", strokeWidth: sw })) as { d: string }[]).map((q) => `<path class="line" d="${q.d}" style="${look}"/>`).join("")
        : `<path class="line" d="${path}" style="${look}"/>`;
      const head = (x: number, y: number, fx: number, fy: number) => `<path class="head" d="${arrowHead(x, y, fx, fy)}" style="${colour ? `fill:${colour}` : ""}${l.opacity != null && l.opacity < 100 ? `;opacity:${l.opacity / 100}` : ""}"/>`;
      const arrow = l.arrow ?? "end";
      out += `<g data-link="${l.id}" class="${sel.has(l.id) ? "is-selected" : ""}">${drawn}${arrow !== "none" ? head(qx, qy, p.x, p.y) : ""}${arrow === "both" ? head(p.x, p.y, qx, qy) : ""}<path class="hit" d="${path}"/></g>`;
      spots.push({ id: l.id, x: (p.x + qx) / 2, y: (p.y + qy) / 2, text: l.text ?? "" });
    }
    if (d) {
      const a = byId.get(d.from);
      if (a) {
        const A = boxOf(a);
        // From the handle it was dragged out of, where there was one; else the edge facing the pointer.
        const p = d.start ?? edge(A, d.x, d.y);
        out += `<path class="draft" d="M${p.x},${p.y} L${d.x},${d.y}"/>`;
      }
    }
    lines.innerHTML = out;
    // The labels are HTML, so they wrap and can be written in. A label being
    // written is left alone: rendering it again would lose the caret.
    if (editingNow) {
      const spot = spots.find((s) => s.id === editingNow);
      const el = labels.querySelector(`[data-link="${editingNow}"]`) as HTMLElement | null;
      if (spot && el) Object.assign(el.style, { left: `${spot.x}px`, top: `${spot.y}px` });
      return;
    }
    labels.replaceChildren(...spots.map((s) => {
      const el = h("div", `board-label${sel.has(s.id) ? " is-selected" : ""}`, { "data-link": s.id, style: `left:${s.x}px;top:${s.y}px` });
      el.textContent = s.text;
      return el;
    }));
  });

  /** Write a link's label, where it is. */
  const writeLabel = (id: string) => {
    selected.set(new Set([id]));
    editingLink.set(id);
    const el = labels.querySelector(`[data-link="${id}"]`) as HTMLElement | null;
    if (!el) return;
    el.contentEditable = "plaintext-only";
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    const done = () => {
      el.removeEventListener("blur", done);
      el.contentEditable = "false";
      const text = (el.textContent ?? "").trim();
      editingLink.set(null);
      const link = links().find((l) => l.id === id);
      if (link && text !== (link.text ?? "")) updateLink(id, { text });
    };
    el.addEventListener("blur", done);
    el.addEventListener("keydown", (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        el.blur();
        viewport.focus({ preventScroll: true });
      }
    });
  };

  const addLink = (from: string, to: string) => {
    if (from === to || links().some((l) => l.from === from && l.to === to)) return;
    const link: BoardLink = { id: uid(), from, to, text: "" };
    commit(items(), [...links(), link]);
    tool.set("select");
    // Named straight away, as a concept map asks; Escape leaves it plain.
    queueMicrotask(() => writeLabel(link.id));
  };

  // --- the others ------------------------------------------------------

  // Live (on a page): everybody's pointer, this person's too, as Sluurp draws them, in board units, so each is
  // where it points on every screen however it is panned or zoomed.
  const stopCursors = socket
    ? liveCursors(room, {
        over: viewport,
        client: sluurp,
        // Each board of the page its own pointers.
        channel: block.id,
        name: nameOf() || t("board.someone"),
        space: {
          from: toBoard,
          to: (x, y) => {
            const r = viewport.getBoundingClientRect(), v = view();
            return { x: r.left + x * v.zoom + v.x, y: r.top + y * v.zoom + v.y };
          },
        },
      })
    : null;
  const offs = [
    socket?.on("joined", () => void catchUp()),
    socket?.on("emit", (m: { topic?: string; event?: string; data?: any }) => {
      if (m.topic !== room || m.data?.block !== block.id) return;
      if (m.event === "board") {
        heard(m.data);
        return;
      }
      if (m.data?.by === by) return;
      if (m.event === "board-laser") {
        laserAt(m.data.by, m.data.x, m.data.y);
        return;
      }
    }),
  ];
  // Left: out of the room, the pointer taken away, the listeners with it.
  onCleanup(() => {
    stopCursors?.();
    if (socket) {
      socket.leave(room);
      socket.close();
    }
    for (const off of offs) off?.();
  });
  // `each` keeps the element for a thing that did not change: a note being
  // written is not re-rendered because another one moved.
  // The timer is a thing of the board, kept and said as the others are, but
  // drawn in the corner, not on the canvas.
  const onCanvas = computed(() => items().filter((i) => i.kind !== "timer"));
  const shown = new Map<string, { item: BoardItem; el: HTMLElement; end: () => void }>();
  effect(() => {
    const list = onCanvas();
    const here = new Set<string>();
    quietly(() => {
      for (const i of list) {
        here.add(i.id);
        const now = shown.get(i.id);
        if (now?.item === i) continue;
        const [el, end] = collect(() => Item(i));
        if (now) {
          now.end();
          now.el.replaceWith(el);
        } else world.append(el);
        shown.set(i.id, { item: i, el, end });
      }
    });
    for (const [id, d] of shown) {
      if (here.has(id)) continue;
      d.end();
      d.el.remove();
      shown.delete(id);
    }
  });
  onCleanup(() => {
    for (const d of shown.values()) d.end();
  });

  // --- the pointer ----------------------------------------------------

  let spaceDown = false;
  type Pointer = { x: number; y: number };
  const pointers = new Map<number, Pointer>();
  let pinch: { d: number } | null = null;

  const create = (kind: Placed, at: { x: number; y: number }) => {
    const [w, h] = SIZES[kind];
    const item: BoardItem = {
      id: uid(),
      kind,
      x: Math.round(at.x - w / 2),
      y: Math.round(at.y - h / 2),
      w,
      h,
      z: above(),
      text: kind === "section" ? t("board.section") : "",
      ...(kind === "sticky" ? { color: "yellow", author: nameOf() } : {}),
      ...(kind === "section" ? { color: "purple" } : {}),
      ...(kind === "shape" ? { shape: "rect" as const, rough: 1, fill: "none", stroke: "ink" } : {}),
    };
    // A section goes under what is already there: it gathers, it does not cover.
    if (kind === "section") item.z = Math.min(0, ...items().map((i) => i.z)) - 1;
    commit([...items(), item]);
    selected.set(new Set([item.id]));
    tool.set("select");
    if (kind !== "section" && kind !== "shape") editing.set(item.id);
  };

  viewport.addEventListener("pointerdown", (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest(".board-toolbar, .board-colours")) return;
    if ((e.target as HTMLElement).isContentEditable) return;
    viewport.focus({ preventScroll: true });
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      return;
    }
    viewport.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY };
    const v0 = view();
    // The tool, read once: what each branch below is for.
    const t0 = tool();

    // The view: the hand, space, the middle button, or anybody who may only look.
    if (t0 === "hand" || spaceDown || e.button === 1 || !editable) {
      viewport.classList.add("is-panning");
      const move = (m: PointerEvent) => view.set({ ...v0, x: v0.x + m.clientX - start.x, y: v0.y + m.clientY - start.y });
      const up = () => {
        viewport.classList.remove("is-panning");
        untrack(move);
      };
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }

    const at = toBoard(e.clientX, e.clientY);
    let onThing = (e.target as HTMLElement).closest(".board-item") as HTMLElement | null;
    // A pen stroke is picked anywhere in its box where no other thing's box is: only where boxes overlap must
    // the line itself be hit.
    if (!onThing && t0 === "select") {
      const inside = (i: BoardItem) => { const r = boxOf(i); return at.x >= r.x && at.x <= r.x + r.w && at.y >= r.y && at.y <= r.y + r.h; };
      const here = items().filter(inside);
      const [only] = here;
      if (here.length === 1 && only?.kind === "ink") onThing = world.querySelector<HTMLElement>(`[data-id="${only.id}"]`);
    }

    // A connector: from the thing pressed (or its handle) to the one let go on.
    if ((t0 === "connector" && onThing) || (e.target as HTMLElement).hasAttribute("data-link-from")) {
      e.preventDefault();
      const from = onThing!.dataset.id!;
      const handle = (e.target as HTMLElement).hasAttribute("data-link-from") ? (e.target as HTMLElement).getBoundingClientRect() : null;
      const start = handle ? toBoard(handle.left + handle.width / 2, handle.top + handle.height / 2) : undefined;
      draft.set({ from, x: at.x, y: at.y, start });
      const move = (m: PointerEvent) => {
        const b = toBoard(m.clientX, m.clientY);
        draft.set({ from, x: b.x, y: b.y, start });
      };
      const up = (u: PointerEvent) => {
        untrack(move);
        draft.set(null);
        // The topmost thing whose box holds the point, by the board's own geometry: a section's inside lets the
        // pointer through to what is in it, so the page's hit testing never finds the section itself.
        const b = toBoard(u.clientX, u.clientY);
        const under = items()
          .filter((i) => i.id !== from && i.kind !== "ink")
          .filter((i) => { const r = boxOf(i); return b.x >= r.x && b.x <= r.x + r.w && b.y >= r.y && b.y <= r.y + r.h; })
          .sort((x, y) => (ranks().get(y.id) ?? 0) - (ranks().get(x.id) ?? 0))[0];
        if (under) addLink(from, under.id);
      };
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }
    if (t0 === "connector") return;

    // A link, or its label: chosen.
    const linkEl = (e.target as Element).closest?.("[data-link]") as HTMLElement | null;
    if (linkEl && !(e.target as HTMLElement).isContentEditable) {
      const id = linkEl.dataset.link ?? linkEl.getAttribute("data-link")!;
      selected.set(e.shiftKey ? new Set([...selected(), id]) : new Set([id]));
      editing.set(null);
      return;
    }

    if (t0 === "mind") {
      e.preventDefault();
      const node: BoardItem = { id: uid(), kind: "shape", shape: "rect", mind: true, color: "purple", text: "", x: Math.round(at.x - 100), y: Math.round(at.y - 32), w: 200, h: 64, z: above() };
      commit([...items(), node]);
      selected.set(new Set([node.id]));
      tool.set("select");
      editing.set(node.id);
      return;
    }
    if (t0 === "pen") {
      e.preventDefault();
      const pts: [number, number][] = [[at.x, at.y]];
      const colour = INKS[pen()] ?? INKS.ink, w = penWidth();
      const draw = () => { draftInk.innerHTML = `<path d="${strokePath(pts)}" stroke="${colour}" stroke-width="${w}"/>`; };
      draw();
      const move = (m: PointerEvent) => {
        const b = toBoard(m.clientX, m.clientY);
        const [lx, ly] = pts[pts.length - 1]!;
        if (Math.hypot(b.x - lx, b.y - ly) * view().zoom < 2) return;
        pts.push([b.x, b.y]);
        draw();
      };
      const up = () => {
        untrack(move);
        draftInk.innerHTML = "";
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const x = Math.floor(Math.min(...xs) - w), y = Math.floor(Math.min(...ys) - w);
        commit([...items(), {
          id: uid(), kind: "ink", x, y, w: Math.ceil(Math.max(...xs) - x + w), h: Math.ceil(Math.max(...ys) - y + w), z: above(),
          points: pts.map(([px, py]) => [Math.round((px - x) * 10) / 10, Math.round((py - y) * 10) / 10]), color: pen(), width: w,
        }]);
      };
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }
    if (t0 === "eraser") {
      e.preventDefault();
      const gone = new Set<string>();
      const rub = (x: number, y: number) => {
        const r = 10 / view().zoom;
        for (const i of items()) {
          if (i.kind === "ink" && !gone.has(i.id) && nearInk(i, x, y, r)) {
            gone.add(i.id);
            world.querySelector(`[data-id="${i.id}"]`)?.classList.add("is-erasing");
          }
        }
      };
      rub(at.x, at.y);
      const move = (m: PointerEvent) => { const b = toBoard(m.clientX, m.clientY); rub(b.x, b.y); };
      const up = () => {
        untrack(move);
        if (gone.size) commit(items().filter((i) => !gone.has(i.id)));
      };
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }
    if (t0 === "laser") {
      e.preventDefault();
      const shine = (x: number, y: number) => {
        laserAt(by, x, y);
        socket?.emit(room, "board-laser", { block: block.id, by, x, y });
      };
      shine(at.x, at.y);
      // Every sample the pointer gave, not one a frame: the trail keeps up with a fast hand.
      const move = (m: PointerEvent) => {
        for (const c of m.getCoalescedEvents?.() ?? [m]) { const b = toBoard(c.clientX, c.clientY); shine(b.x, b.y); }
      };
      const up = () => untrack(move);
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }
    if (t0 === "stamp") {
      e.preventDefault();
      // On a stamp, the vote is for what the stamp is on: one's own there is taken back.
      const on = onThing?.classList.contains("board-stamp") ? items().find((i) => i.id === onThing!.dataset.id)?.on : onThing?.dataset.id;
      vote(at, on);
      return;
    }
    if (t0 !== "select") {
      // The press would otherwise focus the board after the new note took
      // focus, and what is typed next would go nowhere.
      e.preventDefault();
      create(t0, at);
      return;
    }

    const target = onThing;
    const resizing = (e.target as HTMLElement).hasAttribute("data-resize");
    const tailing = (e.target as HTMLElement).hasAttribute("data-tail");

    if (!target) {
      // A drag on empty board: what it covers is selected.
      if (!e.shiftKey) selected.set(new Set());
      editing.set(null);
      const move = (m: PointerEvent) => {
        const b = toBoard(m.clientX, m.clientY);
        const [x1, x2] = [Math.min(at.x, b.x), Math.max(at.x, b.x)];
        const [y1, y2] = [Math.min(at.y, b.y), Math.max(at.y, b.y)];
        const v = view();
        Object.assign(marquee.style, {
          left: `${x1 * v.zoom + v.x}px`, top: `${y1 * v.zoom + v.y}px`,
          width: `${(x2 - x1) * v.zoom}px`, height: `${(y2 - y1) * v.zoom}px`,
        });
        marquee.hidden = false;
        selected.set(new Set(items().filter((i) => i.kind !== "section" || (i.x >= x1 && i.y >= y1 && i.x + i.w <= x2 && i.y + i.h <= y2))
          .filter((i) => i.x < x2 && i.x + i.w > x1 && i.y < y2 && i.y + i.h > y1).map((i) => i.id)));
      };
      const up = () => {
        marquee.hidden = true;
        untrack(move);
      };
      track(move);
      viewport.addEventListener("pointerup", up, { once: true });
      return;
    }

    const id = target.dataset.id!;
    if (editing() === id) return;
    if (e.shiftKey) {
      const next = new Set(selected());
      next.has(id) ? next.delete(id) : next.add(id);
      selected.set(next);
      return;
    }
    if (!selected().has(id)) selected.set(new Set([id]));
    editing.set(null);

    // What moves: the selection, and whatever lies inside a section that moves.
    const chosen = items().filter((i) => selected().has(i.id));
    const carried = new Set(chosen.map((i) => i.id));
    for (const s of chosen.filter((i) => i.kind === "section")) {
      for (const i of items()) {
        if (i.x >= s.x && i.y >= s.y && i.x + i.w <= s.x + s.w && i.y + i.h <= s.y + s.h) carried.add(i.id);
      }
    }
    // Votes go with what they are on.
    for (const i of items()) if (i.kind === "stamp" && i.on && carried.has(i.on)) carried.add(i.id);
    const moving = items().filter((i) => carried.has(i.id));
    const els = new Map(moving.map((i) => [i.id, world.querySelector(`[data-id="${i.id}"]`) as HTMLElement]));
    const one = items().find((i) => i.id === id)!;
    let dx = 0, dy = 0, moved = false;

    const move = (m: PointerEvent) => {
      const z = view().zoom;
      dx = (m.clientX - start.x) / z;
      dy = (m.clientY - start.y) / z;
      if (!moved && Math.hypot(dx, dy) * z < 3) return;
      moved = true;
      if (tailing) {
        const el = els.get(id)!;
        const [tx, ty] = tailOf(one), tail: [number, number] = [Math.round(tx + dx), Math.round(ty + dy)];
        (el.querySelector(".board-art") as SVGElement).innerHTML = artOf({ ...one, tail }, roughGen());
        Object.assign((m.target as HTMLElement).closest(".board-item")?.querySelector<HTMLElement>(".board-tail")?.style ?? {}, { left: `${tail[0]}px`, top: `${tail[1]}px` });
        return;
      }
      if (resizing) {
        const el = els.get(id)!;
        const n = Math.max(20, one.w + dx, one.h + dy);
        const w = one.kind === "stamp" ? n : Math.max(60, one.w + dx), h = one.kind === "stamp" ? n : Math.max(36, one.h + dy);
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        ghost.set({ ids: new Set(), dx: 0, dy: 0, size: { id, w, h } });
        return;
      }
      for (const i of moving) {
        const el = els.get(i.id);
        if (el) el.style.transform = `translate(${dx}px, ${dy}px)`;
      }
      ghost.set({ ids: carried, dx, dy });
    };
    const up = () => {
      untrack(move);
      ghost.set(null);
      if (!moved) return;
      if (tailing) {
        const [tx, ty] = tailOf(one);
        update(id, { tail: [Math.round(tx + dx), Math.round(ty + dy)] });
        return;
      }
      if (resizing) {
        // A vote stays round: as big as the larger way it was pulled.
        if (one.kind === "stamp") {
          const n = Math.round(Math.max(20, one.w + dx, one.h + dy));
          update(id, { w: n, h: n });
        } else update(id, { w: Math.round(Math.max(60, one.w + dx)), h: Math.round(Math.max(36, one.h + dy)) });
        return;
      }
      commit(items().map((i) => carried.has(i.id) ? { ...i, x: Math.round(i.x + dx), y: Math.round(i.y + dy) } : i));
    };
    track(move);
    viewport.addEventListener("pointerup", up, { once: true });
  });

  viewport.addEventListener("pointermove", (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()] as [Pointer, Pointer];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAbout(d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch.d = d;
    }
  });
  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);

  // A selected thing's link handle goes round its outline after the pointer, centred on it: a line starts from
  // where the pointer is nearest.
  // A drag's moves, once a frame with where the pointer is last (a fast mouse says where it is hundreds of times a
  // second); the last one run before the drag ends, so it ends where the pointer did.
  const framed = new WeakMap<(e: PointerEvent) => void, { listen: (e: PointerEvent) => void; flush: () => void }>();
  const track = (move: (e: PointerEvent) => void) => {
    let last: PointerEvent | null = null;
    const flush = () => { if (last) { const e = last; last = null; move(e); } };
    const listen = (e: PointerEvent) => { if (!last) requestAnimationFrame(flush); last = e; };
    framed.set(move, { listen, flush });
    viewport.addEventListener("pointermove", listen);
  };
  const untrack = (move: (e: PointerEvent) => void) => {
    const f = framed.get(move);
    if (!f) return;
    f.flush();
    viewport.removeEventListener("pointermove", f.listen);
    framed.delete(move);
  };
  // Once a frame, with where the pointer is last: a fast mouse says where it is hundreds of times a second.
  let hover: PointerEvent | null = null;
  viewport.addEventListener("pointermove", (e: PointerEvent) => {
    if (e.buttons || !world.querySelector(".board-item.is-selected")) return;
    if (!hover) requestAnimationFrame(() => { const e = hover!; hover = null; followHandles(e); });
    hover = e;
  });
  const followHandles = (e: PointerEvent) => {
    const z = view().zoom;
    for (const el of world.querySelectorAll<HTMLElement>(".board-item.is-selected")) {
      const handle = el.querySelector<HTMLElement>(":scope > .board-link-handle");
      const item = items().find((i) => i.id === el.dataset.id);
      if (!handle || !item) continue;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / z, y = (e.clientY - r.top) / z, w = r.width / z, h = r.height / z;
      if (x < -60 || y < -60 || x > w + 60 || y > h + 60) continue;
      const { round, diamond } = boxOf(item);
      const at = edge({ x: 0, y: 0, w, h, round, diamond }, x, y);
      Object.assign(handle.style, { left: `${at.x - 4}px`, top: `${at.y - 4}px`, right: "auto", marginTop: "0" });
    }
  };

  viewport.addEventListener("dblclick", (e: MouseEvent) => {
    if (!editable) return;
    const linkEl = (e.target as Element).closest?.("[data-link]") as HTMLElement | null;
    if (linkEl) {
      writeLabel(linkEl.dataset.link ?? linkEl.getAttribute("data-link")!);
      return;
    }
    // What is under the pointer now: the first click may have drawn the item again, leaving e.target detached.
    const target = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest(".board-item") as HTMLElement | null).find(Boolean);
    if (target) editing.set(target.dataset.id!);
    // On empty board: a sticky, where the double click was.
    else if (!(e.target as HTMLElement).closest(".board-toolbar, .board-colours")) create("sticky", toBoard(e.clientX, e.clientY));
  });

  viewport.addEventListener("wheel", (e: WheelEvent) => {
    // In reading mode the board is not moved at all: the wheel is the page's.
    if (document.documentElement.hasAttribute("data-reading")) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAbout(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0025), e.clientX, e.clientY);
    // Shift: sideways, in finer steps.
    else if (e.shiftKey) view.set({ ...view(), x: view().x - (e.deltaX || e.deltaY) / 4 });
    else view.set({ ...view(), x: view().x - e.deltaX, y: view().y - e.deltaY });
  }, { passive: false });

  const onKey = (e: KeyboardEvent) => {
    if (editing()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === " ") { spaceDown = true; viewport.classList.add("can-pan"); e.preventDefault(); return; }
    if (!editable) return;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === "d" && selected().size) {
      e.preventDefault();
      const chosen = items().filter((i) => selected().has(i.id));
      const ids = new Map(chosen.map((i) => [i.id, uid()]));
      const copies = chosen.map((i, n) => ({ ...i, id: ids.get(i.id)!, x: i.x + 24, y: i.y + 24, z: above(n) }));
      // Links between the things copied come with them.
      const copiedLinks = links().filter((l) => ids.has(l.from) && ids.has(l.to))
        .map((l) => ({ ...l, id: uid(), from: ids.get(l.from)!, to: ids.get(l.to)! }));
      commit([...items(), ...copies], [...links(), ...copiedLinks]);
      selected.set(new Set(copies.map((c) => c.id)));
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selected().size) {
      e.preventDefault();
      commit(items().filter((i) => !selected().has(i.id)), links().filter((l) => !selected().has(l.id)));
      selected.set(new Set());
      return;
    }
    // The one thing selected, if one is.
    const one = selected().size === 1 ? [...selected()][0] : undefined;
    if (e.key === "Tab" && one) {
      const id = one;
      if (items().find((i) => i.id === id)?.mind) {
        e.preventDefault();
        grow(id, "child");
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && one && parentOf(one) && items().find((i) => i.id === one)?.mind) {
      e.preventDefault();
      grow(one, "sibling");
      return;
    }
    if (e.key === "Enter" && one) {
      e.preventDefault();
      if (links().some((l) => l.id === one)) writeLabel(one);
      else editing.set(one);
      return;
    }
    if (e.key === "Escape") { selected.set(new Set()); tool.set("select"); return; }
    const keys: Record<string, Tool> = { v: "select", h: "hand", s: "sticky", t: "text", r: "shape", f: "section", c: "connector", b: "stamp", p: "pen", e: "eraser", k: "laser", m: "mind" };
    const key = keys[e.key.toLowerCase()];
    if (!mod && key) tool.set(key);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === " ") { spaceDown = false; viewport.classList.remove("can-pan"); }
  };

  effect(() => {
    viewport.dataset.tool = tool();
  });

  const one = computed(() => {
    const s = selected();
    if (s.size !== 1) return null;
    return items().find((i) => s.has(i.id)) ?? null;
  });

  // --- the timer: when it ends, or what was left when it was paused -------

  const timer = computed(() => items().find((i) => i.kind === "timer") ?? null);
  const tick = signal(Date.now());
  const ticking = setInterval(() => { if (timer.peek()) tick.set(Date.now()); }, 250);
  onCleanup(() => clearInterval(ticking));
  const left = computed(() => {
    const tm = timer();
    if (!tm) return 0;
    return tm.ends ? Math.max(0, tm.ends - tick()) : tm.left ?? 0;
  });
  /** A soft chime, once, when it reaches nothing: on every screen, not only the teacher's. */
  let chimed = "";
  effect(() => {
    const tm = timer();
    if (!tm?.ends || left() > 0 || chimed === `${tm.ends}`) return;
    chimed = `${tm.ends}`;
    try {
      const ctx = new AudioContext();
      for (const [f, at] of [[880, 0], [660, 0.18], [880, 0.36]] as const) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.35);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + at);
        o.stop(ctx.currentTime + at + 0.4);
      }
    } catch {
      /* no sound here: the red numbers say it */
    }
  });
  const menu = signal(false);
  const setTimer = (patch: Partial<BoardItem> | null) => {
    const tm = timer.peek();
    if (!patch) return commit(items.peek().filter((i) => i.kind !== "timer"));
    if (!tm) return commit([...items.peek(), { id: "timer", kind: "timer", x: 0, y: 0, w: 0, h: 0, z: 0, ...patch }]);
    update(tm.id, patch);
  };
  const startTimer = (minutes: number) => {
    menu.set(false);
    setTimer({ ends: Date.now() + minutes * 60_000, left: undefined, total: minutes * 60_000 });
  };

  // Under the toolbars and panels React draws in the same box.
  box.prepend(viewport, laserLayer);
  // Opened showing all of it, never larger than it is: on a phone the whole board, smaller; on a wide screen as it was made.
  const opening = new ResizeObserver(() => {
    if (!viewport.clientWidth) return;
    opening.disconnect();
    if (items.peek().length) fit(1);
  });
  opening.observe(viewport);
  // A picture pasted onto the board goes on it.
  const paste = (e: ClipboardEvent) => {
    if (!editable || editing.peek() || editingLink.peek()) return;
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (file) {
      e.preventDefault();
      putPicture(file).catch(() => {});
    }
  };
  box.addEventListener("paste", paste);
  // On the whole board, so a shortcut works after a click on its toolbar.
  box.addEventListener("keydown", onKey);
  box.addEventListener("keyup", onKeyUp);
  onCleanup(() => {
    opening.disconnect();
    box.removeEventListener("paste", paste);
    box.removeEventListener("keydown", onKey);
    box.removeEventListener("keyup", onKeyUp);
    viewport.remove();
    laserLayer.remove();
  });

  return {
    editable, page, items, links, selected, editing, tool, view, pen, penWidth, stamp, thinking, menu, timer, left, one,
    viewport, world, commit, change, update, above, ideas, putPicture, setTimer, startTimer,
  };
}

export type Board = ReturnType<typeof createBoard>;

/** A new board: a question in the middle, as a lesson starts one. */
export const newBoard = (): PageBlock["board"] => ({ items: [], links: [], height: 560 });
