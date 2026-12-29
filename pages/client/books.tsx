/**
 * Books, made of pages: a page's contents block lists the pages its words
 * link to, numbered, in the order it links to them; a chapter reached from
 * it shows, at its foot, the one before and the one after.
 */
import * as React from "react";
import { useSignal } from "@sluurp/react";
import type { PageDef as Page } from "@sluurp/client";
import { Skeleton } from "@/components/ui/skeleton";
import { href, t } from "@sluurp-plugins/blocks/client/host.tsx";
import { FeedIcon } from "./icons.tsx";
import { chapters, pages, readFrom, readingBook, readingMode, readingTitle, type Chapter } from "./state.ts";

/**
 * A book's contents: the pages its words link to, numbered, in the order it
 * links to them. Writing `[[a page]]` further down makes a chapter; moving
 * the link moves the chapter. There is nothing else to keep in step, which
 * is the point — a book is a page whose links are read in order.
 */
export function ContentsBlock({ book, title }: { book: string; title: string }) {
  const [list, setList] = React.useState<Chapter[] | null>(null);
  // Read again whenever the page is drawn: its links may have just changed.
  React.useEffect(() => {
    let current = true;
    void chapters(book, true).then((found) => current && setList(found));
    return () => {
      current = false;
    };
  });
  return (
    <div className="grid gap-0.5">
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("blocks.contents")}</p>
      {!list ? <Skeleton className="h-10 rounded-lg bg-muted/50" /> : !list.length ? <p className="text-sm text-muted-foreground">{t("pages.contents-empty")}</p> : (
        <ol className="grid gap-0.5">
          {list.map((c, i) => (
            <li key={c.id}>
              <a href={href("pages", c.id)} className="flex items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent/50" onClick={() => readFrom(book, title)}>
                <span className="w-5 shrink-0 pt-0.5 text-right text-sm tabular-nums text-muted-foreground">{String(i + 1)}</span>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={c.icon || "icon:hash"} size={16} /></span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">{c.name}</span>
                  {c.description && <span className="line-clamp-1 text-xs text-muted-foreground">{c.description}</span>}
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * At the foot of a chapter: which book, which chapter, and the way to the
 * one before and the one after — or nothing at all, for a page that was not
 * reached from a book, or is not in the one that was being read.
 */
export function ChapterNav({ page }: { page: Page }) {
  const [book] = useSignal(readingBook);
  const [at, setAt] = React.useState<{ book: string; list: Chapter[]; i: number } | null>(null);
  React.useEffect(() => {
    setAt(null);
    if (!book || book === page.id) return;
    let current = true;
    void chapters(book).then((list) => {
      const i = list.findIndex((c) => c.id === page.id);
      if (current && i >= 0) setAt({ book: pages.peek().find((p) => p.id === book)?.name || readingTitle.peek(), list, i });
    });
    return () => {
      current = false;
    };
  }, [book, page.id]);
  /**
   * In reading mode the arrow keys turn the page, as in any reader — unless
   * the keys are for something else: a field being typed in, a menu open.
   */
  React.useEffect(() => {
    if (!at) return;
    const turn = (e: KeyboardEvent) => {
      if (!readingMode.peek() || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], [role='menu'], [role='dialog']")) return;
      const next = e.key === "ArrowRight" ? at.list[at.i + 1] : e.key === "ArrowLeft" ? at.list[at.i - 1] : undefined;
      if (!next) return;
      e.preventDefault();
      location.hash = href("pages", next.id);
    };
    document.addEventListener("keydown", turn);
    return () => document.removeEventListener("keydown", turn);
  }, [at]);
  if (!at) return null;
  const step = (c: Chapter | undefined, label: string, forward: boolean) =>
    c ? (
      <a href={href("pages", c.id)} className={`flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg border px-3 py-2 transition-colors hover:bg-accent/50 ${forward ? "items-end text-right" : ""}`}>
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="max-w-full truncate text-sm font-medium">{c.name}</span>
      </a>
    ) : <span className="flex-1" />;
  return (
    <nav className="not-typeset grid gap-2 border-t pt-4" aria-label={at.book}>
      <p className="text-xs text-muted-foreground">{t("pages.chapter-of", { n: at.i + 1, book: at.book })}</p>
      <div className="flex gap-2">
        {step(at.list[at.i - 1], t("pages.previous"), false)}
        {step(at.list[at.i + 1], t("pages.next"), true)}
      </div>
    </nav>
  );
}
