/**
 * Highlights as a reader meets them (highlights.ts): outlined while the
 * pointer is on one, and clicked, a small bar beside it — its colour, a
 * comment on its words, and away with it. One for a page screen.
 */

import * as React from "react";
import { Tip } from "@/components/sluurp/tip";
import { addHighlight, chooseColour, COLOURS, highlightAt, recolour, removeHighlight, type Highlight, type HighlightColour } from "@sluurp-plugins/blocks/client/highlights.ts";
import { t } from "@sluurp-plugins/blocks/client/host.tsx";

const CommentIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /></svg>;
const NoteIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z" /><path d="M15 3v4a2 2 0 0 0 2 2h4" /></svg>;
const TrashIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>;
const ChevronIcon = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>;

/** Its lines outlined: one box round each, in the page's own colour when it is the one clicked. */
function outline(layer: HTMLElement, ranges: Range[], chosen: boolean) {
  // One box a line: its words' boxes (each word may be text of its own) joined.
  const lines: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const b of ranges.flatMap((r) => [...r.getClientRects()]).filter((b) => b.width > 0)) {
    const line = lines.find((l) => Math.abs(l.top - b.top) < 3);
    if (line) Object.assign(line, { left: Math.min(line.left, b.left), right: Math.max(line.right, b.right), bottom: Math.max(line.bottom, b.bottom) });
    else lines.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom });
  }
  layer.replaceChildren(...lines.map((l) => {
    const el = document.createElement("span");
    el.style.cssText = `position:fixed;left:${l.left - 2}px;top:${l.top - 1}px;width:${l.right - l.left + 4}px;height:${l.bottom - l.top + 2}px;border:2px solid ${chosen ? "var(--primary)" : "color-mix(in oklab, var(--foreground) 70%, transparent)"};border-radius:3px;pointer-events:none;z-index:40`;
    return el;
  }));
}

/**
 * A note (kept for oneself) or a comment on a highlight's words: the words chosen, as if dragged over, and the card
 * the choice offers opened on them (blocks.tsx listens).
 */
function commentOn(block: string, quote: string, under: DOMRect, kept = false) {
  getSelection()?.removeAllRanges();
  dispatchEvent(new CustomEvent("pages:comment-chosen", { detail: { block, quote, below: under.bottom + 8, left: Math.max(8, Math.min(under.left, innerWidth - 320)), private: kept } }));
}

const BUTTON = "flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground";

/** No colour: on a highlight, none — it goes; on words not yet highlighted, as they were. */
const None = ({ onClick, chosen }: { onClick: () => void; chosen: boolean }) => (
  <Tip label={t("pages.highlight-none")}>
    <button
      type="button"
      aria-label={t("pages.highlight-none")}
      onClick={onClick}
      className={`size-7 rounded-full border-[1.5px] border-dashed border-muted-foreground/60 bg-background ${chosen ? "outline outline-2 outline-offset-2 outline-primary" : ""}`}
    />
  </Tip>
);

/** The colours to choose from, in a row under the bar. */
function Colours({ now, none, choose }: { now?: HighlightColour; none: React.ReactNode; choose: (c: HighlightColour) => void }) {
  return (
    <div className="flex items-center gap-1.5 rounded-full border bg-popover p-1.5 shadow-md">
      {none}
      {(Object.keys(COLOURS) as HighlightColour[]).map((c) => (
        <Tip key={c} label={t(`pages.highlight-${c}`)}>
          <button
            type="button"
            aria-label={t(`pages.highlight-${c}`)}
            className={`size-7 rounded-full ring-1 ring-black/10 ${c === now ? "outline outline-2 outline-offset-2 outline-primary" : ""}`}
            style={{ background: COLOURS[c] }}
            onClick={() => choose(c)}
          />
        </Tip>
      ))}
    </div>
  );
}

export function HighlightLayer({ comments = true }: { comments?: boolean }) {
  const lines = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState<{ h: Highlight; ranges: Range[]; x: number; y: number } | null>(null);
  const [colours, setColours] = React.useState(false);
  // Words chosen in reading mode, which has no menu of its own for them: one button, to highlight them.
  const [choice, setChoice] = React.useState<{ block: string; quote: string; x: number; y: number } | null>(null);
  const opened = React.useRef(open);
  opened.current = open;

  React.useEffect(() => {
    const layer = lines.current!;
    let hovered: Highlight | null = null;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const chose = () => {
      clearTimeout(settle);
      settle = setTimeout(() => {
        const sel = getSelection();
        const reading = document.documentElement.hasAttribute("data-reading");
        const el = sel?.anchorNode?.parentElement?.closest<HTMLElement>("[data-block-text]");
        setColours(false);
        if (!reading || !sel || sel.isCollapsed || !el) return setChoice(null);
        // The layout's hyphens at line ends are not the words': joined again.
        const quote = sel.toString().replace(/(\p{L})-\s+(\p{L})/gu, "$1$2").replace(/\s+/g, " ").trim();
        if (quote.length < 2) return setChoice(null);
        const box = sel.getRangeAt(0).getBoundingClientRect();
        setChoice({ block: el.getAttribute("data-block-text")!, quote, x: Math.max(8, Math.min(box.left, innerWidth - 60)), y: box.bottom + 8 });
      }, 180);
    };
    const move = (e: PointerEvent) => {
      if (opened.current) return;
      const at = highlightAt(e.clientX, e.clientY);
      if (at?.h.id === hovered?.id) return;
      hovered = at?.h ?? null;
      if (at) outline(layer, at.ranges, false);
      else layer.replaceChildren();
    };
    const click = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest?.("[data-highlight-bar]")) return;
      // A click that ended a choice of words is for the words.
      if (getSelection()?.toString()) return;
      const at = highlightAt(e.clientX, e.clientY);
      setColours(false);
      if (!at) {
        setOpen(null);
        layer.replaceChildren();
        return;
      }
      const last = at.ranges[at.ranges.length - 1]!.getClientRects();
      const box = last[last.length - 1]!;
      setOpen({ ...at, x: Math.max(8, Math.min(box.left, innerWidth - 180)), y: box.bottom + 8 });
      outline(layer, at.ranges, true);
    };
    const scroll = () => {
      setOpen(null);
      hovered = null;
      layer.replaceChildren();
    };
    document.addEventListener("selectionchange", chose);
    addEventListener("pointermove", move);
    addEventListener("click", click);
    addEventListener("scroll", scroll, true);
    return () => {
      clearTimeout(settle);
      document.removeEventListener("selectionchange", chose);
      removeEventListener("pointermove", move);
      removeEventListener("click", click);
      removeEventListener("scroll", scroll, true);
    };
  }, []);

  const close = () => {
    setOpen(null);
    lines.current?.replaceChildren();
  };
  return (
    <>
      <div ref={lines} aria-hidden="true" data-highlight-layer="" />
      {choice && (
        // The same bar a highlight has, on words not yet highlighted: no colour until one is chosen.
        <div data-highlight-bar="" data-highlight-layer="" className="fixed z-50 grid justify-items-start gap-1.5 font-[family-name:var(--sans)]" style={{ left: choice.x, top: choice.y }} onPointerDown={(e) => e.preventDefault()}>
          <div className="flex items-center gap-0.5 rounded-full border bg-popover p-1 shadow-md">
            <Tip label={t("pages.highlight")}>
              <button type="button" className={`${BUTTON} w-11 gap-0.5`} aria-label={t("pages.highlight")} onClick={() => setColours(!colours)}>
                <span className="size-4 rounded-full border-[1.5px] border-dashed border-muted-foreground/60" />
                <ChevronIcon />
              </button>
            </Tip>
            {comments && ([true, false] as const).map((kept) => (
              <Tip key={String(kept)} label={t(kept ? "blocks.note-add" : "blocks.note-comment")}>
                <button
                  type="button"
                  className={BUTTON}
                  aria-label={t(kept ? "blocks.note-add" : "blocks.note-comment")}
                  onClick={() => {
                    const sel = getSelection();
                    const box = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : new DOMRect(choice.x, choice.y - 8, 0, 0);
                    setChoice(null);
                    commentOn(choice.block, choice.quote, box, kept);
                  }}
                >{kept ? <NoteIcon /> : <CommentIcon />}</button>
              </Tip>
            ))}
          </div>
          {colours && (
            <Colours
              none={<None chosen onClick={() => { getSelection()?.removeAllRanges(); setColours(false); setChoice(null); }} />}
              choose={(k) => {
                chooseColour(k);
                addHighlight(choice.block, choice.quote);
                getSelection()?.removeAllRanges();
                setColours(false);
                setChoice(null);
              }}
            />
          )}
        </div>
      )}
      {open && (
        <div data-highlight-bar="" data-highlight-layer="" className="fixed z-50 grid justify-items-start gap-1.5 font-[family-name:var(--sans)]" style={{ left: open.x, top: open.y }} onKeyDown={(e) => e.key === "Escape" && close()}>
          <div className="flex items-center gap-0.5 rounded-full border bg-popover p-1 shadow-md">
            <Tip label={t("pages.highlight-colour")}>
              <button type="button" className={`${BUTTON} w-11 gap-0.5`} aria-label={t("pages.highlight-colour")} onClick={() => setColours(!colours)}>
                <span className="size-4 rounded-full ring-1 ring-black/10" style={{ background: COLOURS[open.h.colour] }} />
                <ChevronIcon />
              </button>
            </Tip>
            {comments && ([true, false] as const).map((kept) => (
              <Tip key={String(kept)} label={t(kept ? "blocks.note-add" : "blocks.note-comment")}>
                <button type="button" className={BUTTON} aria-label={t(kept ? "blocks.note-add" : "blocks.note-comment")} onClick={() => { close(); commentOn(open.h.block, open.h.quote, open.ranges[open.ranges.length - 1]!.getBoundingClientRect(), kept); }}>{kept ? <NoteIcon /> : <CommentIcon />}</button>
              </Tip>
            ))}
            <Tip label={t("pages.highlight-remove")}>
              <button type="button" className={BUTTON} aria-label={t("pages.highlight-remove")} onClick={() => { removeHighlight(open.h.id); close(); }}><TrashIcon /></button>
            </Tip>
          </div>
          {colours && (
            <Colours
              now={open.h.colour}
              none={<None chosen={false} onClick={() => { removeHighlight(open.h.id); close(); }} />}
              choose={(c) => {
                recolour(open.h.id, c);
                setColours(false);
                setOpen({ ...open, h: { ...open.h, colour: c } });
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
