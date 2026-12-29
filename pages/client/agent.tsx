/**
 * The agent, beside the page it works on: a field floating at the foot of
 * the page to ask in, and a panel at the right — a sheet from the bottom on
 * a phone — where each request is followed as it runs: the steps as the
 * agent takes them, then what it proposes. Its writer keeps what they
 * want and applies it; one Undo takes all of it back, and each page's
 * words from before stay in its history besides.
 *
 * The model writes nothing: `/api/pages/{id}/agent` streams its steps and
 * answers proposals, and applying them is the ordinary page and record
 * calls, made here, as its writer.
 *
 * An app with bars of its own along the bottom of a phone's screen says how
 * tall they are in `--sluurp-bottom-inset`, and the field floats above them.
 */

import * as React from "react";
import { signal, type Signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { PageDef as Page } from "@sluurp/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { AgentAskField } from "@/components/sluurp/agent-ask-field";
import { AgentSidebar } from "@/components/sluurp/agent-sidebar";
import { Markdown } from "@/components/sluurp/markdown";
import { Tip } from "@/components/sluurp/tip";
import type { Block } from "@sluurp-plugins/blocks/client/blocks.tsx";
import { paletteColour, washOf } from "@sluurp-plugins/blocks/client/palette.ts";
import { complain, displayName, formatDateTime, immersed, me, notify, sluurp, stored, t, whenConfigured } from "@sluurp-plugins/blocks/client/host.tsx";
import { agentBeside, askAgentAbout, closeAgent, openAgent, panelOpen, pending } from "./agent-state.ts";
import { BlockPreview } from "./dialogs.tsx";
import { Svg } from "./icons.tsx";
import { loadPeople, pages, peopleById, since, people } from "./state.ts";
import { Confirm, Menu } from "./ui.tsx";

const GridBlock = React.lazy(() => import("@sluurp-plugins/blocks/client/grid.tsx").then((m) => ({ default: m.GridBlock })));

type Answer = Awaited<ReturnType<typeof sluurp.pages.agent>>;
type Proposal = Answer["proposals"][number];
type Step = Answer["steps"][number];

/** One request and what came of it. */
interface Run {
  id: number;
  prompt: string;
  steps: Signal<Step[]>;
  answer: Signal<Answer | null>;
  error: Signal<string | null>;
  kept: Signal<Set<string>>;
  /** Applied: how to take it back, until it has been. */
  applied: Signal<null | { n: number; undo: (() => Promise<void>) | null; plan?: UndoPlan }>;
  /** Where it is kept on the server. */
  kept_as?: string;
  /** Told the agent once already why its proposal would not go in. */
  retried?: boolean;
  /** Asked before this visit: by whom, and when. */
  author?: string;
  created_at?: string;
  /** Applied, then taken back. */
  undone?: boolean;
  /** When each thing happened: asked, answered, applied, taken back. */
  times: Signal<{ asked?: string; answered?: string; applied?: string; undone?: string }>;
}

/**
 * How what the agent proposes is taken: looked over first, or applied as
 * soon as it has finished — with Undo, as ever. Kept for this person, here.
 */
type Mode = "ask" | "auto";
const readMode = (): Mode => {
  try {
    return localStorage.getItem(stored("agent.mode")) === "auto" ? "auto" : "ask";
  } catch {
    return "ask";
  }
};
const mode = signal<Mode>("ask");
/** Once a second, while something counts down. */
const second = signal(0);
let counting: ReturnType<typeof setInterval> | undefined;
/**
 * "try again in 22 seconds", said when it was: counted down from then, and
 * left out once the wait is over — a run from a quarter of an hour ago
 * does not still ask for 22 seconds.
 */
function waited(message: string, at?: string): string {
  const m = message.match(/;?\s*try again in (\d+) seconds?/i);
  if (!m) return message;
  const left = Math.ceil(Number(m[1]) - (Date.now() - (at ? Date.parse(at) : Date.now())) / 1000);
  second();
  if (left > 0) {
    if (!counting) counting = setInterval(() => second.set(second.peek() + 1), 1000);
    return message.replace(m[0], `${m[0].startsWith(";") ? ";" : ""} try again in ${left} s`);
  }
  return message.replace(m[0], "");
}

/** Once a minute: what says "2 minutes ago" says it again. */
const tick = signal(0);
if (typeof setInterval !== "undefined") setInterval(() => tick.set(tick.peek() + 1), 60_000);
whenConfigured(() => mode.set(readMode()));
const setMode = (m: Mode) => {
  mode.set(m);
  try {
    localStorage.setItem(stored("agent.mode"), m);
  } catch {}
};

/** The pages whose earlier runs have been asked for, this visit. */
const fetched = new Set<string>();

/** A page's earlier runs, from the server, before the ones of this visit. */
async function fetchRuns(page: string) {
  if (fetched.has(page)) return;
  fetched.add(page);
  try {
    const { items } = await sluurp.pages.agentRuns(page);
    const earlier: Run[] = items.map((r) => ({
      id: ++counter,
      prompt: r.prompt,
      steps: signal(r.steps),
      answer: signal(r.error ? null : { run: r.id, summary: r.summary, steps: r.steps, proposals: r.proposals }),
      error: signal(r.error || null),
      kept: signal(new Set<string>(r.applied ? [] : r.proposals.map((x) => x.id))),
      // Applied on an earlier visit: taken back by the plan kept with it.
      applied: signal(r.applied && !r.undone ? { n: r.applied, undo: r.undo ? () => undoPlan(r.undo as UndoPlan) : null, plan: (r.undo as UndoPlan) || undefined } : null),
      kept_as: r.id,
      author: r.author,
      created_at: r.created_at,
      undone: r.undone,
      times: signal({ asked: r.asked || r.created_at, answered: r.created_at, applied: r.applied_at || undefined, undone: r.undone_at || undefined }),
    }));
    const all = runsOf(page);
    const known = new Set(all().map((x) => x.kept_as).filter(Boolean));
    all.set([...earlier.filter((x) => !known.has(x.kept_as)), ...all()]);
  } catch {
    fetched.delete(page);
  }
}

/** Each page's requests, for as long as the app is open. */
const sessions = new Map<string, Signal<Run[]>>();
const runsOf = (page: string) => {
  let runs = sessions.get(page);
  if (!runs) sessions.set(page, (runs = signal<Run[]>([])));
  return runs;
};
let counter = 0;

/** A page's name, whether it is there or one the agent proposed. */
const nameOf = (id: string, proposals: Proposal[]) =>
  pages().find((p) => p.id === id)?.name ?? proposals.find((p) => p.kind === "page" && p.ref === id)?.name ?? id;

/**
 * The kept proposals, applied in order: new pages first — so a page, or
 * words, proposed for a page it made land under the page it became — then
 * words, then rows. Answers how to take them all back.
 */
/**
 * What applying did, as data: kept with the run on the server, so it can
 * be taken back on a later visit too — not only by the one who applied it
 * while the page is still open.
 */
export interface UndoPlan {
  created: string[];
  before: { id: string; blocks: Block[] }[];
  rows: { table: string; id: string }[];
  tables: { page: string; table: string }[];
  changed: { table: string; id: string; before: Record<string, unknown> }[];
  removed: { table: string; id: string; before: Record<string, unknown> }[];
  /** Colours set: each block, and the colour it had — taken back one by one, touching nothing else. */
  colours?: { page: string; block: string; was: string }[];
  /** The words as applying left them: taken back exactly only while they are still so. */
  after?: { id: string; blocks: Block[] }[];
}

/**
 * Whether taking a plan back is exact: its words — if it changed any — are
 * still as it left them. Colours are always exact; they are put back block
 * by block. Otherwise going back is to the page as it was before the run,
 * which takes later changes with it (they are kept in the page's history).
 */
async function stillAsLeft(plan: UndoPlan): Promise<boolean> {
  // Kept before plans said what they left: a whole page to go back to, unchecked.
  if (plan.before.length && !plan.after) return false;
  for (const a of plan.after ?? []) {
    const now = await sluurp.pages.read(a.id).catch(() => null);
    if (!now || JSON.stringify(now.blocks) !== JSON.stringify(a.blocks)) return false;
  }
  return true;
}

/** Take back what a plan says was done: backwards, the last done first undone. */
async function undoPlan(plan: UndoPlan) {
  for (const r of [...plan.removed].reverse()) {
    // With its own id if the server takes it back, so what points at it
    // still does; with a new one otherwise.
    await sluurp.collection(r.table).create({ id: r.id, ...r.before }).catch(() => sluurp.collection(r.table).create(r.before));
  }
  for (const c of [...plan.changed].reverse()) await sluurp.collection(c.table).update(c.id, c.before);
  for (const r of [...plan.rows].reverse()) await sluurp.collection(r.table).delete(r.id).catch(() => {});
  for (const b of [...plan.before].reverse()) await sluurp.pages.update(b.id, { blocks: b.blocks, checkpoint: true });
  // Colours, block by block, on the page as it is now: later changes stay.
  const byPage = new Map<string, Map<string, string>>();
  for (const c of plan.colours ?? []) {
    if (!byPage.has(c.page)) byPage.set(c.page, new Map());
    byPage.get(c.page)!.set(c.block, c.was);
  }
  for (const [page, was] of byPage) {
    const now = await sluurp.pages.read(page);
    const blocks = (now.blocks as Block[]).map((b) => (was.has(b.id) ? { ...b, color: was.get(b.id) || undefined } : b));
    await sluurp.pages.update(page, { blocks, checkpoint: true });
  }
  for (const x of [...plan.tables].reverse()) await sluurp.pages.removeTable(x.page, x.table).catch(() => {});
  for (const id of [...plan.created].reverse()) await sluurp.pages.remove(id).catch(() => {});
}

async function apply(kept: Proposal[]): Promise<{ undo: () => Promise<void>; plan: UndoPlan }> {
  const made = new Map<string, string>();
  const plan: UndoPlan = { created: [], before: [], rows: [], tables: [], changed: [], removed: [], colours: [], after: [] };
  const { created, before, rows, tables, changed, removed } = plan;
  const real = (id: string) => made.get(id) ?? id;
  const undo = () => undoPlan(plan);
  try {
    for (const p of kept.filter((x) => x.kind === "page")) {
      const page = await sluurp.pages.create({ name: p.name!, description: p.description ?? "" });
      made.set(p.ref!, page.id);
      created.push(page.id);
      if (p.blocks?.length) await sluurp.pages.update(page.id, { blocks: p.blocks as Block[] });
    }
    for (const p of kept.filter((x) => x.kind === "table")) {
      const id = real(p.page!);
      const table = await sluurp.pages.addTable(id, p.fields ?? []);
      tables.push({ page: id, table: table.collection });
      // Its block, where a table is put: at the end of the page's words.
      const now = await sluurp.pages.read(id);
      await sluurp.pages.update(id, { blocks: [...(now.blocks as Block[]), { id: `t${Date.now().toString(36)}`, type: "table", table: table.collection } as Block] });
      for (const values of p.rows ?? []) {
        const row = await sluurp.collection(table.collection).create(values);
        rows.push({ table: table.collection, id: row.id });
      }
    }
    // Blocks taken off a page: found by their ids as the page is now, so
    // what was written meanwhile stays.
    for (const p of kept.filter((x) => x.kind === "cut")) {
      const id = real(p.page!);
      const now = await sluurp.pages.read(id);
      const list = now.blocks as Block[];
      const a = list.findIndex((b) => b.id === p.from);
      const z = list.findIndex((b) => b.id === p.to);
      if (a < 0 || z < a) throw new Error(t("pages.agent-part-gone"));
      before.push({ id, blocks: list });
      const saved = await sluurp.pages.update(id, { blocks: [...list.slice(0, a), ...list.slice(z + 1)], checkpoint: true });
      const left = plan.after!.find((x) => x.id === id);
      if (left) left.blocks = saved.blocks as Block[];
      else plan.after!.push({ id, blocks: saved.blocks as Block[] });
    }
    for (const p of kept.filter((x) => x.kind === "text")) {
      const id = real(p.page!);
      const now = await sluurp.pages.read(id);
      const fresh = !created.includes(id);
      if (fresh) before.push({ id, blocks: now.blocks as Block[] });
      let blocks = p.blocks as Block[];
      if (p.mode === "append") blocks = [...(now.blocks as Block[]), ...blocks];
      else if (p.mode === "part") {
        // Only its stretch: found by its ids, as the page is now.
        const list = now.blocks as Block[];
        const a = list.findIndex((b) => b.id === p.from);
        const z = list.findIndex((b) => b.id === p.to);
        if (a < 0 || z < a) throw new Error(t("pages.agent-part-gone"));
        blocks = [...list.slice(0, a), ...blocks, ...list.slice(z + 1)];
      } else {
        // Its tables and HTML stay where they stood among its words.
        const whole = [...blocks];
        (now.blocks as Block[]).forEach((b, at) => {
          if (b.type === "table" || b.type === "html") whole.splice(Math.min(at, whole.length), 0, b);
        });
        blocks = whole;
      }
      const saved = await sluurp.pages.update(id, { blocks, ...(fresh ? { checkpoint: true } : {}) });
      const left = plan.after!.find((a) => a.id === id);
      if (left) left.blocks = saved.blocks as Block[];
      else plan.after!.push({ id, blocks: saved.blocks as Block[] });
    }
    // Colours: into each page's blocks as they are now, what they had kept to go back to.
    for (const p of kept.filter((x) => x.kind === "colours")) {
      const id = real(p.page!);
      const now = await sluurp.pages.read(id);
      for (const c of p.changes ?? []) {
        const b = (now.blocks as Block[]).find((x) => x.id === c.block);
        if (b) plan.colours!.push({ page: id, block: c.block, was: b.color ?? "" });
      }
      const by = new Map((p.changes ?? []).map((c) => [c.block, c.colour]));
      const blocks = (now.blocks as Block[]).map((b) => (by.has(b.id) ? { ...b, color: by.get(b.id) || undefined } : b));
      await sluurp.pages.update(id, { blocks, checkpoint: true });
    }
    for (const p of kept.filter((x) => x.kind === "row_changes")) {
      for (const u of p.update ?? []) {
        await sluurp.collection(p.table!).update(u.id, u.values);
        changed.push({ table: p.table!, id: u.id, before: u.before });
      }
      for (const d of p.delete ?? []) {
        await sluurp.collection(p.table!).delete(d.id);
        removed.push({ table: p.table!, id: d.id, before: d.before });
      }
    }
    for (const p of kept.filter((x) => x.kind === "rows")) {
      for (const values of p.rows ?? []) {
        const row = await sluurp.collection(p.table!).create(values);
        rows.push({ table: p.table!, id: row.id });
      }
    }
  } catch (error) {
    // Half applied is worse than not at all: what was done is undone.
    await undo().catch(() => {});
    throw error;
  }
  return { undo, plan };
}

// Whether it is open, and what the page hands it: apart, so the page asks without loading this (see agent-state.ts).
export { agentBeside, askAgentAbout, closeAgent, openAgent };

/** What went wrong, in words fit to send back to a model: the server's message, with anything of the inside taken out. */
const tellable = (error: unknown): string => {
  const raw = String((error as { message?: string })?.message ?? error ?? "");
  const clean = raw
    // Addresses, a machine's paths, and any run long enough to be a key.
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[A-Za-z]:\\[^\s"']+/g, "")
    .replace(/(?:\/[\w.-]+){2,}/g, "")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "")
    // Whatever a database or a stack has to say for itself.
    .replace(/\b(?:sql|query|stack|trace|panicked)\b.*/is, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.slice(0, 300);
};

const toggled = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/** A moment as people say it — "2 minutes ago" — and exactly, on hover; kept current as time passes. */
function When({ at }: { at: string | undefined }) {
  useSignal(tick);
  if (!at) return null;
  return <Tip label={formatDateTime(at)}><span className="cursor-default">{since(at)}</span></Tip>;
}

/** One thing the agent did: a tick, a cross. */
const StepLine = ({ s }: { s: Step }) => (
  <li className="flex items-start gap-2">
    <span className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full [&_svg]:size-2.5 ${s.ok ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-destructive/15 text-destructive"}`}>
      {s.ok ? ICON.check() : ICON.close()}
    </span>
    <span className={`min-w-0 break-words ${s.ok ? "" : "text-destructive"}`}>{t(`pages.agent-step-${s.tool}`, { about: s.about })}</span>
  </li>
);

/** What the agent did, folded to a line once it is done; while it works, a pulse. */
function Activity({ run }: { run: Run }) {
  const [steps] = useSignal(run.steps);
  const [answer] = useSignal(run.answer);
  const [error] = useSignal(run.error);
  const [open, setOpen] = React.useState(false);
  const done = !!answer || !!error;
  if (!done) {
    return (
      <ul className="grid gap-1.5 rounded-lg border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
        {steps.map((s, i) => <StepLine key={i} s={s} />)}
        <li className="flex items-center gap-2">
          <span className="flex size-4 shrink-0 items-center justify-center"><span className="size-2 animate-pulse rounded-full bg-primary" /></span>
          <span>{steps.length ? t("pages.agent-thinking") : t("pages.agent-working")}</span>
        </li>
      </ul>
    );
  }
  if (!steps.length) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border text-xs text-muted-foreground">
      <CollapsibleTrigger render={<button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:text-foreground" />}>
        <span className="flex [&_svg]:size-3.5">{ICON.tools()}</span>
        <span className="flex-1">{t(steps.length === 1 ? "pages.agent-steps-one" : "pages.agent-steps", { n: steps.length })}</span>
        <span className={`flex transition-transform [&_svg]:size-3.5 ${open ? "rotate-90" : ""}`}>{ICON.chevron()}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="grid gap-1.5 border-t px-3 py-2.5">{steps.map((s, i) => <StepLine key={i} s={s} />)}</ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

const KIND: Record<string, string> = { page: "pages.agent-kind-page", text: "pages.agent-kind-text", cut: "pages.agent-kind-cut", table: "pages.agent-kind-table", row_changes: "pages.agent-kind-rows", rows: "pages.agent-kind-rows", colours: "pages.agent-kind-colours" };

/** A proposal: kept or let go with its box, its kind, why, and what it would write. */
function Card({ run, p, all }: { run: Run; p: Proposal; all: Proposal[] }) {
  const [kept, setKept] = useSignal(run.kept);
  const [applied] = useSignal(run.applied);
  const [opened, setOpened] = React.useState(false);
  useSignal(pages);
  const where = nameOf(p.page ?? "", all);
  const title =
    p.kind === "page"
      ? t("pages.agent-new-page-plain", { name: p.name ?? "" })
      : p.kind === "cut"
        ? t((p.removed ?? []).length === 1 ? "pages.agent-cut-one" : "pages.agent-cut", { page: where, n: (p.removed ?? []).length })
        : p.kind === "text"
          ? t(p.mode === "append" ? "pages.agent-append" : p.mode === "part" ? "pages.agent-part" : "pages.agent-replace", { page: where, n: (p.replaced ?? []).length })
          : p.kind === "table"
            ? t("pages.agent-table", { page: where, columns: (p.fields ?? []).map((f) => f.name).join(", ") })
            : p.kind === "colours"
              ? t((p.changes?.length ?? 0) === 1 ? "pages.agent-colours-one" : "pages.agent-colours", { n: p.changes?.length ?? 0, page: where })
              : p.kind === "row_changes"
                ? t("pages.agent-row-changes", { page: p.page_name ?? "", changed: p.update?.length ?? 0, removed: p.delete?.length ?? 0 })
                : t("pages.agent-rows", { n: p.rows?.length ?? 0, page: p.page_name ?? "" });
  const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const blocks = (p.blocks ?? []) as Block[];
  const replaced = [...((p.replaced ?? []) as Block[]), ...((p.removed ?? []) as Block[])];
  const preview = (b: Block, i: number) =>
    b.type === "grid"
      ? <div key={i} className="max-h-72 overflow-y-auto rounded-lg"><React.Suspense fallback={null}><GridBlock text={b.text ?? ""} editable={false} onChange={() => {}} /></React.Suspense></div>
      : b.type === "html"
        ? <iframe key={i} sandbox="" srcDoc={b.text ?? ""} title={t("pages.agent-kind-html")} className="pointer-events-none h-40 w-full rounded-md border bg-white" />
        : <BlockPreview key={i} b={b as { type: string; text?: string }} />;
  return (
    <div className={`overflow-hidden rounded-xl border bg-card shadow-xs transition-opacity ${kept.has(p.id) ? "" : "opacity-55"}`}>
      <label className="flex items-start gap-3 p-3">
        <span className="pt-0.5">
          <Checkbox checked={kept.has(p.id)} disabled={!!applied} onCheckedChange={() => setKept(toggled(kept, p.id))} aria-label={title} />
        </span>
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex items-start gap-2">
            <span className="min-w-0 flex-1 text-sm font-medium leading-snug">{title}</span>
            <Badge variant="secondary" className="shrink-0 font-normal">
              {t(blocks.some((b) => b.type === "html") ? "pages.agent-kind-html" : blocks.length && blocks.every((b) => b.type === "chart") ? "pages.agent-kind-chart" : KIND[p.kind] ?? "pages.agent-kind-text")}
            </Badge>
          </span>
          {p.why && <span className="text-xs leading-relaxed text-muted-foreground">{p.why}</span>}
        </span>
      </label>
      {replaced.length > 0 && (
        <div className="grid gap-1.5 border-t bg-red-500/5 px-3 py-2.5 text-sm text-muted-foreground line-through decoration-red-500/40">
          {replaced.slice(0, 3).map((b, i) => <p key={i} className="truncate">{blockPreviewText(b)}</p>)}
          {replaced.length > 3 && <p className="text-xs no-underline">{t("pages.agent-more", { n: replaced.length - 3 })}</p>}
        </div>
      )}
      {blocks.length > 0 && (
        <div className="grid gap-2 border-t bg-muted/30 px-3 py-3 text-sm">
          {(opened ? blocks : blocks.slice(0, 3)).map(preview)}
          {blocks.length > 3 && (
            <Button variant="ghost" size="sm" className="h-7 justify-self-start px-2 text-xs" onClick={() => setOpened(!opened)}>
              {opened ? t("pages.agent-less") : t("pages.agent-more", { n: blocks.length - 3 })}
            </Button>
          )}
        </div>
      )}
      {p.kind === "colours" && (
        <ul className="grid gap-1.5 border-t bg-muted/30 px-3 py-3 text-sm">
          {(p.changes ?? []).map((c, i) => {
            const colour = paletteColour(c.colour);
            return (
              <li key={i} className="flex items-center gap-2.5">
                <span className="relative size-5 shrink-0 rounded-md border" style={colour ? { background: washOf(colour, 55) } : undefined}>
                  {!colour && <span className="absolute inset-0 flex items-center justify-center text-[0.625rem] text-muted-foreground">∅</span>}
                </span>
                <span className="min-w-0 flex-1 truncate rounded px-1.5 py-0.5" style={colour ? { background: washOf(colour, 16) } : undefined}>{c.text || "—"}</span>
              </li>
            );
          })}
        </ul>
      )}
      {p.kind === "row_changes" && (
        <ul className="grid gap-1.5 border-t bg-muted/30 px-3 py-3 text-sm">
          {(p.update ?? []).slice(0, 12).map((u, i) => (
            <li key={`u${i}`} className="grid gap-0.5">
              {Object.entries(u.values).map(([k, v]) => (
                <span key={k} className="[overflow-wrap:anywhere]">
                  <span className="text-muted-foreground">{k}: </span>
                  <span className="line-through opacity-60">{shown(u.before[k])}</span> → <span className="font-medium">{shown(v)}</span>
                </span>
              ))}
            </li>
          ))}
          {(p.delete ?? []).slice(0, 12).map((d, i) => (
            <li key={`d${i}`} className="truncate text-destructive line-through">{Object.values(d.before).map(shown).filter((x) => x !== "—").join(" · ")}</li>
          ))}
        </ul>
      )}
      {p.rows?.length ? (
        <div className="overflow-x-auto border-t bg-muted/30">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                {Object.keys(p.rows[0]!).map((k) => <th key={k} className="whitespace-nowrap px-3 py-2 font-medium">{(p.fields ?? []).find((f) => f.name === k)?.name ?? k}</th>)}
              </tr>
            </thead>
            <tbody>
              {p.rows.slice(0, 8).map((r, i) => (
                <tr key={i} className="border-t border-border/60">
                  {Object.values(r).map((v, j) => <td key={j} className="max-w-40 truncate px-3 py-1.5">{shown(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

type Agent_ = ReturnType<typeof makeAgent>;

/** One request and what came of it: the ask, what was done, what is said and proposed. */
function RunView({ agent, run }: { agent: Agent_; run: Run }) {
  useSignal(people);
  const [answer] = useSignal(run.answer);
  const [error] = useSignal(run.error);
  const [times] = useSignal(run.times);
  const [applied] = useSignal(run.applied);
  const [kept] = useSignal(run.kept);
  const [busy] = useSignal(agent.busy);
  useSignal(second);
  const who = run.author ? (run.author === me()?.id ? t("pages.agent-you") : displayName(peopleById(run.author)) || "—") : t("pages.agent-you");
  return (
    <section className="grid gap-3">
      {/* The ask: the person's words, right, as in any conversation. */}
      <div className="grid gap-1" style={{ justifyItems: "end" }}>
        <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-tr-md bg-muted px-3.5 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {run.prompt.length > 600 ? `${run.prompt.slice(0, 600)}…` : run.prompt}
        </div>
        <span className="px-1 text-[0.6875rem] text-muted-foreground">
          {run.author && run.author !== me()?.id && `${who} · `}
          <When at={times.asked} />
        </span>
      </div>
      {/* The answer: what it did, what it says, what it proposes. */}
      <div className="grid min-w-0 content-start gap-3">
        <Activity run={run} />
        {error && (
          // As the panel's other cards: a sentence a person can use, what the service said under it, small, and a way to ask again.
          <div role="alert" className="grid gap-2 rounded-xl border bg-card px-3 py-2.5 text-sm shadow-xs">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex text-destructive [&_svg]:size-4">{ICON.alert()}</span>
              <span className="min-w-0 flex-1 font-medium">{t(errorKind(error))}</span>
            </div>
            <p className="line-clamp-3 pl-6 text-xs text-muted-foreground [overflow-wrap:anywhere]">{waited(error.replace(/^the model:\s*/i, ""), times.answered)}</p>
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="h-7" disabled={busy} onClick={() => void agent.ask(run.prompt)}>{ICON.undo()}{t("pages.agent-retry")}</Button>
            </div>
          </div>
        )}
        {answer?.summary && <Markdown text={answer.summary} className="text-sm leading-relaxed" />}
        {(answer || error) && (
          <span className="-mt-1.5 text-[0.6875rem] text-muted-foreground">
            <When at={times.answered} />
            {times.undone && !applied && <span>{" · "}{t("pages.agent-undone")}{" "}<When at={times.undone} /></span>}
          </span>
        )}
        {answer && !answer.proposals.length && <p className="text-sm text-muted-foreground">{t("pages.agent-nothing")}</p>}
        {answer && answer.proposals.length > 0 && (
          <div className="grid gap-2.5">
            {answer.proposals.map((p) => <Card key={p.id} run={run} p={p} all={answer.proposals} />)}
            {applied ? (
              <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                <span className="flex text-emerald-600 dark:text-emerald-400 [&_svg]:size-3.5">{ICON.check()}</span>
                <span>{t("pages.agent-applied-short", { n: applied.n })}</span>
                {times.applied && <span aria-hidden="true">·</span>}
                <When at={times.applied} />
                {applied.undo && (
                  <button type="button" className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-foreground/70 hover:bg-accent hover:text-foreground [&_svg]:size-3.5" onClick={() => void agent.undoRun(run)}>
                    {ICON.undo()}
                    {t(agent.undoesLater(run) ? "pages.agent-back-before" : "pages.agent-undo")}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 px-1">
                <span className="flex-1 text-xs text-muted-foreground">{t("pages.agent-chosen", { n: kept.size, of: answer.proposals.length })}</span>
                <Button size="sm" disabled={busy || !kept.size} onClick={() => void agent.applyRun(run)}>{ICON.check()}{t("pages.agent-apply", { n: kept.size })}</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** What one might ask, on a page not yet asked about. */
const IDEAS = ["pages.agent-idea-summary", "pages.agent-idea-table", "pages.agent-idea-quiz", "pages.agent-idea-simpler"];
function Welcome({ agent }: { agent: Agent_ }) {
  return (
    <div className="grid content-start justify-items-center gap-4 px-2 pt-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary [&_svg]:size-6">{ICON.sparkles()}</span>
      <div className="grid gap-1.5">
        <h3 className="font-semibold">{t("pages.agent-welcome")}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("pages.agent-about")}</p>
      </div>
      <div className="grid w-full gap-2">
        {IDEAS.map((k) => (
          <Button key={k} variant="outline" className="h-auto justify-start whitespace-normal py-2 text-left font-normal" onClick={() => agent.draft.set(t(k))}>
            <span className="flex text-primary [&_svg]:size-3.5">{ICON.sparkles()}</span>
            {t(k)}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** The panel's field: the request, sent with Enter, and how what is proposed is taken. */
function Composer({ agent }: { agent: Agent_ }) {
  const [draft, setDraft] = useSignal(agent.draft);
  const [busy] = useSignal(agent.busy);
  const [now] = useSignal(mode);
  const field = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);
  return (
    <form className="grid gap-1.5" onSubmit={(e) => { e.preventDefault(); void agent.ask(draft); }}>
      <div className="flex items-end gap-2 rounded-[1.25rem] border-2 border-primary/45 bg-background py-1.5 pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-ring/40" style={{ boxShadow: "0 3px 10px -2px rgb(0 0 0 / 0.12), 0 1px 3px rgb(0 0 0 / 0.06)" }}>
        <Textarea
          ref={field}
          value={draft}
          rows={1}
          maxLength={8000}
          autoFocus
          placeholder={t("pages.agent-placeholder-short")}
          aria-label={t("pages.agent")}
          className="max-h-40 min-h-8 resize-none border-0 bg-transparent px-0 py-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter is a new line, as in any chat.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void agent.ask(draft);
            }
          }}
        />
        <Button type="submit" size="icon" className="size-8 shrink-0 rounded-full" aria-label={t("pages.agent-send")} disabled={busy || !draft.trim()}>{ICON.send()}</Button>
      </div>
      <div className="flex items-center gap-2 px-1">
        <Menu
          side="top"
          trigger={
            <button type="button" className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[0.6875rem] font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
              {now === "auto" ? ICON.bolt() : ICON.hand()}
              {t(now === "auto" ? "pages.agent-mode-auto" : "pages.agent-mode-ask")}
              {ICON.chevronDown()}
            </button>
          }
          items={[
            { heading: true, label: t("pages.agent-mode") },
            { label: t("pages.agent-mode-ask"), checked: now === "ask", onSelect: () => setMode("ask") },
            { label: t("pages.agent-mode-auto"), checked: now === "auto", onSelect: () => setMode("auto") },
          ]}
        />
        <span className="ml-auto hidden text-[0.6875rem] text-muted-foreground sm:block">{t("pages.agent-keys")}</span>
      </div>
    </form>
  );
}

/** What the agent of a page is and does, made once for it. */
function makeAgent(page: () => Page | null, onApplied: () => void) {
  const draft = signal("");
  const busy = signal(false);
  const list = { current: null as HTMLElement | null };
  const toEnd = () => requestAnimationFrame(() => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }));
  const runs = () => {
    const p = page();
    return p ? runsOf(p.id)() : [];
  };
  const ask = async (text: string) => {
    const p = page();
    const prompt = text.trim();
    if (!p || !prompt || busy.peek()) return;
    const run: Run = {
      id: ++counter,
      prompt,
      steps: signal<Step[]>([]),
      answer: signal<Answer | null>(null),
      error: signal<string | null>(null),
      kept: signal<Set<string>>(new Set()),
      applied: signal<Run["applied"] extends Signal<infer T> ? T : never>(null),
      times: signal({ asked: new Date().toISOString() }),
    };
    const all = runsOf(p.id);
    all.set([...all.peek(), run]);
    draft.set("");
    panelOpen.set(true);
    busy.set(true);
    toEnd();
    try {
      const got = await sluurp.pages.agent(p.id, prompt, {
        onStep: (step) => {
          run.steps.set([...run.steps.peek(), step]);
          toEnd();
        },
      });
      run.steps.set(got.steps);
      run.times.set({ ...run.times.peek(), answered: new Date().toISOString() });
      run.answer.set(got);
      run.kept_as = got.run;
      run.kept.set(new Set(got.proposals.map((x) => x.id)));
      // Applied as soon as it is done, in that mode: Undo stays in the toast and on the run.
      if (mode.peek() === "auto" && got.proposals.length) {
        busy.set(false);
        await applyRun(run);
      }
    } catch (error) {
      run.error.set(String((error as { message?: string })?.message ?? error));
      run.times.set({ ...run.times.peek(), answered: new Date().toISOString() });
    } finally {
      busy.set(false);
      toEnd();
    }
  };
  /** Asked once, after a proposal would not go in: the agent hears why and tries again. */
  const tellAgent = (run: Run, error: unknown) => {
    const said = tellable(error);
    if (!said || run.retried) return;
    run.retried = true;
    void ask(t("pages.agent-retry-prompt", { error: said }));
  };
  const applyRun = async (run: Run) => {
    const a = run.answer.peek();
    if (!a) return;
    const chosen = a.proposals.filter((x) => run.kept.peek().has(x.id));
    busy.set(true);
    try {
      const { undo, plan } = await apply(chosen);
      run.applied.set({ n: chosen.length, undo, plan });
      run.times.set({ ...run.times.peek(), applied: new Date().toISOString(), undone: undefined });
      const p = page();
      if (p && run.kept_as) sluurp.pages.markAgentRun(p.id, run.kept_as, { applied: chosen.length, undo: plan }).catch(() => {});
      onApplied();
      notify(t("pages.agent-applied", { n: chosen.length }), { undo: () => void undoRun(run) });
    } catch (error) {
      complain(error);
      // The agent is told what would not go in, so its next try is a better one.
      tellAgent(run, error);
    } finally {
      busy.set(false);
    }
  };
  /** Whether taking a run back would take later runs' words with it: it changed words, and a later applied run did too. */
  const undoesLater = (run: Run) => {
    const plan = run.applied.peek()?.plan;
    if (!plan?.after?.length && !plan?.before?.length) return false;
    const all = runs();
    return all.slice(all.indexOf(run) + 1).some((later) => {
      const p = later.applied.peek()?.plan;
      return !!(p?.after?.length || p?.before?.length);
    });
  };
  /** A run whose Undo would take later changes with it, waiting for a yes. */
  const confirming = signal<Run | null>(null);
  const undoRun = async (run: Run, sure = false) => {
    const done = run.applied.peek();
    if (!done?.undo) return;
    if (!sure && done.plan && !(await stillAsLeft(done.plan))) {
      confirming.set(run);
      return;
    }
    const undo = done.undo;
    run.applied.set({ n: done.n, undo: null, plan: done.plan });
    undo()
      .then(() => {
        run.applied.set(null);
        run.undone = true;
        run.times.set({ ...run.times.peek(), undone: new Date().toISOString() });
        const p = page();
        if (p && run.kept_as) sluurp.pages.markAgentRun(p.id, run.kept_as, { undone: true }).catch(() => {});
        onApplied();
      })
      .catch(complain);
  };
  return { draft, busy, list, toEnd, runs, ask, applyRun, undoesLater, undoRun, confirming };
}

/** The panel's body: the requests and their answers, and the field to ask in. */
function Body({ agent, page }: { agent: Agent_; page: () => Page | null }) {
  const [runs] = useSignal(() => {
    const p = page();
    return p ? runsOf(p.id)() : [];
  });
  const [confirming, setConfirming] = useSignal(agent.confirming);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Confirm
        open={!!confirming}
        onOpenChange={(on) => !on && setConfirming(null)}
        title={t("pages.agent-back-title")}
        description={t("pages.agent-back-about")}
        action={t("pages.agent-back-before")}
        destructive
        onAction={() => {
          const run = agent.confirming.peek();
          setConfirming(null);
          if (run) void agent.undoRun(run, true);
        }}
      />
      <div ref={(el) => void (agent.list.current = el)} className="grid min-h-0 flex-1 content-start gap-7 overflow-y-auto px-4 py-5">
        {runs.length ? runs.map((run) => <RunView key={run.id} agent={agent} run={run} />) : <Welcome agent={agent} />}
      </div>
      <div className="border-t bg-muted/20 p-3"><Composer agent={agent} /></div>
    </div>
  );
}

/**
 * The agent for a page: the field at its foot and the panel. Given the page
 * and what to do once something is applied — draw the page anew.
 */
export function Agent({ page, onApplied }: { page: () => Page | null; onApplied: () => void }) {
  const done = React.useRef(onApplied);
  done.current = onApplied;
  const [agent] = React.useState(() => makeAgent(page, () => done.current()));
  const [open, setOpen] = useSignal(panelOpen);
  const [draft, setDraft] = useSignal(agent.draft);
  const [waiting] = useSignal(pending);
  const [p] = useSignal(page);
  const [reading] = useSignal(immersed);
  const [count] = useSignal(agent.runs);
  const [column, setColumn] = React.useState<{ left: number; width: number } | null>(null);
  const mark = React.useRef<HTMLDivElement>(null);
  // Taken by the agent of the page on screen: words handed to it from the page.
  React.useEffect(() => {
    if (waiting === null) return;
    agent.draft.set(waiting);
    pending.set(null);
  }, [waiting]);
  // The page's earlier runs are fetched with it — once a visit — so the field offers them and the panel is one click away.
  React.useEffect(() => {
    // Not while the page is read alone: the field is not there to offer them.
    if (!p || !p.may.edit || reading) return;
    void fetchRuns(p.id).then(() => (panelOpen.peek() ? agent.toEnd() : undefined));
  }, [p?.id, reading]);
  // Opened, the panel also wants the people who asked.
  React.useEffect(() => {
    if (open && p?.may.edit) void loadPeople();
  }, [open]);
  // The field floats at the foot of the window, over the page's own column — measured from a mark in it, as the
  // window, the sidebar or the page change width — however short or long the page is.
  React.useLayoutEffect(() => {
    const el = mark.current;
    if (!el?.parentElement) return;
    const measure = () => {
      const box = el.parentElement?.getBoundingClientRect();
      if (box && box.width) setColumn({ left: box.left, width: box.width });
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el.parentElement);
    measure();
    addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      removeEventListener("resize", measure);
      // Left, the page's panel goes with it.
      panelOpen.set(false);
    };
  }, []);
  return (
    <>
      <div ref={mark} className="h-16" aria-hidden="true" />
      {/* The field at the foot of the page, until the panel is open. */}
      {!open && column && (
        <div className="pointer-events-none fixed bottom-[calc(var(--sluurp-bottom-inset,0px)+2rem)] z-20 flex justify-center px-2" style={{ left: column.left, width: column.width }}>
          <AgentAskField
            className="pointer-events-auto"
            value={draft}
            onValueChange={setDraft}
            placeholder={t("pages.agent-placeholder-short")}
            label={t("pages.agent")}
            onAsk={(text: string) => void agent.ask(text)}
            onOpen={() => setOpen(true)}
            openLabel={t("pages.agent-open-panel")}
            count={count.length}
            openCountLabel={(n: number) => t("pages.agent-open", { n })}
            sendLabel={t("pages.agent-send")}
            mark={ICON.sparkles()}
          />
        </div>
      )}
      {/* Beside the page on a wide screen, the page making room; from the bottom on a phone: the kit's AgentSidebar. */}
      <AgentSidebar open={open} onOpenChange={setOpen} title={t("pages.agent-title")} subtitle={p?.name ?? ""} mark={ICON.sparkles()} closeLabel={t("pages.agent-close")} storageKey={stored("agent.width")}>
        {open && <Body agent={agent} page={page} />}
      </AgentSidebar>
    </>
  );
}

/** What went wrong, as a person would put it: the service busy, its limit reached, or else. */
const errorKind = (error: string): Parameters<typeof t>[0] =>
  /quota|rate.?limit|429|exceeded/i.test(error)
    ? "pages.agent-error-limit"
    : /503|529|overloaded|high demand|busy|unavailable/i.test(error)
      ? "pages.agent-error-busy"
      : "pages.agent-error";

/** A block's words in a line, for what a change takes away. */
const blockPreviewText = (b: Block) => (b.text ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || "—";

const ICON = {
  bolt: () => <Svg size={12} paths='<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>' />,
  hand: () => <Svg size={12} paths='<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>' />,
  chevronDown: () => <Svg size={12} paths='<path d="m6 9 6 6 6-6"/>' />,
  check: () => <Svg stroke={2.5} paths='<path d="M20 6 9 17l-5-5"/>' />,
  chevron: () => <Svg paths='<path d="m9 18 6-6-6-6"/>' />,
  tools: () => <Svg paths='<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>' />,
  alert: () => <Svg paths='<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>' />,
  undo: () => <Svg paths='<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>' />,
  sparkles: () => <Svg paths='<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>' />,
  send: () => <Svg paths='<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>' />,
  close: () => <Svg paths='<path d="M18 6 6 18"/><path d="m6 6 12 12"/>' />,
};
