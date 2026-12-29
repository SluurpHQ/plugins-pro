/**
 * A page's notes: the bubbles on its paragraphs and the sheet that opens
 * from one — comments, replies, and a reader's own notes, asked answers
 * among them — and the small card that shows one when its words are pointed
 * at. Made for a page; what it may do follows the page.
 */
import * as React from "react";
import { effect, signal, untrack, type Signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { PageDef as Page, PageNote } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tip } from "@/components/sluurp/tip";
import type { BlockNotes, NoteKind } from "@sluurp-plugins/blocks/client/blocks.tsx";
import { rangesOfQuote } from "@sluurp-plugins/blocks/client/highlights.ts";
import { complain, formatDateTime, me, notify, sluurp, t } from "@sluurp-plugins/blocks/client/host.tsx";
import { askAgentAbout } from "./agent-state.ts";
import { ICON } from "./icons.tsx";
import { loadPeople, notePinged, people, personName, since } from "./state.ts";
import { Face } from "./ui.tsx";

/** What a page's notes are and do, made once for the page screen: run inside an owner. */
export function makeNotes(page: Signal<Page | null>) {
  const list = signal<PageNote[]>([]);
  const open = signal(false);
  const block = signal("");
  // Which the sheet shows: the reader's own notes, or the page's comments.
  const kind = signal<NoteKind>("comment");
  const isKind = (n: PageNote, k: NoteKind) => (k === "note") === !!n.private;
  let loadedFor = "";
  const load = () => {
    const p = page.peek();
    if (!p) return;
    loadedFor = p.id;
    sluurp.pages.notes(p.id).then((r) => (page.peek()?.id === p.id ? list.set(r.items) : null)).catch(() => {});
  };
  effect(() => {
    const p = page();
    if (p && p.id !== loadedFor) load();
  });
  // Somebody wrote, answered or took back a note on this page: read them again.
  effect(() => {
    const pinged = notePinged();
    if (pinged && pinged.page === untrack(page)?.id) load();
  });
  const notes: BlockNotes = {
    count: (b, k) => list().filter((n) => n.block === b && isKind(n, k)).length,
    quotes: (b) => list().filter((n) => n.block === b && n.quote).map((n) => n.quote),
    open: (b, k) => {
      void loadPeople();
      block.set(b);
      kind.set(k);
      open.set(true);
    },
    add: async (note) => {
      const p = page.peek();
      if (!p) return;
      await sluurp.pages.addNote(p.id, note);
      load();
      notify(t(note.private ? "pages.note-kept" : "pages.note-posted"));
    },
  };
  /** The notes as the editor takes them: with Ask and the agent where the page has a model. */
  const withAsk = (): BlockNotes => {
    const p = page();
    return {
      ...notes,
      ...(p?.may.ai ? { ask: async (text: string, question: string, around: string) => (await sluurp.pages.ask(p.id, text, question, around)).answer } : {}),
      ...(p?.may.edit && p?.may.ai ? { toAgent: (quote: string) => askAgentAbout(quote) } : {}),
      ...(p?.may.edit && !p?.may.ai ? { aiOff: true } : {}),
    };
  };
  const act = async (run: () => Promise<unknown>) => {
    try {
      await run();
      load();
    } catch (error) {
      complain(error);
    }
  };
  /** All the page's notes, or all its comments, in the sheet. */
  const openAll = (k: NoteKind) => {
    void loadPeople();
    block.set("*");
    kind.set(k);
    open.set(true);
  };
  /** The notes one sees, by paragraph, as the PDF prints them. */
  const forPdf = () => {
    const all = list.peek();
    const out: Record<string, { who: string; body: string; quote: string }[]> = {};
    for (const n of all) {
      if (n.reply_to && !all.some((x) => x.id === n.reply_to)) continue;
      (out[n.block] ??= []).push({ who: personName(n.author) || "—", body: n.body, quote: n.reply_to ? "" : n.quote });
    }
    return out;
  };
  /** How many of each the page has, for its menu. */
  const count = (k: NoteKind) => list().filter((n) => isKind(n, k)).length;
  return { page, list, open, block, kind, isKind, notes: withAsk, act, openAll, forPdf, count, add: notes.add, openBlock: notes.open };
}

export type Notes = ReturnType<typeof makeNotes>;

const when = (at: string) => <Tip label={formatDateTime(at)}><span className="shrink-0 whitespace-nowrap text-muted-foreground">{since(at)}</span></Tip>;

/** A reply being written to a note: kept apart, so a letter typed draws nothing else again. */
function ReplyForm({ notes, to, onDone }: { notes: Notes; to: string; onDone: () => void }) {
  const [body, setBody] = React.useState("");
  const send = () => {
    const p = notes.page.peek();
    if (!body.trim() || !p) return;
    void notes.act(() => sluurp.pages.addNote(p.id, { reply_to: to, body })).then(onDone);
  };
  return (
    <form data-reply-to={to} className="flex items-end gap-1.5" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <Face person={people.peek().get(me()?.id ?? "")} className="mb-1.5 size-6" />
      <Textarea
        autoFocus
        rows={1}
        className="min-h-9 flex-1 resize-none"
        placeholder={t("pages.note-reply")}
        aria-label={t("pages.note-reply")}
        value={body}
        onChange={(e) => setBody(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <Tip label={t("blocks.note-post")}>
        <Button type="submit" variant="ghost" size="icon" className="size-8 shrink-0 text-primary" aria-label={t("blocks.note-post")}>{ICON.send()}</Button>
      </Tip>
    </form>
  );
}

/**
 * A comment as Feed shows a post: the avatar beside it, name · when on one
 * line with what may be done with it at its end, the words it is about,
 * what it says; its answers open under it, with a place to answer.
 */
function Note({ notes, n, replies }: { notes: Notes; n: PageNote; replies: PageNote[] }) {
  const [known] = useSignal(people);
  const [replying, setReplying] = React.useState(false);
  const mine = n.author === me()?.id;
  const p = notes.page.peek();
  return (
    <article className="flex gap-3 border-b px-4 py-4 transition-colors last:border-b-0 hover:bg-muted/30">
      <Face person={known.get(n.author)} className="size-8 shrink-0" />
      <div className="min-w-0 flex-1">
        <header className="flex h-6 min-w-0 items-center gap-1.5 text-sm">
          <span className="truncate font-semibold">{personName(n.author) || "—"}</span>
          <span className="text-muted-foreground" aria-hidden="true">·</span>
          {when(n.created_at)}
          {n.kind === "ai" && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">{t("pages.note-ai")}</span>}
          <span className="grow" />
          {(mine || (p?.may.edit && !n.private)) && (
            <Tip label={t("pages.note-delete")}>
              <Button variant="ghost" size="icon" className="-mr-1.5 size-7 text-muted-foreground hover:text-destructive [&_svg]:size-3.5" aria-label={t("pages.note-delete")} onClick={() => void notes.act(() => sluurp.pages.deleteNote(p!.id, n.id))}>
                {ICON.trash()}
              </Button>
            </Tip>
          )}
        </header>
        {/* The words it is about, marked as they are on the page. */}
        {n.quote && <p className="mt-1 line-clamp-3 w-fit rounded-sm bg-primary/10 px-1.5 py-0.5 text-[0.8125rem] italic text-foreground/80">“{n.quote}”</p>}
        <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{n.body}</p>
        <footer className="-ml-2 mt-1.5 flex items-center text-muted-foreground">
          {!n.private && (
            <Tip label={t("pages.note-reply")}>
              <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2" aria-label={t("pages.note-reply")} onClick={() => setReplying(!replying)}>
                {ICON.reply()}
                <span className="tabular-nums">{replies.length || ""}</span>
              </Button>
            </Tip>
          )}
        </footer>
        {/* Its answers, under a line, as Feed opens them; and, asked for, a place to answer. */}
        {(replies.length > 0 || replying) && (
          <div className="mt-1 grid gap-3 border-l-2 pl-4">
            {replies.map((x) => (
              <div key={x.id} className="flex gap-2.5 pt-1">
                <Face person={known.get(x.author)} className="size-6 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-sm"><span className="truncate font-semibold">{personName(x.author) || "—"}</span><span className="text-muted-foreground" aria-hidden="true">·</span>{when(x.created_at)}</p>
                  <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{x.body}</p>
                </div>
              </div>
            ))}
            {replying && <ReplyForm notes={notes} to={n.id} onDone={() => setReplying(false)} />}
          </div>
        )}
      </div>
    </article>
  );
}

/** The sheet of a paragraph's notes — or, opened for the page, all of them — with a place to write one. */
export function NotesSheet({ notes }: { notes: Notes }) {
  const [open, setOpen] = useSignal(notes.open);
  const [block] = useSignal(notes.block);
  const [kind] = useSignal(notes.kind);
  const [list] = useSignal(notes.list);
  const [page] = useSignal(notes.page);
  const [known] = useSignal(people);
  const [body, setBody] = React.useState("");
  // One paragraph's notes, or — opened for the page — all of them, in the order of the paragraphs they are on.
  const all = block === "*";
  const mine = kind === "note";
  const here = (all ? list : list.filter((n) => n.block === block)).filter((n) => notes.isKind(n, kind));
  const top = here.filter((n) => !n.reply_to);
  const order = (page?.blocks ?? []).map((b) => b.id);
  const sorted = all ? [...top].sort((a, b) => order.indexOf(a.block) - order.indexOf(b.block)) : top;
  const post = (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    notes.add({ block, quote: "", body, kind: "person", private: mine }).then(() => setBody("")).catch(complain);
  };
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right" className="flex w-full flex-col gap-3 sm:max-w-md">
        <SheetHeader><SheetTitle>{t(mine ? "pages.notes-mine" : "pages.notes")}</SheetTitle></SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 content-start overflow-y-auto border-t">
            {sorted.length
              ? sorted.map((n) => <Note key={n.id} notes={notes} n={n} replies={here.filter((x) => x.reply_to === n.id)} />)
              : <p className="px-6 py-4 text-sm text-muted-foreground">{t(mine ? (all ? "pages.notes-mine-none-page" : "pages.notes-mine-none") : all ? "pages.notes-none-page" : "pages.notes-none")}</p>}
          </div>
          {!all && (
            <form className="flex items-end gap-2 border-t bg-muted/20 px-4 py-3" onSubmit={post}>
              <Face person={known.get(me()?.id ?? "")} className="mb-1 size-8 shrink-0" />
              <Textarea
                rows={1}
                className="min-h-9 flex-1 resize-none"
                value={body}
                onChange={(e) => setBody(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) post(e);
                }}
                placeholder={t(mine ? "blocks.note-placeholder" : "blocks.note-comment-placeholder")}
                aria-label={t(mine ? "blocks.note-add" : "blocks.note-comment")}
              />
              <Button type="submit" size="sm" className="mb-0.5 shrink-0" disabled={!body.trim()}>{t(mine ? "blocks.note-save" : "blocks.note-post")}</Button>
            </form>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

type Previewing = { n: PageNote; replies: number; x: number; y: number; held?: boolean };

/**
 * Words a comment is about, hovered: the comment itself in a small card
 * beside them — who, when, what it says, how many answered — and the way to
 * all of it. Found on screen as highlights are (highlights.ts), so in
 * reading mode too.
 */
export function NotePreview({ notes }: { notes: Notes }) {
  useSignal(people);
  const [v, setV] = React.useState<Previewing | null>(null);
  const [known] = useSignal(people);
  const now = React.useRef(v);
  now.current = v;
  React.useEffect(() => {
    let leaving: ReturnType<typeof setTimeout> | undefined;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let waitingFor = "";
    let hoverAt = 0;
    /** The comment whose words are under a point, and where to set its card. */
    const noteAt = (x: number, y: number) => {
      for (const n of notes.list.peek().filter((n) => !n.reply_to && n.quote)) {
        for (const r of rangesOfQuote(n.block, n.quote)) {
          for (const b of r.getClientRects()) {
            if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) {
              const all = r.getClientRects();
              return { n, left: b.left, bottom: (all[all.length - 1] ?? b).bottom };
            }
          }
        }
      }
      return null;
    };
    const show = (at: { n: PageNote; left: number; bottom: number }, held = false) => {
      void loadPeople();
      setV({ n: at.n, replies: notes.list.peek().filter((x) => x.reply_to === at.n.id).length, x: Math.max(8, Math.min(at.left, innerWidth - 300)), y: at.bottom + 6, held });
    };
    const hover = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest?.("[data-note-preview]")) return clearTimeout(leaving);
      if (Date.now() - hoverAt < 60) return;
      hoverAt = Date.now();
      if (now.current?.held) return;
      const at = noteAt(e.clientX, e.clientY);
      if (at) {
        clearTimeout(leaving);
        // Shown once the pointer has rested on the words a moment, not as it passes over them.
        if (now.current?.n.id !== at.n.id && waitingFor !== at.n.id) {
          clearTimeout(waiting);
          waitingFor = at.n.id;
          waiting = setTimeout(() => {
            waitingFor = "";
            if (!now.current?.held) show(at);
          }, 3000);
        }
        return;
      }
      clearTimeout(waiting);
      waitingFor = "";
      if (now.current) {
        clearTimeout(leaving);
        leaving = setTimeout(() => setV(null), 250);
      }
    };
    // Clicked, as a highlight is: its card stays, to be answered or deleted; a click elsewhere closes it.
    const click = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest?.("[data-note-preview]") || getSelection()?.toString()) return;
      const at = noteAt(e.clientX, e.clientY);
      if (at) show(at, true);
      else if (now.current?.held) setV(null);
    };
    const scroll = () => setV(null);
    addEventListener("click", click);
    addEventListener("pointermove", hover);
    addEventListener("scroll", scroll, true);
    return () => {
      clearTimeout(leaving);
      clearTimeout(waiting);
      removeEventListener("click", click);
      removeEventListener("pointermove", hover);
      removeEventListener("scroll", scroll, true);
    };
  }, []);
  if (!v) return null;
  const who = known.get(v.n.author) ?? null;
  const p = notes.page.peek();
  return (
    <div
      data-note-preview=""
      className="fixed z-50 grid w-72 gap-1.5 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
      style={{ left: v.x, top: v.y }}
      onPointerLeave={() => !v.held && setTimeout(() => setV(null), 250)}
    >
      <header className="flex min-w-0 items-center gap-2">
        <Face person={who} className="size-6 shrink-0" />
        <span className="truncate font-semibold">{personName(v.n.author) || "—"}</span>
        <span className="text-muted-foreground" aria-hidden="true">·</span>
        <span className="shrink-0 whitespace-nowrap text-muted-foreground">{since(v.n.created_at)}</span>
        <span className="grow" />
        {(v.n.author === me()?.id || (p?.may.edit && !v.n.private)) && (
          <Tip label={t("pages.note-delete")}>
            <Button
              variant="ghost"
              size="icon"
              className="-mr-1.5 size-7 text-muted-foreground hover:text-destructive [&_svg]:size-3.5"
              aria-label={t("pages.note-delete")}
              onClick={() => {
                setV(null);
                if (p) void notes.act(() => sluurp.pages.deleteNote(p.id, v.n.id));
              }}
            >{ICON.trash()}</Button>
          </Tip>
        )}
      </header>
      <p className="line-clamp-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{v.n.body}</p>
      <button
        type="button"
        className="-ml-1 flex w-fit items-center gap-1.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => {
          setV(null);
          notes.openBlock(v.n.block, v.n.private ? "note" : "comment");
        }}
      >
        {ICON.reply()}
        {v.replies ? t("pages.note-replies", { n: v.replies }) : t("pages.note-reply")}
      </button>
    </div>
  );
}
