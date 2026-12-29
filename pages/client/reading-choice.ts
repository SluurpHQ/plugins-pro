/**
 * Chosen words in reading mode, highlighted by us rather than the browser,
 * outside the set article (flow.tsx paints its own): the title, the deck, the
 * byline, callouts, whatever else the page shows. One band per line, as tall
 * as the line's words, joined to the line under it, rounded where a corner is
 * out in the open, a little wider than the words.
 *
 * Each band goes inside the element that gives its words their ground (a
 * callout's colour, the page's), over that ground and under the words.
 */

const P = 3;
const R = 4;
type Box = { l: number; t: number; r: number; b: number };

/** The layers painted into, to empty on the next paint. */
const layers = new Map<HTMLElement, HTMLElement>();

/** Bands for boxes: a rounded shape, a little wider than the words. */
function bands(boxes: Box[], into: HTMLElement, offset: { x: number; y: number }) {
  const touching = (a: Box, b: Box) => Math.abs(a.b - b.t) < 1.5 && a.l < b.r && b.l < a.r;
  into.replaceChildren(...boxes.map((a) => {
    const up = boxes.find((b) => b !== a && touching(b, a));
    const down = boxes.find((b) => b !== a && touching(a, b));
    const open = (o: Box | undefined, side: "l" | "r") => !o || (side === "l" ? o.l > a.l + 1 : o.r < a.r - 1);
    const radius = [open(up, "l"), open(up, "r"), open(down, "r"), open(down, "l")].map((x) => (x ? `${R}px` : "0")).join(" ");
    const above = up ? 0 : P, below = down ? 0 : P;
    const el = document.createElement("span");
    el.style.cssText = `position:absolute;left:${a.l - P - offset.x}px;top:${a.t - above - offset.y}px;width:${a.r - a.l + 2 * P}px;height:${a.b - a.t + above + below}px;border-radius:${radius};background:Highlight;`;
    return el;
  }));
}

/** The element giving the words their ground: the nearest with a background of its own, or the page's main. */
const groundOf = (el: Element): HTMLElement => {
  for (let x: HTMLElement | null = el as HTMLElement; x; x = x.parentElement) {
    if (x.tagName === "MAIN") return x;
    const bg = getComputedStyle(x).backgroundColor;
    if (bg && bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg)) return x;
  }
  return document.body;
};

function lineBands(boxes: Box[]): Box[] {
  // One band per line: the boxes whose middles share a line, merged.
  boxes.sort((a, b) => a.t - b.t || a.l - b.l);
  const lines: Box[] = [];
  for (const x of boxes) {
    const mid = (x.t + x.b) / 2;
    const line = lines.find((l) => mid > l.t && mid < l.b);
    if (line) Object.assign(line, { l: Math.min(line.l, x.l), r: Math.max(line.r, x.r), t: Math.min(line.t, x.t), b: Math.max(line.b, x.b) });
    else lines.push({ ...x });
  }
  // Lines of one paragraph joined: the small gap between them split down the middle.
  lines.sort((a, b) => a.t - b.t);
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1]!, b = lines[i]!;
    const gap = b.t - a.b;
    if (gap > 0 && gap < (b.b - b.t) * 0.6 && a.l < b.r && b.l < a.r) a.b = b.t = a.b + gap / 2;
  }
  return lines;
}

/** Tables shown chosen, to put back on the next paint. */
const chosenTables = new Set<HTMLElement>();

/** A cell shown chosen: a rounded tile in the selection's colour, a little in from its edges, under its words. */
function chooseCell(cell: HTMLElement, chosen: (row: number, col: number) => boolean = () => false) {
  cell.dataset.readingChosen = "";
  chosenTables.add(cell);
  if (getComputedStyle(cell).position === "static") cell.style.position = "relative";
  cell.style.isolation = "isolate";
  // The chosen cells one shape: each filling its cell over the table's lines, a white line only
  // between two chosen (drawn by the later cell, which is painted over the earlier), rounded only at the shape's outer corners.
  const row = (cell.parentElement as HTMLTableRowElement).rowIndex, col = (cell as HTMLTableCellElement).cellIndex;
  const up = chosen(row - 1, col), down = chosen(row + 1, col), left = chosen(row, col - 1), right = chosen(row, col + 1);
  const round = (a: boolean, b: boolean) => (a || b ? "0" : "5px");
  const tile = document.createElement("div");
  // Over the lines between cells, not past the table's own edge (its frame would scroll).
  const table = cell.closest("table")!;
  const lastRow = table.rows.length - 1, lastCol = (cell.parentElement as HTMLTableRowElement).cells.length - 1;
  const inset = `${row === 0 ? 0 : -1}px ${col === lastCol ? 0 : -1}px ${row === lastRow ? 0 : -1}px ${col === 0 ? 0 : -1}px`;
  tile.style.cssText = `position:absolute;inset:${inset};background:Highlight;z-index:-1;pointer-events:none;box-sizing:border-box;${left ? "border-left:1px solid #fff;" : ""}${up ? "border-top:1px solid #fff;" : ""}border-radius:${round(up, left)} ${round(up, right)} ${round(down, right)} ${round(down, left)};`;
  cell.prepend(tile);
  layers.set(tile, tile);
}

function paint() {
  for (const layer of layers.values()) layer.remove();
  layers.clear();
  for (const t of chosenTables) delete t.dataset.readingChosen;
  chosenTables.clear();
  const sel = getSelection();
  if (!document.documentElement.hasAttribute("data-reading") || !sel || !sel.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  // Words within one cell are words; a choice across cells, or out of the table, is the table.
  const cellOf = (n: Node) => (n.nodeType === Node.TEXT_NODE ? n.parentElement : (n as Element))?.closest("td, th");
  const oneCell = cellOf(range.startContainer) ?? null;
  // All of one cell's words chosen: that cell, whole, as a choice across cells shows them.
  const wholeCell = !!oneCell && oneCell === cellOf(range.endContainer) && range.toString().trim() === (oneCell.textContent ?? "").trim();
  if (wholeCell) {
    chooseCell(oneCell as HTMLElement);
  }
  const inOneCell = !!oneCell && oneCell === cellOf(range.endContainer);
  // Each chosen piece of text outside the set article: its boxes, by the element giving it its ground.
  const byGround = new Map<HTMLElement, Box[]>();
  const root = range.commonAncestorContainer;
  const walk = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentNode! : root, NodeFilter.SHOW_TEXT);
  for (let n = walk.currentNode as Node | null; n; n = walk.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE || !range.intersectsNode(n) || !n.textContent?.trim()) continue;
    const parent = n.parentElement;
    if (!parent || !parent.closest("main") || parent.closest("[data-flow-stage], .sr-only, [aria-hidden='true']")) continue;
    // A table's words: the whole table is shaded instead (below).
    if (parent.closest("table") && (!inOneCell || wholeCell)) continue;
    const piece = document.createRange();
    piece.selectNodeContents(n);
    if (n === range.startContainer) piece.setStart(n, range.startOffset);
    if (n === range.endContainer) piece.setEnd(n, range.endOffset);
    const ground = groundOf(parent);
    const list = byGround.get(ground) ?? [];
    for (const r of piece.getClientRects()) if (r.width && r.height) list.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    byGround.set(ground, list);
  }
  // A table touched by the choice: chosen whole, as one block in the selection's colour.
  for (const table of document.querySelectorAll<HTMLTableElement>("main table")) {
    if (!range.intersectsNode(table) || inOneCell) continue;
    // From one cell to another of the same table: those cells, whole; out of the table: all of it.
    const tableOf = (n: Node) => (n.nodeType === Node.TEXT_NODE ? n.parentElement : (n as Element))?.closest("table");
    const cells = [...table.querySelectorAll<HTMLElement>("td, th")];
    // Every cell chosen is the table chosen.
    const all = cells.every((c) => range.intersectsNode(c));
    if (!all && tableOf(range.startContainer) === table && tableOf(range.endContainer) === table) {
      const picked = new Set(cells.filter((c) => range.intersectsNode(c)).map((c) => `${(c.parentElement as HTMLTableRowElement).rowIndex},${(c as HTMLTableCellElement).cellIndex}`));
      const chosen = (r: number, c: number) => picked.has(`${r},${c}`);
      for (const cell of cells) if (range.intersectsNode(cell)) chooseCell(cell, chosen);
      continue;
    }
    // Its frame (the rounded box round it) in the selection's colour, its lines and words white.
    const frame = (table.parentElement?.matches("[class*='rounded']") ? table.parentElement : table) as HTMLElement;
    frame.dataset.readingChosen = "";
    chosenTables.add(frame);
  }
  for (const [ground, boxes] of byGround) {
    // Over its ground and under its words: a layer at the back of its own stacking.
    if (getComputedStyle(ground).position === "static") ground.style.position = "relative";
    ground.style.isolation = "isolate";
    const layer = document.createElement("div");
    layer.style.cssText = "position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:visible;";
    ground.prepend(layer);
    layers.set(ground, layer);
    const at = ground.getBoundingClientRect();
    bands(lineBands(boxes), layer, { x: at.left - ground.scrollLeft + ground.clientLeft, y: at.top - ground.scrollTop + ground.clientTop });
  }
}

// Once, for the whole page: its own highlight in reading mode, the browser's taken away there.
if (!(globalThis as { __readingChoice?: boolean }).__readingChoice) {
  (globalThis as { __readingChoice?: boolean }).__readingChoice = true;
  document.head.append(Object.assign(document.createElement("style"), {
    textContent: ":root[data-reading] main ::selection { background: transparent; color: HighlightText; } :not(td, th)[data-reading-chosen] { background: Highlight !important; border-color: Highlight !important; } :is(td, th)[data-reading-chosen] { color: HighlightText !important; } :is(td, th)[data-reading-chosen] * { color: HighlightText !important; } [data-reading-chosen] :is(table, thead, tbody, tr, th, td) { background: transparent !important; color: HighlightText !important; border-color: #fff !important; border-style: solid !important; box-shadow: none !important; } [data-reading-chosen] :is(th, td) { border-width: 1px !important; } [data-reading-chosen] table { border-style: hidden !important; } [data-reading-chosen] tr > :first-child { border-left-color: transparent !important; } [data-reading-chosen] tr > :last-child { border-right-color: transparent !important; } [data-reading-chosen] table > :first-child > tr:first-child > * { border-top-color: transparent !important; } [data-reading-chosen] table > :last-child > tr:last-child > * { border-bottom-color: transparent !important; }",
  }));
  document.addEventListener("selectionchange", paint);
  addEventListener("resize", paint);
}
