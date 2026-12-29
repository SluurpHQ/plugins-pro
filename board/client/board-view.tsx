/**
 * A board on a page: its canvas (board.ts, drawn by hand and live for everybody on the page) and, around it, its
 * toolbars and panels, drawn by React from what the canvas holds.
 */
import * as React from "react";
import { collect } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { BoardItem, BoardLink } from "@sluurp/client";
import { Tip } from "@/components/sluurp/tip";
import { t } from "@sluurp-plugins/blocks/client/host.tsx";
import {
  COLOURS, createBoard, FILLS, ICON, IMAGE_ICON, INKS, MINUTES, SHAPE_ICONS, STAMPS, STICKY, STROKES, TIMER_ICON, WIDTHS,
  type Board, type BoardProps, type Tool,
} from "./board.ts";

export { newBoard } from "./board.ts";

/** Lucide's paths, as the board's icons. */
const Svg = ({ paths }: { paths: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: paths }} />
);

/** The board, its canvas made once and its chrome drawn around it. */
export function BoardView(props: BoardProps) {
  const { block, editable, page, fill } = props;
  const box = React.useRef<HTMLDivElement>(null);
  const [board, setBoard] = React.useState<Board | null>(null);
  // The latest handler, for a canvas made once.
  const onChange = React.useRef(props.onChange);
  onChange.current = props.onChange;
  React.useLayoutEffect(() => {
    const [made, end] = collect(() => createBoard(box.current!, { ...props, onChange: (next) => onChange.current(next) }));
    setBoard(made);
    return end;
  }, [block.id, page, editable]);
  const height = block.board?.height ?? 560;
  return (
    <div ref={box} className="board not-typeset" style={{ height: fill ? "100%" : height }}>
      {board && <Chrome board={board} />}
    </div>
  );
}

function Chrome({ board }: { board: Board }) {
  const [tool] = useSignal(board.tool);
  const [menu, setMenu] = useSignal(board.menu);
  const { editable, page } = board;
  return (
    <>
      {editable && (
        <div className="board-toolbar" role="toolbar" aria-label={t("board.tools")}>
          {(["select", "hand"] as Tool[]).map((id) => <ToolButton key={id} id={id} on={tool === id} board={board} />)}
          <span className="board-sep" />
          {(["sticky", "text", "shape", "section", "connector", "mind", "pen", "eraser", "stamp"] as Tool[]).map((id) => <ToolButton key={id} id={id} on={tool === id} board={board} />)}
          <span className="board-sep" />
          <ToolButton id="laser" on={tool === "laser"} board={board} />
          {page && (
            <Tip label={t("board.image")}>
              <label className="board-tool" aria-label={t("board.image")}>
                <Svg paths={IMAGE_ICON} />
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                  className="sr-only"
                  onChange={(e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    input.value = "";
                    if (file) void board.putPicture(file);
                  }}
                />
              </label>
            </Tip>
          )}
          <Tip label={t("board.timer")}>
            <button type="button" className={`board-tool${menu ? " is-on" : ""}`} aria-label={t("board.timer")} aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <Svg paths={TIMER_ICON} />
            </button>
          </Tip>
        </div>
      )}
      <Ideas board={board} />
      <Style board={board} />
      <Pens board={board} />
      <Stamps board={board} />
      {menu && (
        <div className="board-timer-menu" role="menu" aria-label={t("board.timer")}>
          {MINUTES.map((m) => (
            <button key={m} type="button" role="menuitem" onClick={() => board.startTimer(m)}>{t("board.timer.minutes", { n: m })}</button>
          ))}
        </div>
      )}
      <TimerPanel board={board} />
    </>
  );
}

function ToolButton({ id, on, board }: { id: Tool; on: boolean; board: Board }) {
  return (
    <Tip label={t(`board.tool.${id}`)}>
      <button type="button" className={`board-tool${on ? " is-on" : ""}`} aria-label={t(`board.tool.${id}`)} aria-pressed={on} onClick={() => board.tool.set(id)}>
        <Svg paths={ICON[id]} />
      </button>
    </Tip>
  );
}

const clock = (ms: number) => {
  const all = Math.ceil(ms / 1000);
  return `${Math.floor(all / 60)}:${String(all % 60).padStart(2, "0")}`;
};

/** The timer, in the corner: when it ends, or what was left when it was paused. */
function TimerPanel({ board }: { board: Board }) {
  const [tm] = useSignal(board.timer);
  const [left] = useSignal(board.left);
  if (!tm) return null;
  const running = !!tm.ends;
  return (
    <div className={`board-timer${left <= 0 ? " is-done" : ""}${running ? "" : " is-paused"}`} role="timer" aria-label={t("board.timer")}>
      <span className="board-timer-time" aria-live="off">{clock(left)}</span>
      {board.editable && (
        <>
          <button type="button" aria-label={t("board.timer.more")} onClick={() => board.setTimer(running ? { ends: Math.max(tm.ends!, Date.now()) + 60_000 } : { left: (tm.left ?? 0) + 60_000 })}>+1 min</button>
          <button type="button" aria-label={t(running ? "board.timer.pause" : "board.timer.go")} onClick={() => board.setTimer(running ? { ends: undefined, left } : { ends: Date.now() + (tm.left ?? 0), left: undefined })}>
            <Svg paths={running ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>' : '<path d="M6 4l14 8-14 8z"/>'} />
          </button>
          <button type="button" aria-label={t("board.timer.stop")} onClick={() => board.setTimer(null)}><Svg paths='<rect x="5" y="5" width="14" height="14" rx="2"/>' /></button>
        </>
      )}
    </div>
  );
}

/** The pen's inks and widths, above the toolbar while it is on. */
function Pens({ board }: { board: Board }) {
  const [tool] = useSignal(board.tool);
  const [pen] = useSignal(board.pen);
  const [width] = useSignal(board.penWidth);
  if (!board.editable || tool !== "pen") return null;
  return (
    <div className="board-pens" role="toolbar" aria-label={t("board.tool.pen")}>
      {Object.entries(INKS).map(([name, c]) => (
        <button key={name} type="button" className={`board-swatch${pen === name ? " is-on" : ""}`} style={{ background: c }} aria-label={t(`board.ink.${name}`)} aria-pressed={pen === name} onClick={() => board.pen.set(name)} />
      ))}
      <span className="board-sep" />
      {WIDTHS.map((w) => (
        <button key={w} type="button" className={`board-width${width === w ? " is-on" : ""}`} aria-label={t("board.width", { n: w })} aria-pressed={width === w} onClick={() => board.penWidth.set(w)}>
          <span style={{ height: w }} />
        </button>
      ))}
    </div>
  );
}

/** The stamps to vote with, above the toolbar while the tool is on; and the teacher's "clear". */
function Stamps({ board }: { board: Board }) {
  const [tool] = useSignal(board.tool);
  const [stamp] = useSignal(board.stamp);
  const [items] = useSignal(board.items);
  if (!board.editable || tool !== "stamp") return null;
  const count = items.filter((i) => i.kind === "stamp").length;
  return (
    <div className="board-stamps" role="toolbar" aria-label={t("board.tool.stamp")}>
      {STAMPS.map((e) => (
        <button key={e} type="button" className={stamp === e ? "is-on" : ""} aria-label={e} aria-pressed={stamp === e} onClick={() => board.stamp.set(e)}>{e}</button>
      ))}
      {count > 0 && (
        <>
          <span className="board-sep" />
          <button type="button" className="board-clear" onClick={() => board.commit(board.items.peek().filter((i) => i.kind !== "stamp"))}>{t("board.clear-votes")}</button>
        </>
      )}
    </div>
  );
}

/** A mind map node's ideas, asked of the page's model. Its colour is in the panel. */
function Ideas({ board }: { board: Board }) {
  const [it] = useSignal(board.one);
  const [tool] = useSignal(board.tool);
  const [thinking] = useSignal(board.thinking);
  if (!board.editable || !board.page || !it?.mind || tool !== "select") return null;
  return (
    <div className="board-colours" role="toolbar" aria-label={t("board.ideas")}>
      <button type="button" className="board-ideas" disabled={thinking || !it.text?.trim()} onClick={() => board.ideas(it.id)}>
        <Svg paths='<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>' />
        {t(thinking ? "board.ideas.thinking" : "board.ideas")}
      </button>
    </div>
  );
}

type Thing = Record<string, any>;

/**
 * A bar longer than the board has room for scrolls with no scrollbar: the pointer within 40px of an end moves it
 * that way, faster the nearer it is; faded arrows mark the ends with more past them (`data-more="start end"`).
 */
function Bar({ side, groups }: { side: "top" | "left" | "right"; groups: React.ReactNode[] }) {
  const frame = React.useRef<HTMLDivElement>(null);
  const rolling = React.useRef<{ speed: number } | null>(null);
  const shown = groups.filter(Boolean);
  const across = side === "top";
  const marks = () => {
    const el = frame.current;
    const bar = el?.querySelector<HTMLElement>(":scope > .board-bar-scroll");
    if (!el || !bar) return;
    const wide = bar.scrollWidth > bar.clientWidth + 1;
    const at = wide ? bar.scrollLeft : bar.scrollTop;
    const room = wide ? bar.scrollWidth - bar.clientWidth : bar.scrollHeight - bar.clientHeight;
    const more = [room > 1 && at > 1 ? "start" : "", room > 1 && at < room - 1 ? "end" : ""].filter(Boolean).join(" ");
    if (el.dataset.more !== more) el.dataset.more = more;
  };
  React.useLayoutEffect(() => {
    if (!frame.current) return;
    const watch = new ResizeObserver(marks);
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, [shown.length]);
  if (!shown.length) return null;
  const roll = (e: React.PointerEvent<HTMLDivElement> | null) => {
    const el = frame.current;
    if (!e || !el) return void (rolling.current = null);
    const r = el.getBoundingClientRect();
    const at = across ? e.clientX - r.left : e.clientY - r.top, size = across ? r.width : r.height;
    const speed = at < 40 ? -(40 - at) / 4 : at > size - 40 ? (at - (size - 40)) / 4 : 0;
    const running = rolling.current?.speed;
    rolling.current = speed ? { speed } : null;
    if (!speed || running) return;
    const step = () => {
      if (!rolling.current) return;
      el.querySelector(":scope > .board-bar-scroll")?.scrollBy(across ? { left: rolling.current.speed } : { top: rolling.current.speed });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  return (
    <div ref={frame} className={`board-bar board-bar-${side}`} role="toolbar" aria-label={t("board.style")} aria-orientation={across ? "horizontal" : "vertical"} onPointerMove={roll} onPointerLeave={() => roll(null)}>
      <div className="board-bar-scroll" onScroll={marks}>
        {shown.map((g, k) => (
          <React.Fragment key={k}>
            {k > 0 && <span className="board-sep" />}
            {g}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

/**
 * A number dragged up or down (or stepped with the arrow keys): its icon at rest; pointed at or dragged, the number
 * over a fill that rises with it. What it changes is shown live as it is dragged and kept, one change, once let go.
 */
function Scrub(o: { label: string; icon: string; value: number; min: number; max: number; step: number; unit: string; preview: (n: number) => void; done: (n: number) => void }) {
  const share = (n: number) => `${Math.round(((n - o.min) / (o.max - o.min)) * 100)}%`;
  const clamp = (n: number) => Math.min(o.max, Math.max(o.min, Math.round(n / o.step) * o.step));
  return (
    <button
      type="button"
      className="opt value"
      role="slider"
      aria-label={o.label}
      aria-valuemin={o.min}
      aria-valuemax={o.max}
      aria-valuenow={o.value}
      style={{ "--fill": share(o.value) } as React.CSSProperties}
      onPointerDown={(e) => {
        const el = e.currentTarget, y0 = e.clientY;
        // The whole range over 160px of drag.
        const perPx = (o.max - o.min) / 160;
        try { el.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
        el.classList.add("is-dragging");
        let next = o.value;
        const follow = (m: PointerEvent) => {
          next = clamp(o.value + (y0 - m.clientY) * perPx);
          el.querySelector(".num")!.textContent = `${next}${o.unit}`;
          el.style.setProperty("--fill", share(next));
          o.preview(next);
        };
        el.addEventListener("pointermove", follow);
        el.addEventListener("pointerup", () => {
          el.classList.remove("is-dragging");
          el.removeEventListener("pointermove", follow);
          if (next !== o.value) o.done(next);
        }, { once: true });
      }}
      onKeyDown={(e) => {
        const by = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        o.done(clamp(o.value + by * o.step * (e.shiftKey ? 10 : 1)));
      }}
    >
      <Svg paths={o.icon} />
      <span className="num">{`${o.value}${o.unit}`}</span>
    </button>
  );
}

/**
 * How the chosen things are drawn, as Excalidraw's panel has it, in three bars inside the board so none covers it:
 * what they are along the top (paper, shape, text), their colours down the left, and their lines, opacity and layer
 * down the right. For shapes, pen strokes and connectors, one or many.
 */
function Style({ board }: { board: Board }) {
  const [tool] = useSignal(board.tool);
  const [sel] = useSignal(board.selected);
  const [items] = useSignal(board.items);
  const [links] = useSignal(board.links);
  if (!board.editable || tool !== "select") return null;
  const things = items.filter((i) => sel.has(i.id) && i.kind !== "timer");
  const lines = links.filter((l) => sel.has(l.id) && !l.branch);
  if (!things.length && !lines.length) return null;
  const shapes = things.filter((i) => i.kind === "shape" && !i.mind);
  const inks = things.filter((i) => i.kind === "ink");
  const drawnThings = [...shapes, ...inks];
  const drawn = drawnThings.length + lines.length;
  const papers = things.filter((i) => i.kind === "sticky" || i.kind === "section" || i.mind);
  const stickies = things.filter((i) => i.kind === "sticky");
  const texts = things.filter((i) => i.kind === "sticky" || i.kind === "text" || i.kind === "shape");
  const first: Thing = [...drawnThings, ...lines][0] ?? things[0]!;
  const back = () => board.viewport.focus({ preventScroll: true });
  /** A change to the chosen things and links, one change in all. */
  const change = (item: (i: BoardItem) => BoardItem, link: (l: BoardLink) => BoardLink = (l) => l) => {
    board.change({ items: board.items.peek().map(item), links: board.links.peek().map(link) });
    back();
  };
  /** The same patch to each chosen thing and link that `only` lets through. */
  const set = (patch: Thing, only?: (x: Thing) => boolean) => {
    const ok = (x: Thing) => !only || only(x);
    change(
      (i) => (sel.has(i.id) && things.includes(i) && ok(i) ? { ...i, ...patch } : i),
      (l) => (sel.has(l.id) && lines.includes(l) && ok(l) ? { ...l, ...patch } : l),
    );
  };
  const opt = (key: string, on: boolean, label: string, body: React.ReactNode, onClick: () => void) => (
    <button key={key} type="button" className={`opt${on ? " is-on" : ""}`} aria-label={label} aria-pressed={on} onClick={onClick}>{body}</button>
  );
  const patchOpt = (key: string, on: boolean, label: string, body: React.ReactNode, patch: Thing, only?: (x: Thing) => boolean) => opt(key, on, label, body, () => set(patch, only));
  const isShape = (x: Thing) => x.kind === "shape" && !x.mind;
  const isPaper = (x: Thing) => x.kind === "sticky" || x.kind === "section" || !!x.mind;
  const isText = (x: Thing) => x.kind === "sticky" || x.kind === "text" || x.kind === "shape";
  const notInk = (x: Thing) => x.kind !== "ink";
  const tx = texts[0];
  const alignNow = tx ? tx.align ?? (tx.kind === "shape" ? "center" : "left") : "";
  const valignNow = tx ? tx.valign ?? (tx.kind === "shape" ? "middle" : "top") : "";
  const strokeNow = inks.length && !shapes.length && !lines.length ? first.color ?? "ink" : first.stroke ?? "ink";
  const group = (key: string, label: string, body: React.ReactNode) => <div key={key} className="grp" role="group" aria-label={label}>{body}</div>;
  const wordsOf = (id: string) => board.world.querySelector<HTMLElement>(`[data-id="${id}"] .board-words`);

  const top = [
    // A sticky note is one of the shapes: either becomes the other, its colour and words kept.
    (shapes.length || stickies.length) && group("shape", t("board.style.shape"), (["sticky", "rect", "ellipse", "circle", "diamond", "star", "callout"] as const).map((sh) => {
      const now = stickies.length && !shapes.length ? "sticky" : shapes[0]?.shape ?? "rect";
      return opt(sh, now === sh, t(`board.shape.${sh}`), <Svg paths={sh === "sticky" ? ICON.sticky : SHAPE_ICONS[sh]!} />, () =>
        change((i) => {
          if (!sel.has(i.id) || !(stickies.includes(i) || shapes.includes(i))) return i;
          if (sh === "sticky") return { ...i, kind: "sticky", shape: undefined, color: i.kind === "sticky" ? i.color : i.fill && i.fill in STICKY ? i.fill : "yellow" };
          return i.kind === "sticky" ? { ...i, kind: "shape", shape: sh, fill: i.color ?? "yellow" } : { ...i, shape: sh };
        }),
      );
    })),
    texts.length > 0 && group("text", t("board.style.text"), <>
      <Scrub
        label={t("board.style.text")}
        icon='<path d="M4 20 10 4h4l6 16"/><path d="M7 14h10"/>'
        value={tx!.fontSize ?? 14}
        min={8}
        max={96}
        step={1}
        unit=""
        preview={(n) => { for (const i of texts) wordsOf(i.id)?.style.setProperty("font-size", `${n}px`); }}
        done={(n) => set({ fontSize: n }, isText)}
      />
      {patchOpt("bold", !!tx!.bold, t("board.text.bold"), <Svg paths='<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>' />, { bold: !tx!.bold }, isText)}
      {patchOpt("italic", !!tx!.italic, t("board.text.italic"), <Svg paths='<path d="M19 4h-9"/><path d="M14 20H5"/><path d="M15 4 9 20"/>' />, { italic: !tx!.italic }, isText)}
    </>),
    texts.length > 0 && group("align", t("board.style.text"), <>
      {(["left", "center", "right"] as const).map((a) => patchOpt(a, alignNow === a, t(`board.align.${a}`),
        <Svg paths={a === "left" ? '<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h14"/>' : a === "center" ? '<path d="M4 6h16"/><path d="M7 12h10"/><path d="M5 18h14"/>' : '<path d="M4 6h16"/><path d="M10 12h10"/><path d="M6 18h14"/>'} />, { align: a }, isText))}
      {(["top", "middle", "bottom"] as const).map((a) => patchOpt(a, valignNow === a, t(`board.valign.${a}`),
        <Svg paths={a === "top" ? '<path d="M4 4h16"/><path d="M12 8v12"/><path d="m8 12 4-4 4 4"/>' : a === "middle" ? '<path d="M4 12h16"/><path d="M12 3v5"/><path d="M12 16v5"/>' : '<path d="M4 20h16"/><path d="M12 4v12"/><path d="m8 12 4 4 4-4"/>'} />, { valign: a }, isText))}
    </>),
  ];
  const opacity = first.opacity ?? 100;
  const left = [
    papers.length > 0 && group("paper", t("board.colour"), COLOURS.filter((c) => !papers.some((p) => p.mind) || c !== "gray").map((c) =>
      patchOpt(c, (papers[0]!.color ?? (papers[0]!.kind === "section" ? "purple" : "yellow")) === c, t(`board.colour.${c}`), <span className="dot" style={{ background: STICKY[c] }} />, { color: c }, isPaper))),
    drawn > 0 && group("stroke", t("board.style.stroke"), Object.entries(STROKES).map(([name, c]) =>
      opt(name, strokeNow === name, t(`board.ink.${name}`), <span className="dot hollow" style={{ boxShadow: `inset 0 0 0 2px ${c}` }} />, () =>
        change((i) => (drawnThings.includes(i) ? (i.kind === "ink" ? { ...i, color: name } : { ...i, stroke: name }) : i), (l) => (lines.includes(l) ? { ...l, stroke: name } : l))))),
    drawn > 0 && shapes.length > 0 && group("background", t("board.style.background"), Object.entries(FILLS).map(([name, c]) =>
      patchOpt(name, (shapes[0]!.fill ?? "card") === name, name in STICKY ? t(`board.colour.${name}`) : name === "ink" ? t("board.ink.ink") : t(`board.fill.${name}`),
        <span className={`dot${name === "none" ? " none" : ""}`} style={name === "none" ? undefined : { background: c }} />, { fill: name }, isShape))),
    drawn > 0 && shapes.length > 0 && (shapes[0]!.fill ?? "card") !== "none" && group("fill", t("board.style.fill"), <>
      {patchOpt("hachure", (shapes[0]!.fillStyle ?? "solid") === "hachure", t("board.fill-style.hachure"), <Svg paths='<path d="M4 20 20 4"/><path d="M4 12l8-8"/><path d="M12 20l8-8"/>' />, { fillStyle: "hachure" }, isShape)}
      {patchOpt("cross", shapes[0]!.fillStyle === "cross-hatch", t("board.fill-style.cross"), <Svg paths='<path d="M4 20 20 4"/><path d="M4 4l16 16"/><path d="M4 12l8-8"/><path d="M12 4l8 8"/>' />, { fillStyle: "cross-hatch" }, isShape)}
      {patchOpt("solid", (shapes[0]!.fillStyle ?? "solid") === "solid", t("board.fill-style.solid"), <Svg paths='<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor"/>' />, { fillStyle: "solid" }, isShape)}
    </>),
    group("opacity", t("board.style.opacity"), (
      <Scrub
        label={t("board.style.opacity")}
        icon='<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'
        value={opacity}
        min={10}
        max={100}
        step={5}
        unit="%"
        preview={(n) => { for (const id of sel) board.world.querySelector<HTMLElement>(`[data-id="${id}"]`)?.style.setProperty("opacity", String(n / 100)); }}
        done={(n) => set({ opacity: n })}
      />
    )),
  ];
  const right = [
    drawn > 0 && group("width", t("board.style.width"), [1, 2, 4].map((w) => {
      const on = first.kind === "ink" ? (first.width ?? 4) === w * 2 : (first.strokeWidth ?? 2) === w;
      // A pen stroke's width is its own (twice as thick for the same step); a line's, its stroke's.
      return opt(String(w), on, t("board.width", { n: w }), <span style={{ display: "block", width: 16, height: w + 1, borderRadius: 9, background: "currentColor" }} />, () =>
        change((i) => (drawnThings.includes(i) ? (i.kind === "ink" ? { ...i, width: w * 2 } : { ...i, strokeWidth: w }) : i), (l) => (lines.includes(l) ? { ...l, strokeWidth: w } : l)));
    })),
    drawn > 0 && group("dashes", t("board.style.dashes"), (["solid", "dashed", "dotted"] as const).map((d) => patchOpt(d, (first.strokeStyle ?? "solid") === d, t(`board.dash.${d}`),
      <Svg paths={d === "solid" ? '<path d="M4 12h16"/>' : d === "dashed" ? '<path d="M4 12h4"/><path d="M10 12h4"/><path d="M16 12h4"/>' : '<path d="M4 12h.01"/><path d="M9 12h.01"/><path d="M14 12h.01"/><path d="M19 12h.01"/>'} />,
      { strokeStyle: d }, (x) => !("kind" in x) || drawnThings.includes(x as BoardItem)))),
    (shapes.length > 0 || lines.length > 0) && group("rough", t("board.style.sloppiness"), [0, 1, 2].map((n) => patchOpt(String(n), (first.rough ?? 0) === n, t(`board.rough.${n}`),
      <Svg paths={n === 0 ? '<path d="M4 12h16"/>' : n === 1 ? '<path d="M4 13c3-3 5 2 8-1s5 2 8-1"/>' : '<path d="M4 14c2-5 4 4 6-1s3 4 5-1 3 3 5-1"/>'} />,
      { rough: n }, notInk))),
    shapes.some((i) => ["rect", "callout"].includes(i.shape ?? "rect")) && group("edges", t("board.style.edges"), <>
      {patchOpt("sharp", shapes[0]!.round === false, t("board.edges.sharp"), <Svg paths='<path d="M4 20V4h16"/>' />, { round: false }, isShape)}
      {patchOpt("round", shapes[0]!.round !== false, t("board.edges.round"), <Svg paths='<path d="M4 20v-8a8 8 0 0 1 8-8h8"/>' />, { round: true }, isShape)}
    </>),
    lines.length > 0 && group("arrows", t("board.style.arrows"), (["none", "end", "both"] as const).map((a) => patchOpt(a, (lines[0]!.arrow ?? "end") === a, t(`board.arrow.${a}`),
      <Svg paths={a === "none" ? '<path d="M4 12h16"/>' : a === "end" ? '<path d="M4 12h16"/><path d="m14 6 6 6-6 6"/>' : '<path d="M4 12h16"/><path d="m14 6 6 6-6 6"/><path d="m10 6-6 6 6 6"/>'} />,
      { arrow: a }, (x) => !("kind" in x)))),
    things.length > 0 && group("layers", t("board.style.layers"), <>
      {opt("back", false, t("board.layer.back"), <Svg paths='<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>' />, () =>
        set({ z: Math.min(1, ...board.items.peek().filter((i) => i.z > 0).map((i) => i.z)) - Math.random() * 0.9 }, (x) => "kind" in x))}
      {opt("front", false, t("board.layer.front"), <Svg paths='<rect x="4" y="4" width="12" height="12" rx="2" fill="currentColor"/><path d="M20 8v10a2 2 0 0 1-2 2H8"/>' />, () =>
        set({ z: board.above() }, (x) => "kind" in x))}
    </>),
  ];
  return (
    <>
      <Bar side="top" groups={top} />
      <Bar side="left" groups={left} />
      <Bar side="right" groups={right} />
    </>
  );
}
