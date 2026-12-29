/**
 * What changed between two versions of a page, drawn as a reader would mark
 * it with a pen: paragraphs added in green, taken out in red and struck
 * through, and within a paragraph that changed, the words that went and
 * the words that came. Paragraphs that did not change fold into a line.
 *
 * Paragraphs are matched by their id, which the editor keeps while a line
 * is edited — so a paragraph rewritten is one paragraph changed, not one
 * removed and another added — and by their words where the ids differ.
 */

import * as React from "react";
import { t } from "@sluurp-plugins/blocks/client/host.tsx";

type Block = { id?: string; type: string; text?: string };
export interface Side {
  name: string;
  description?: string;
  blocks: Block[];
}

/** A link reads as its name; HTML as its words. */
const words = (b: Block) =>
  (b.type === "html" ? (b.text ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : b.text ?? "").replace(
    /\[\[(@?)([^\[\]\n]{1,120})\]\]/g,
    (_m: string, at: string, name: string) => `${at}${name.trim()}`,
  );

/** The longest common subsequence of two lists, as index pairs. */
function common<T>(a: T[], b: T[], same: (x: T, y: T) => boolean): [number, number][] {
  const n = a.length;
  const m = b.length;
  // Too long to compare cell by cell: matched in order where they agree.
  if (n * m > 4_000_000) {
    const out: [number, number][] = [];
    for (let i = 0, j = 0; i < n && j < m; i++, j++) if (same(a[i]!, b[j]!)) out.push([i, j]);
    return out;
  }
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = same(a[i]!, b[j]!) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(a[i]!, b[j]!)) {
      out.push([i, j]);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

/** A paragraph's words, the ones that went struck through, the ones that came marked. */
function wordDiff(before: string, after: string) {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  const pairs = common(a, b, (x, y) => x === y);
  const out: React.ReactNode[] = [];
  let i = 0;
  let j = 0;
  const flush = (toI: number, toJ: number) => {
    const gone = a.slice(i, toI).join("");
    const came = b.slice(j, toJ).join("");
    if (gone.trim()) out.push(<del className="rounded-sm bg-red-500/15 text-red-900 decoration-red-700/60 dark:text-red-200">{gone}</del>);
    else if (gone) out.push(gone);
    if (came.trim()) out.push(<ins className="rounded-sm bg-emerald-500/20 text-emerald-950 no-underline dark:text-emerald-100">{came}</ins>);
    else if (came && !gone) out.push(came);
  };
  for (const [pi, pj] of pairs) {
    flush(pi, pj);
    out.push(a[pi]);
    i = pi + 1;
    j = pj + 1;
  }
  flush(a.length, b.length);
  return React.Children.toArray(out);
}

const KIND_CLASS: Record<string, string> = {
  h1: "text-lg font-semibold",
  h2: "text-base font-semibold",
  h3: "font-semibold",
  quote: "italic",
  code: "font-mono text-xs",
};

const line = (b: Block, body: React.ReactNode, how: "same" | "added" | "removed" | "changed") => {
  const tone = {
    same: "text-muted-foreground",
    added: "border-l-2 border-emerald-500 bg-emerald-500/10 pl-2",
    removed: "border-l-2 border-red-500 bg-red-500/5 pl-2 text-muted-foreground line-through decoration-red-500/50",
    changed: "border-l-2 border-amber-500 pl-2",
  }[how];
  const marker = b.type === "bullet" ? "• " : b.type === "number" ? "1. " : b.type === "todo" ? "☐ " : "";
  if (b.type === "divider") return <hr className={how === "removed" ? "border-red-500/50" : how === "added" ? "border-emerald-500" : ""} />;
  if (b.type === "table") return <p className={`rounded-md border border-dashed px-3 py-1.5 text-xs ${tone}`}>{t("blocks.table")}</p>;
  return <p className={`whitespace-pre-wrap rounded-sm py-0.5 ${KIND_CLASS[b.type] ?? ""} ${tone}`}>{marker}{body}</p>;
};

/** Whether anything changed at all. */
export function differs(before: Side, after: Side) {
  return (
    before.name !== after.name ||
    (before.description ?? "") !== (after.description ?? "") ||
    before.blocks.length !== after.blocks.length ||
    before.blocks.some((b, i) => b.type !== after.blocks[i]!.type || words(b) !== words(after.blocks[i]!))
  );
}

/**
 * The change from `before` to `after`, rendered: what was added, what was taken
 * out, and within a changed paragraph, which words.
 */
export function Diff({ before, after }: { before: Side; after: Side }) {
  const a = before.blocks;
  const b = after.blocks;
  const byId = (x: Block, y: Block) => !!x.id && x.id === y.id;
  const sharesIds = a.some((x) => b.some((y) => byId(x, y)));
  const pairs = common(a, b, sharesIds ? byId : (x, y) => x.type === y.type && words(x) === words(y));
  const rows: { block: Block; body: React.ReactNode; how: "same" | "added" | "removed" | "changed" }[] = [];
  let i = 0;
  let j = 0;
  const gap = (toI: number, toJ: number) => {
    for (; i < toI; i++) rows.push({ block: a[i]!, body: words(a[i]!), how: "removed" });
    for (; j < toJ; j++) rows.push({ block: b[j]!, body: words(b[j]!), how: "added" });
  };
  for (const [pi, pj] of pairs) {
    gap(pi, pj);
    const was = words(a[pi]!);
    const is = words(b[pj]!);
    const kindChanged = a[pi]!.type !== b[pj]!.type;
    rows.push({ block: b[pj]!, body: was === is ? is : wordDiff(was, is), how: was === is && !kindChanged ? "same" : "changed" });
    i = pi + 1;
    j = pj + 1;
  }
  gap(a.length, b.length);

  // Unchanged runs fold: the change is the point, with a line of context.
  const out: React.ReactNode[] = [];
  let run: typeof rows = [];
  const flushRun = (last: boolean) => {
    const first = out.length === 0;
    if (run.length <= 3) run.forEach((r) => out.push(line(r.block, r.body, r.how)));
    else {
      if (!first) out.push(line(run[0]!.block, run[0]!.body, "same"));
      out.push(<p className="py-1 text-center text-xs text-muted-foreground">{t("pages.diff-unchanged", { n: run.length - (first ? 0 : 1) - (last ? 0 : 1) })}</p>);
      if (!last) out.push(line(run[run.length - 1]!.block, run[run.length - 1]!.body, "same"));
    }
    run = [];
  };
  for (const r of rows) {
    if (r.how === "same") run.push(r);
    else {
      if (run.length) flushRun(false);
      out.push(line(r.block, r.body, r.how));
    }
  }
  if (run.length) flushRun(true);

  const head: React.ReactNode[] = [];
  if (before.name !== after.name) head.push(<p className="text-base font-semibold">{wordDiff(before.name, after.name)}</p>);
  if ((before.description ?? "") !== (after.description ?? "")) head.push(<p className="text-muted-foreground">{wordDiff(before.description ?? "", after.description ?? "")}</p>);
  const nothing = !head.length && rows.every((r) => r.how === "same");
  return (
    <div className="grid gap-1.5 text-sm">
      {React.Children.toArray(head)}
      {nothing ? <p className="text-muted-foreground">{t("pages.diff-none")}</p> : React.Children.toArray(out)}
    </div>
  );
}
