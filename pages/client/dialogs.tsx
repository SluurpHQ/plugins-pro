/**
 * A page's dialogs: making one or changing its settings (who reads it, who
 * edits it, its link), publishing it, its changelog, and its history.
 */
import * as React from "react";
import type { Signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { PageBlock, PageDef as Page, PageMember } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { EmojiPicker } from "@/components/sluurp/emoji-picker";
import type { ChartBlock } from "@sluurp-plugins/blocks/client/chart-block.tsx";
import { complain, displayName, editors as editorPresets, formatDateTime, go, groups, groupWord, mayBeMember, notify, presetOf, readers as readerPresets, sluurp, t, type Key } from "@sluurp-plugins/blocks/client/host.tsx";
import type { Side } from "./diff.tsx";
import { FeedIcon, ICON } from "./icons.tsx";
import { loadPages, loadPeople, people, personName } from "./state.ts";
import { pageFromTemplate, templates, type PageTemplate } from "./templates.ts";
import { Choice, Confirm, Face, PersonPicker } from "./ui.tsx";

const Diff = React.lazy(() => import("./diff.tsx").then((m) => ({ default: m.Diff })));
const ChartView = React.lazy(() => import("@sluurp-plugins/blocks/client/chart-block.tsx").then((m) => ({ default: m.ChartView })));

/** A block as it reads, plainly — a draft's, or a version's. */
export function BlockPreview({ b }: { b: { type: string; text?: string; chart?: unknown } }) {
  const text = (b.type === "html" ? (b.text ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : b.text ?? "")
    // A link reads as its name: `[[Fractions]]` is Fractions.
    .replace(/\[\[(@?)([^\[\]\n]{1,120})\]\]/g, (_m: string, at: string, name: string) => `${at}${name.trim()}`);
  switch (b.type) {
    case "h1": return <p className="text-lg font-semibold">{text}</p>;
    case "h2": return <p className="text-base font-semibold">{text}</p>;
    case "h3": return <p className="font-semibold">{text}</p>;
    case "bullet": return <p className="flex gap-2"><span>•</span><span>{text}</span></p>;
    case "number": return <p className="flex gap-2"><span>1.</span><span>{text}</span></p>;
    case "todo": return <p className="flex gap-2"><span className="mt-1 size-3.5 shrink-0 rounded-sm border" /><span>{text}</span></p>;
    case "quote": return <p className="border-l-2 pl-3 italic">{text}</p>;
    case "callout": return <p className="rounded-md bg-muted px-3 py-2">{text}</p>;
    case "code": return <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">{text}</pre>;
    case "divider": return <hr />;
    case "table": return <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">{t("blocks.table")}</p>;
    // A chart the agent proposes is drawn, on the data as its writer sees it: what they accept is what they looked at.
    case "chart": return <div><React.Suspense fallback={null}><ChartView block={b as ChartBlock} editable={false} tables={[]} onChange={() => {}} compact /></React.Suspense></div>;
    default: return <p>{text}</p>;
  }
}

const Waiting = () => <div className="grid gap-2"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /></div>;
const Listing = () => <div className="grid gap-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>;

/** A version as it reads: its name, what it is for, its blocks. */
function Version({ v }: { v: { icon?: string; name: string; description?: string; blocks: unknown[] } }) {
  return (
    <>
      <p className="flex items-center gap-2 text-base font-semibold">{v.icon && <FeedIcon icon={v.icon} size={18} />}{v.name}</p>
      {v.description && <p className="text-muted-foreground">{v.description}</p>}
      {v.blocks.length ? v.blocks.map((b, i) => <BlockPreview key={i} b={b as { type: string; text?: string }} />) : <p className="text-muted-foreground">{t("pages.history-empty")}</p>}
    </>
  );
}

/**
 * Publishing: what the page's readers see becomes the draft, with a word on
 * what changed. Those who pinned it, or have read it before, will see it
 * marked as new.
 */
export function PublishDialog({ open: openSignal, page, onPublished }: { open: Signal<boolean>; page: Page | null; onPublished: (p: Page) => void }) {
  const [open, setOpen] = useSignal(openSignal);
  const [changelog, setChangelog] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const publish = async () => {
    if (!page || busy) return;
    setBusy(true);
    try {
      onPublished(await sluurp.pages.publish(page.id, changelog));
      setChangelog("");
      setOpen(false);
      notify(t("pages.published-done"));
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pages.publish-title")}</DialogTitle>
          <DialogDescription>{t(page?.published ? "pages.publish-about" : "pages.publish-first")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="changelog">{t("pages.changelog")}</Label>
          <Textarea id="changelog" rows={4} value={changelog} onChange={(e) => setChangelog(e.currentTarget.value)} maxLength={4000} placeholder={t("pages.changelog-placeholder")} />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("pages.cancel")}</Button>
          <Button disabled={busy} onClick={publish}>{t("pages.publish")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Publishes = Awaited<ReturnType<typeof sluurp.pages.publishes>>["items"];
type Full = Awaited<ReturnType<typeof sluurp.pages.publishedVersion>>;
const DRAFT = "#draft";

/**
 * The changelog: each time the page was published, by whom and what they
 * said changed, and the page as it was then — for its readers as much as
 * its writers. A writer may bring one back into the draft.
 */
export function ChangesDialog({ open: openSignal, page, current, onRestored }: { open: Signal<boolean>; page: Page | null; current: () => Side | null; onRestored: (p: Page) => void }) {
  useSignal(people);
  const [open, setOpen] = useSignal(openSignal);
  const [list, setList] = React.useState<Publishes | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [shown, setShown] = React.useState<Full | null>(null);
  /** The publish before one: what it is compared with. */
  const [before, setBefore] = React.useState<Full | null>(null);
  const [busy, setBusy] = React.useState(false);
  /** The page as it was, or what changed from the one before. */
  const [mode, setMode] = React.useState<"page" | "diff">("diff");
  const cache = React.useRef(new Map<string, Promise<Full>>());
  const pickedNow = React.useRef<string | null>(null);
  const full = (v: string): Promise<Full> => {
    if (v === DRAFT) {
      const c = current();
      const p = page!;
      return Promise.resolve({ id: DRAFT, at: p.updated_at ?? "", by: p.editors?.[0] ?? "", changelog: "", name: c?.name ?? p.name, icon: p.icon, description: c?.description ?? p.description, blocks: (c?.blocks ?? p.blocks) as PageBlock[] });
    }
    if (!cache.current.has(v)) cache.current.set(v, sluurp.pages.publishedVersion(page!.id, v));
    return cache.current.get(v)!;
  };
  const pick = (v: string, items: Publishes) => {
    setPicked((pickedNow.current = v));
    // The one shown stays until this one and the one before it are both in: no flash between.
    const older = items[items.findIndex((x) => x.id === v) + 1];
    Promise.all([full(v), older ? full(older.id) : null])
      .then(([got, was]) => {
        if (pickedNow.current !== v) return;
        setBefore(was);
        setShown(got);
      })
      .catch(complain);
  };
  React.useEffect(() => {
    if (!open || !page) return;
    setList(null);
    cache.current.clear();
    void loadPeople();
    sluurp.pages.publishes(page.id).then((r) => {
      // Unpublished changes, for those who write it: first, as what would change.
      const items = page.may.edit && page.draft
        ? [{ id: DRAFT, at: page.updated_at ?? "", by: page.editors?.[0] ?? "", changelog: t("pages.changes-draft"), name: page.name, words: 0 }, ...r.items]
        : r.items;
      setList(items);
      if (items[0]) pick(items[0].id, items);
    }).catch(complain);
  }, [open]);
  const restore = async () => {
    if (!picked || !page) return;
    setBusy(true);
    try {
      onRestored(await sluurp.pages.restorePublished(page.id, picked));
      setOpen(false);
      notify(t("pages.changes-restored"));
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  const body = () => {
    if (!list) return <Listing />;
    if (!list.length) return <p className="text-sm text-muted-foreground">{t("pages.changes-none")}</p>;
    const older = shown ? list[list.findIndex((x) => x.id === shown.id) + 1] : undefined;
    return (
      <div className="grid gap-3 sm:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="grid max-h-[50vh] content-start gap-1 overflow-y-auto">
          {list.map((v, i) => (
            <button key={v.id} type="button" className={`grid min-h-11 gap-0.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent/60 ${picked === v.id ? "bg-accent" : ""}`} onClick={() => pick(v.id, list)}>
              <span className="flex items-center gap-2 font-medium">
                <span className="whitespace-nowrap">{v.id === DRAFT ? t("pages.changes-draft-title") : formatDateTime(v.at)}</span>
                {v.id === DRAFT
                  ? <span className="ml-auto size-2 rounded-full bg-amber-500" />
                  : i === (list[0]?.id === DRAFT ? 1 : 0) && <span className="ml-auto rounded bg-primary/10 px-1.5 py-0.5 text-[0.6875rem] text-primary">{t("pages.changes-current")}</span>}
              </span>
              <span className="text-xs text-muted-foreground">{personName(v.by) || "—"}</span>
              {v.changelog && <span className="line-clamp-3 whitespace-pre-wrap text-xs">{v.changelog}</span>}
            </button>
          ))}
        </div>
        <div className="grid min-w-0 content-start gap-3 rounded-lg border p-3">
          <Tabs value={mode} onValueChange={(v) => setMode(v as "page" | "diff")}>
            <TabsList>
              <TabsTrigger value="diff">{t("pages.diff-what")}</TabsTrigger>
              <TabsTrigger value="page">{t("pages.diff-page")}</TabsTrigger>
            </TabsList>
          </Tabs>
          {!shown ? <Waiting /> : mode === "diff" ? (
            // The first publish: all of it is what came.
            older && !before ? <Waiting /> : (
              <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
                {shown.changelog && shown.id !== DRAFT && <p className="whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2 text-sm">{shown.changelog}</p>}
                <React.Suspense fallback={<Waiting />}>
                  <Diff before={before ? { name: before.name, description: before.description, blocks: before.blocks } : { name: "", description: "", blocks: [] }} after={{ name: shown.name, description: shown.description, blocks: shown.blocks }} />
                </React.Suspense>
              </div>
            )
          ) : (
            <div className="grid max-h-[50vh] gap-2 overflow-y-auto text-sm">
              {shown.changelog && shown.id !== DRAFT && <p className="whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2">{shown.changelog}</p>}
              <Version v={shown} />
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("pages.changes")}</DialogTitle>
          <DialogDescription>{t("pages.changes-about")}</DialogDescription>
        </DialogHeader>
        {body()}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("pages.cancel")}</Button>
          {page?.may.edit && <Button variant="outline" disabled={busy || !shown || picked === DRAFT} onClick={restore}>{t("pages.changes-restore")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Versions = Awaited<ReturnType<typeof sluurp.pages.versions>>["items"];

/**
 * What the page said before each run of changes. A reader sees the list:
 * when it changed, by whom, and how long it was — a changelog, not the
 * words, which are the page's writers' to compare and to bring back.
 */
export function HistoryDialog({ open: openSignal, page, onRestored }: { open: Signal<boolean>; page: Page | null; onRestored: (p: Page) => void }) {
  useSignal(people);
  const [open, setOpen] = useSignal(openSignal);
  const [list, setList] = React.useState<Versions | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [shown, setShown] = React.useState<Awaited<ReturnType<typeof sluurp.pages.version>> | null>(null);
  /** The version as it was, or what changed from it to the page now. */
  const [mode, setMode] = React.useState<"page" | "diff">("page");
  const [busy, setBusy] = React.useState(false);
  const pickedNow = React.useRef<string | null>(null);
  // The one shown stays until the next is in: no skeleton flashed between, nothing jumping.
  const pick = (v: string) => {
    setPicked((pickedNow.current = v));
    sluurp.pages.version(page!.id, v).then((got) => (pickedNow.current === v ? setShown(got) : null)).catch(complain);
  };
  React.useEffect(() => {
    if (!open || !page) return;
    setList(null);
    setPicked(null);
    setShown(null);
    void loadPeople();
    sluurp.pages.versions(page.id).then((r) => {
      setList(r.items);
      // What it said is its writers' to read: a reader has the list alone.
      if (r.items[0] && page.may.edit) pick(r.items[0].id);
    }).catch(complain);
  }, [open]);
  const restore = async () => {
    if (!picked || !page) return;
    setBusy(true);
    try {
      onRestored(await sluurp.pages.restore(page.id, picked));
      setOpen(false);
      notify(t("pages.history-restored"));
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  const mine = !!page?.may.edit;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("pages.history")}</DialogTitle>
          <DialogDescription>{t(mine ? "pages.history-about" : "pages.history-about-reader")}</DialogDescription>
        </DialogHeader>
        {!list ? <Listing /> : !list.length ? <p className="text-sm text-muted-foreground">{t("pages.history-none")}</p> : (
          <div className={`grid gap-3 ${mine ? "sm:grid-cols-[14rem_minmax(0,1fr)]" : ""}`}>
            <div className={`grid content-start gap-1 ${mine ? "flex gap-1 overflow-x-auto sm:grid sm:max-h-[60vh] sm:overflow-y-auto" : "max-h-[60vh] overflow-y-auto"}`}>
              {list.map((v) => (
                <button key={v.id} type="button" disabled={!mine} className={`grid min-h-11 shrink-0 gap-0.5 rounded-lg px-3 py-2 text-left text-sm ${mine ? `hover:bg-accent/60 ${picked === v.id ? "bg-accent" : ""}` : "cursor-default"}`} onClick={() => pick(v.id)}>
                  <span className="whitespace-nowrap font-medium">{formatDateTime(v.at)}</span>
                  <span className="truncate text-xs text-muted-foreground">{v.words === undefined ? t("pages.history-changed-by", { who: personName(v.by) || "—" }) : t("pages.history-by", { who: personName(v.by) || "—", words: v.words })}</span>
                  {v.reason && <span className="truncate text-xs italic text-muted-foreground">“{v.reason}”</span>}
                </button>
              ))}
            </div>
            {mine && (
              <div className="grid min-w-0 content-start gap-3 rounded-lg border p-3">
                <Tabs value={mode} onValueChange={(v) => setMode(v as "page" | "diff")}>
                  <TabsList>
                    <TabsTrigger value="page">{t("pages.diff-page")}</TabsTrigger>
                    <TabsTrigger value="diff">{t("pages.diff-since")}</TabsTrigger>
                  </TabsList>
                </Tabs>
                {!shown ? <Waiting /> : mode === "diff" ? (
                  <div className="max-h-[50vh] overflow-y-auto">
                    {page && (
                      <React.Suspense fallback={<Waiting />}>
                        <Diff before={{ name: shown.name, description: shown.description, blocks: shown.blocks }} after={{ name: page.name, description: page.description, blocks: page.blocks }} />
                      </React.Suspense>
                    )}
                  </div>
                ) : (
                  <div className="grid max-h-[50vh] gap-2 overflow-y-auto text-sm"><Version v={shown} /></div>
                )}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("pages.close")}</Button>
          {mine && <Button disabled={busy || !shown} onClick={restore}>{t("pages.history-restore")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Staff let into a page by name, each able to see it or to change it too. */
function PeopleEditor({ members, setMembers, editable, maker }: { members: PageMember[]; setMembers: (next: PageMember[]) => void; editable: boolean; maker: string }) {
  const [known] = useSignal(people);
  React.useEffect(() => void loadPeople(), []);
  const staff = [...known.values()].filter((u) => mayBeMember(u) && u.id !== maker && !members.some((m) => m.id === u.id));
  const ROLES = [{ value: "view", label: t("pages.role-view") }, { value: "edit", label: t("pages.role-edit") }];
  const set = (id: string, role: PageMember["role"] | null) => setMembers(role ? members.map((m) => (m.id === id ? { ...m, role } : m)) : members.filter((m) => m.id !== id));
  return (
    <div className="grid gap-1.5 pt-1">
      <span className="text-sm font-medium">{t("pages.people")}</span>
      <div className="grid gap-1">
        {members.map((m) => (
          <div key={m.id} className="flex h-8 items-center gap-2">
            <Face person={known.get(m.id)} className="size-6" />
            <span className="min-w-0 flex-1 truncate text-sm">{personName(m.id)}</span>
            {editable ? (
              <>
                <Choice value={m.role} options={ROLES} className="h-8 w-32 text-[0.8125rem]" onChange={(v) => set(m.id, v as PageMember["role"])} />
                <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={t("pages.remove-person")} onClick={() => set(m.id, null)}>{ICON.x()}</Button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">{t(m.role === "edit" ? "pages.role-edit" : "pages.role-view")}</span>
            )}
          </div>
        ))}
      </div>
      {editable && (
        <PersonPicker
          value=""
          labelOf={() => ""}
          placeholder={t("pages.add-person")}
          searchPlaceholder={t("pages.find-person")}
          className="flex h-8 w-1/2 min-w-48 items-center rounded-md border px-2 text-left text-[0.8125rem] text-muted-foreground hover:bg-accent/60"
          find={async (term) => staff.filter((u) => !term || displayName(u).toLowerCase().includes(term.toLowerCase())).slice(0, 20).map((u) => ({ value: u.id, label: displayName(u) }))}
          onChange={(id) => id && setMembers([...members, { id, role: "view" }])}
        />
      )}
    </div>
  );
}

/** When a page was made and last changed, and who has written it. */
function PageHistory({ page }: { page: Page }) {
  const [known] = useSignal(people);
  React.useEffect(() => void loadPeople(), []);
  const authors = [...new Set([page.created_by ?? "", ...(page.editors ?? [])].filter((id): id is string => !!id))];
  const who = (id: string) => (
    <span key={id} className="inline-flex items-center gap-1.5">
      <Face person={known.get(id)} className="size-4" />
      <span className="text-foreground">{personName(id)}</span>
    </span>
  );
  const line = (label: Key, value: React.ReactNode) => (
    <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="w-28 shrink-0">{t(label)}</span>
      {value}
    </div>
  );
  const last = page.editors?.[0] ?? page.created_by;
  return (
    <div className="grid gap-2 pt-2">
      <Divider>{t("pages.history")}</Divider>
      <div className="grid gap-1 text-xs text-muted-foreground">
        {page.created_at && line("pages.created", <span className="flex flex-wrap items-center gap-1.5"><span className="text-foreground">{formatDateTime(page.created_at)}</span>{page.created_by && <>{t("pages.by")}{who(page.created_by)}</>}</span>)}
        {page.updated_at && line("pages.updated-label", <span className="flex flex-wrap items-center gap-1.5"><span className="text-foreground">{formatDateTime(page.updated_at)}</span>{last && <>{t("pages.by")}{who(last)}</>}</span>)}
        {authors.length > 0 && <div className="pt-2">{line("pages.authors", <span className="flex flex-wrap items-center gap-x-3 gap-y-1">{authors.map(who)}</span>)}</div>}
      </div>
    </div>
  );
}

/** A section's name in a form, with a rule after it. */
const Divider = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`flex items-center gap-3 text-sm font-medium ${className}`}>
    <span>{children}</span>
    <span className="h-px flex-1 bg-border" />
  </div>
);

/** Making a page, or changing one: its name, icon, words and who sees it. */
export function PageDialog({ open: openSignal, page, onSaved }: { open: Signal<boolean>; page?: Page; onSaved: (p: Page) => void }) {
  const [open, setOpen] = useSignal(openSignal);
  const [name, setName] = React.useState(page?.name ?? "");
  const [icon, setIcon] = React.useState(page?.icon ?? "📋");
  const [description, setDescription] = React.useState(page?.description ?? "");
  // A new page starts blank or from a template, whose icon and words it takes until they are changed here.
  const [from, setFrom] = React.useState<PageTemplate | null>(null);
  const choose = (tpl: PageTemplate | null) => {
    setFrom(tpl);
    setIcon(tpl?.icon ?? "📋");
    setDescription(tpl?.description ?? "");
    if (tpl && !name.trim()) setName(tpl.name);
  };
  // Who reads and who edits, as the app's choices: the first for a new page.
  const readFound = page ? presetOf(readerPresets(), page.rules?.read) : { value: readerPresets()[0]?.value ?? "custom" };
  const [audience, setAudience] = React.useState(readFound.value);
  const [audienceClass, setAudienceClass] = React.useState((readFound as { group?: string }).group ?? "");
  const editFound = page ? presetOf(editorPresets(), page.rules?.edit) : { value: editorPresets()[0]?.value ?? "custom" };
  const [editors, setEditors] = React.useState(editFound.value);
  const [editorsClass, setEditorsClass] = React.useState((editFound as { group?: string }).group ?? "");
  const [klasses, setKlasses] = React.useState<{ id: string; name: string }[]>([]);
  // The link, as its maker sees it: made, copied, stopped.
  const [share, setShare] = React.useState<string | null>(page?.share ?? null);
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  // Staff let in by name, beside the rules.
  const [members, setMembers] = React.useState<PageMember[]>(page?.members ?? []);
  // Asked for once it opens: a page drawn has this dialog, closed.
  React.useEffect(() => {
    if (open) groups().then(setKlasses).catch(() => {});
  }, [open]);
  const readPreset = readerPresets().find((p) => p.value === audience);
  const editPreset = editorPresets().find((p) => p.value === editors);
  const shareUrl = share ? `${location.origin}${location.pathname}#/shared/${share}` : "";
  // Who sees and changes a page is its maker's to decide: others who may edit its rows are not told its rules.
  const ownsRules = !page || !!page.may.share;
  const showsRules = !page || !!page.rules;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    const rules: { read?: string | null; edit?: string | null } = {};
    // A grouped choice with no group picked yet is not saved as one: the rule stays as it was until a group is.
    if (ownsRules && readPreset && (!readPreset.grouped || audienceClass)) rules.read = readPreset.rule(readPreset.grouped ? audienceClass : undefined);
    if (ownsRules && editPreset && (!editPreset.grouped || editorsClass)) rules.edit = editPreset.rule(editPreset.grouped ? editorsClass : undefined);
    const who = ownsRules && page ? { members } : {};
    try {
      const body = { name, icon, description, ...rules, ...who };
      const saved = page ? await sluurp.pages.update(page.id, body) : from ? await pageFromTemplate(from, body) : await sluurp.pages.create(body);
      setOpen(false);
      onSaved(saved);
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  const said = (preset: typeof readPreset, klass: string) => `${preset ? preset.label() : t("pages.custom")}${preset?.grouped ? (klasses.find((c) => c.id === klass)?.name ? ` — ${klasses.find((c) => c.id === klass)!.name}` : "") : ""}`;
  const groupChoice = (value: string, set: (v: string) => void) => (
    <Choice value={value} placeholder={groupWord() || t("pages.pick-group")} aria-label={groupWord() || t("pages.pick-group")} options={klasses.map((c) => ({ value: c.id, label: c.name }))} onChange={set} />
  );
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl" initialFocus={() => document.getElementById("page-name")}>
          <DialogHeader><DialogTitle>{t(page ? "pages.settings" : "pages.new")}</DialogTitle></DialogHeader>
          <form className="grid gap-4" onSubmit={submit}>
            {!page && templates().length > 0 && (
              <div className="grid gap-2">
                <Divider>{t("pages.start-from")}</Divider>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[null, ...templates()].map((tpl) => (
                    <button
                      key={tpl?.id ?? "blank"}
                      type="button"
                      onClick={() => choose(tpl)}
                      aria-pressed={(from?.id ?? null) === (tpl?.id ?? null)}
                      className={`flex h-12 min-w-0 items-center gap-2 rounded-lg border px-3 text-left text-[0.8125rem] transition-colors ${(from?.id ?? null) === (tpl?.id ?? null) ? "border-primary bg-primary/5 font-medium" : "hover:bg-accent"}`}
                    >
                      <span className="text-lg leading-none"><FeedIcon icon={tpl ? tpl.icon : "📄"} size={18} /></span>
                      <span className="truncate">{tpl ? tpl.name : t("pages.blank")}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* As the page shows them: its picture, its title and what it is for, written straight in. */}
            <div className="flex items-center gap-3">
              <EmojiPicker side="bottom" align="start" onSelect={(e: string) => setIcon(e)}>
                <button type="button" className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-3xl transition-colors hover:bg-accent" aria-label={t("pages.icon")}><FeedIcon icon={icon} size={30} /></button>
              </EmojiPicker>
              <div className="grid min-w-0 flex-1">
                <Input id="page-name" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t("pages.name-placeholder")} aria-label={t("pages.name")} className="h-8 border-transparent px-2 py-0 text-xl font-semibold shadow-none hover:border-input md:text-xl" />
                {/* As tall as what it says: a description longer than a line wraps onto the next. One paragraph: Enter does not start another. */}
                <Textarea id="page-description" value={description} onChange={(e) => setDescription(e.currentTarget.value)} rows={1} placeholder={t("pages.description")} aria-label={t("pages.description")} className="min-h-6 resize-none border-transparent px-2 py-0.5 text-sm leading-snug text-muted-foreground shadow-none hover:border-input md:text-sm" onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
              </div>
            </div>
            {showsRules && (
              <div className="grid gap-3 pt-2">
                <Divider>{t("pages.access")}</Divider>
                {/* What cannot be changed here is said, not shown as controls that do nothing. */}
                {!ownsRules && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                    <dt className="text-muted-foreground">{t("pages.who-sees")}</dt>
                    <dd>{said(readPreset, audienceClass)}</dd>
                    <dt className="text-muted-foreground">{t("pages.who-edits")}</dt>
                    <dd>{said(editPreset, editorsClass)}</dd>
                  </dl>
                )}
                {ownsRules && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>{t("pages.who-sees")}</Label>
                      <Choice value={audience} options={[...readerPresets().map((p) => ({ value: p.value, label: p.label() })), ...(audience === "custom" ? [{ value: "custom", label: t("pages.custom") }] : [])]} onChange={setAudience} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{t("pages.who-edits")}</Label>
                      <Choice value={editors} options={[...editorPresets().map((p) => ({ value: p.value, label: p.label() })), ...(editors === "custom" ? [{ value: "custom", label: t("pages.custom") }] : [])]} onChange={setEditors} />
                    </div>
                    {readPreset?.grouped ? <div className="grid gap-1.5">{groupChoice(audienceClass, setAudienceClass)}</div> : <span />}
                    {editPreset?.grouped && <div className="grid gap-1.5">{groupChoice(editorsClass, setEditorsClass)}</div>}
                  </div>
                )}
                {page && (ownsRules || members.length > 0) && <PeopleEditor members={members} setMembers={setMembers} editable={ownsRules} maker={page.created_by ?? ""} />}
              </div>
            )}
            {page && page.may.share && (
              <div className="grid gap-2 pt-2">
                <div className="flex items-center gap-2">
                  <Divider className="flex-1">{t("pages.share")}</Divider>
                  {share && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-destructive hover:text-destructive"
                      onClick={async () => {
                        try {
                          await sluurp.pages.unshare(page.id);
                          setShare(null);
                        } catch (error) {
                          complain(error);
                        }
                      }}
                    >{t("pages.share-stop")}</Button>
                  )}
                </div>
                {share ? (
                  <div className="flex gap-2">
                    <Input value={shareUrl} readOnly aria-label={t("pages.share")} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                    <Button
                      type="button"
                      variant="outline"
                      className="shrink-0"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(shareUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                    >{t(copied ? "blocks.copied" : "pages.share-copy")}</Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <span className="flex-1" />
                    <Button
                      type="button"
                      variant="outline"
                      className="shrink-0"
                      onClick={async () => {
                        try {
                          setShare((await sluurp.pages.share(page.id)).share);
                        } catch (error) {
                          complain(error);
                        }
                      }}
                    >{t("pages.share-make")}</Button>
                  </div>
                )}
              </div>
            )}
            {page && <PageHistory page={page} />}
            <div className="flex items-center gap-2 pt-2">
              {page && ownsRules && <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)}>{t("pages.delete")}</Button>}
              <span className="grow" />
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("pages.cancel")}</Button>
              <Button type="submit" disabled={busy || !name.trim()}>{t(page ? "pages.save" : "pages.create")}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {page && (
        <Confirm
          open={deleting}
          onOpenChange={setDeleting}
          title={t("pages.delete")}
          description={t("pages.delete-confirm", { name: page.name })}
          action={t("pages.delete")}
          destructive
          onAction={async () => {
            try {
              await sluurp.pages.remove(page.id);
              setOpen(false);
              loadPages(true);
              go("pages");
            } catch (error) {
              complain(error);
            }
          }}
        />
      )}
    </>
  );
}
