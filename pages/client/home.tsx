/**
 * The wiki's home: search across every page one may read — names first,
 * then words inside them — and the pages as a tree, all of them or one's
 * own, or as a map of their links; the notes others wrote for whoever is
 * signed in; and the screens the app's route shows.
 */
import * as React from "react";
import { useSignal } from "@sluurp/react";
import type { PageDef as Page, PageLook } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SearchInput } from "@/components/sluurp/search-input";
import { Tip } from "@/components/sluurp/tip";
import { ToolbarCard } from "@/components/sluurp/toolbar-card";
import { arrangement, complain, detail, formatDateTime, go, href, me, notify, sluurp, t } from "@sluurp-plugins/blocks/client/host.tsx";
import { PageDialog } from "./dialogs.tsx";
import { FeedIcon, ICON } from "./icons.tsx";
import { PageScreen } from "./page.tsx";
import { Empty, Menu } from "./ui.tsx";
import { fold, folded, homeShows, loadPages, loadPeople, loadRecentNotes, makingPage, mayCreate, pages, personName, recentNotes, seenAt, seenNotes, since, walk, walkedBack, walkedOn, people } from "./state.ts";

const PageGraph = React.lazy(() => import("./graph.tsx").then((m) => ({ default: m.PageGraph })));

/** The notes for me, on the wiki's home: who wrote what, where. */
function NewNotes() {
  useSignal(people);
  const [list] = useSignal(recentNotes);
  const [unseen] = useSignal(seenAt);
  React.useEffect(() => {
    loadRecentNotes();
    void loadPeople();
  }, []);
  const shown = list.slice(0, 6);
  // Seen, once shown: the badge goes when the list has been looked at.
  React.useEffect(() => {
    if (shown.length) seenNotes();
  }, [shown[0]?.created_at]);
  if (!shown.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{t("pages.notes-new")}</h2>
      <div className="grid grid-cols-1 rounded-xl border bg-card p-1.5">
        {shown.map((n) => (
          <a key={n.id} href={href("pages", n.page)} className="grid min-h-11 gap-0.5 rounded-lg px-3 py-2 text-sm hover:bg-accent/50">
            <span className="flex min-w-0 items-center gap-2">
              {n.created_at > unseen && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label={t("pages.notes-unread")} />}
              <span className="truncate font-medium">{t(n.reply_to_me ? "pages.notes-answered" : "pages.notes-on", { who: personName(n.author) || "—", page: n.page_name })}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{formatDateTime(n.created_at)}</span>
            </span>
            <span className="line-clamp-2 text-muted-foreground">{n.body}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

type Moving = { page?: string; folder?: string };

/**
 * The pages as the app arranges them: the folders of its sidebar first,
 * each with the pages in it, then the rest. Dragged, a page or a folder
 * moves as it does in the sidebar: a line shows where it would land, and a
 * page let go on a folder goes into it.
 */
function PageTree({ list }: { list: Page[] }) {
  const shape = arrangement();
  const mayMove = !!shape?.move;
  const [open] = useSignal(folded);
  /** What is being dragged, and what it is over: a page's id, a folder's, or the end. */
  const [moving, setMoving] = React.useState<Moving | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const rank = (p: Page) => {
    const at = shape ? shape.order.indexOf(p.id) : -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const drop = (where: { before?: string; into?: string }) => {
    const what = moving;
    setMoving(null);
    setOver(null);
    if (what) shape?.move?.(what, where);
  };
  /** A row one may drop on: it shows a line above it, or a ring when it is a folder taking pages in. */
  const target = (key: string, into: boolean, where: { before?: string; into?: string }) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!moving || (into && moving.folder)) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: () => over === key && setOver(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      drop(where);
    },
    mark: over === key ? (into ? "ring-2 ring-ring/50" : "before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded-full before:bg-primary") : "",
  });
  const dragged = (what: Moving) => ({
    draggable: mayMove,
    onDragStart: (e: React.DragEvent) => {
      setMoving(what);
      e.dataTransfer.setData("text/plain", what.page ?? what.folder ?? "");
      e.dataTransfer.effectAllowed = "move";
    },
    onDragEnd: () => {
      setMoving(null);
      setOver(null);
    },
  });
  const row = (p: Page, depth: number) => {
    const { mark, ...spot } = target(`p:${p.id}`, false, { before: p.id, into: shape?.folderOf(p.id) ?? "" });
    return (
      <a
        key={p.id}
        href={href("pages", p.id)}
        {...dragged({ page: p.id })}
        {...spot}
        className={`relative flex min-h-11 items-center gap-2.5 rounded-lg py-1.5 pr-2 text-sm hover:bg-accent/50 ${mayMove ? "cursor-grab active:cursor-grabbing" : ""} ${moving?.page === p.id ? "opacity-50" : ""} ${mark}`}
        style={{ paddingLeft: depth * 20 + 8 }}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={p.icon || "icon:hash"} size={16} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{p.name}</span>
          {p.description && <span className="block truncate text-xs text-muted-foreground">{p.description}</span>}
        </span>
        {p.unread && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label={t("pages.unread")} />}
        {p.updated_at && <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:inline">{since(p.updated_at)}</span>}
      </a>
    );
  };
  const folderRow = (folder: { id: string; name: string }, inside: Page[]) => {
    const isOpen = !open.includes(folder.id);
    const { mark, ...spot } = target(`f:${folder.id}`, true, { into: folder.id });
    return (
      <React.Fragment key={folder.id}>
        <div
          {...dragged({ folder: folder.id })}
          {...spot}
          className={`group relative flex min-h-11 items-center gap-1 rounded-lg pl-1 pr-2 hover:bg-accent/50 ${mayMove ? "cursor-grab active:cursor-grabbing" : ""} ${moving?.folder === folder.id ? "opacity-50" : ""} ${mark}`}
        >
          <Button variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" aria-label={t(isOpen ? "pages.fold" : "pages.unfold")} aria-expanded={isOpen} onClick={() => fold(folder.id)}>
            <span className={`transition-transform ${isOpen ? "rotate-90" : ""}`}>{ICON.chevronRight()}</span>
          </Button>
          <span className="min-w-0 flex-1 truncate py-1.5 font-medium text-muted-foreground">{folder.name}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{inside.length}</span>
        </div>
        {isOpen && inside.map((p) => row(p, 1))}
      </React.Fragment>
    );
  };
  /** Past the last row: dropped here, it goes to the end, out of every folder. */
  const end = () => {
    const { mark, ...spot } = target("end", false, { into: "" });
    return <div {...spot} className={`relative h-3 ${mark}`} />;
  };
  const order = [...list].sort((a, b) => rank(a) - rank(b));
  if (!shape?.folders.length) return <div className="grid grid-cols-1">{order.map((p) => row(p, 0))}{mayMove && end()}</div>;
  const inFolder = (id: string) => order.filter((p) => shape.folderOf(p.id) === id);
  const filed = new Set(shape.folders.flatMap((f) => inFolder(f.id).map((p) => p.id)));
  return (
    <div className="grid grid-cols-1">
      {shape.folders.map((f) => folderRow(f, inFolder(f.id)))}
      {order.filter((p) => !filed.has(p.id)).map((p) => row(p, 0))}
      {mayMove && end()}
    </div>
  );
}

/** How one hears of pages by email: not at all, right away, or once a day. */
function MailMenu() {
  type Mode = "off" | "now" | "daily";
  const [mode, setMode] = React.useState<Mode | null>(null);
  React.useEffect(() => {
    sluurp.pages.mail().then((r) => setMode(r.mode)).catch(() => {});
  }, []);
  if (!mode || !me()) return null;
  const choose = (m: Mode) => {
    const was = mode;
    setMode(m);
    sluurp.pages.setMail(m).then(() => notify(t(`pages.mail-set-${m}`))).catch((e) => { setMode(was); complain(e); });
  };
  const words = t("pages.mail");
  return (
    <Menu
      align="end"
      trigger={
        /* As tall as the tabs beside it (h-9), and quiet, as a toolbar's icons are. */
        <Button variant="ghost" size="icon" className={`size-9 ${mode === "off" ? "text-muted-foreground" : "text-primary"}`} aria-label={words}>{ICON.bell()}</Button>
      }
      items={[{ heading: true, label: words }, ...(["off", "now", "daily"] as Mode[]).map((v) => ({ label: t(`pages.mail-${v}`), checked: mode === v, onSelect: () => choose(v) }))]}
    />
  );
}

type Found = Awaited<ReturnType<typeof sluurp.pages.search>>["items"];

/** The pages, as the home lists them: sections, the other pages, and the templates folded away. */
function Listing() {
  const [all] = useSignal(pages);
  const [shows] = useSignal(homeShows);
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  const list = shows === "mine" ? all.filter((p) => p.created_by === me()?.id) : all;
  if (!list.length) return <Empty message={t(shows === "mine" ? "pages.none-mine" : "pages.none")} />;
  // Sections first — folders shown in the app's navigation, with their pages in them rather than here again — then
  // the other pages, and the templates, folded away: what one starts from, not what one reads.
  const isSection = (x: Page) => x.kind === "folder" && !!x.nav;
  const inSection = (x: Page) => {
    for (let at = all.find((q) => q.id === x.parent), n = 0; at && n < 32; at = all.find((q) => q.id === at!.parent), n++) if (isSection(at)) return true;
    return false;
  };
  const isTemplate = (x: Page) => !!(x.look as PageLook & { template?: boolean })?.template;
  const sections = list.filter((x) => isSection(x) && !inSection(x));
  const rest = list.filter((x) => !isSection(x) && !inSection(x) && !isTemplate(x));
  const kept = list.filter(isTemplate);
  const heading = (words: string) => <h2 className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{words}</h2>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {sections.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {heading(t("pages.sections"))}
          {sections.map((x) => {
            const n = all.filter((q) => q.parent === x.id).length;
            return (
              <a key={x.id} href={href("pages", x.id)} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-accent/50">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={x.icon || "icon:folder"} size={16} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{x.name}</span>
                  {x.description && <span className="block truncate text-xs text-muted-foreground">{x.description}</span>}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{n === 1 ? t("pages.folder-count-one") : t("pages.folder-count", { count: n })}</span>
              </a>
            );
          })}
        </section>
      )}
      {rest.length > 0 && <section className="grid grid-cols-[minmax(0,1fr)] gap-1">{(sections.length > 0 || kept.length > 0) && heading(t("pages.other-pages"))}<PageTree list={rest} /></section>}
      {kept.length > 0 && (
        <section className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <button type="button" className="flex min-h-11 items-center gap-1.5 self-start rounded-md px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground" aria-expanded={templatesOpen} onClick={() => setTemplatesOpen(!templatesOpen)}>
            <span className={`flex transition-transform ${templatesOpen ? "rotate-90" : ""}`}>{ICON.chevronRight()}</span>
            {t("pages.templates-count", { count: kept.length })}
          </button>
          {templatesOpen && <PageTree list={kept} />}
        </section>
      )}
    </div>
  );
}

/**
 * The wiki's home: search across every page one may read — names first,
 * then words inside them — and the pages as a tree, all of them or one's own.
 */
function Overview() {
  const [shows, setShows] = useSignal(homeShows);
  const [query, setQuery] = React.useState("");
  const [found, setFound] = React.useState<Found | null>(null);
  React.useEffect(() => {
    if (query.trim().length < 2) return void setFound(null);
    let current = true;
    const wait = setTimeout(() => sluurp.pages.search(query).then((r) => current && setFound(r.items)).catch(complain), 180);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [query]);
  return (
    <div className="grid grid-cols-1 gap-4">
      {/* Named in the app's header; kept for a screen reader, as the page's heading. */}
      <h1 className="sr-only">{t("pages|title")}</h1>
      <NewNotes />
      {/* One card: what to look at — search, which pages, mail — then, under a line, the pages themselves. */}
      <ToolbarCard
        toolbar={
          <>
            <SearchInput className="flex-1 basis-60" value={query} label={t("pages.search")} onChange={(e) => setQuery(e.currentTarget.value)} />
            {query.trim().length < 2 && (
              <Tabs value={shows} onValueChange={(v) => setShows(v as "all" | "mine" | "graph")}>
                <TabsList>
                  <TabsTrigger value="all">{t("pages.all")}</TabsTrigger>
                  <TabsTrigger value="mine">{t("pages.mine")}</TabsTrigger>
                  <TabsTrigger value="graph">{t("pages.graph")}</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            <MailMenu />
          </>
        }
      >
        <div className="p-1.5">
          {found ? (
            !found.length ? <Empty message={t("pages.no-results")} /> : (
              <div className="grid grid-cols-1">
                {found.map((h) => (
                  <a key={h.id} href={href("pages", h.id)} className="flex min-h-11 items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-accent/50">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={h.icon || "icon:hash"} size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{h.name}</span>
                      {h.snippet && <span className="line-clamp-2 text-xs text-muted-foreground">{h.snippet}</span>}
                    </span>
                  </a>
                ))}
              </div>
            )
          ) : shows === "graph" ? (
            <React.Suspense fallback={<Skeleton className="h-[28rem] rounded-none bg-muted/40" />}><PageGraph /></React.Suspense>
          ) : (
            <Listing />
          )}
        </div>
      </ToolbarCard>
      <PageDialog open={makingPage} onSaved={(p) => { loadPages(true); go("pages", p.id); }} />
    </div>
  );
}

/** The pages one may read that have a topic (`#maths`), as a list to open. */
function TopicScreen({ name }: { name: string }) {
  const [found, setFound] = React.useState<{ id: string; name: string; icon: string }[] | null>(null);
  React.useEffect(() => {
    sluurp.pages.tagged(name).then((r) => setFound(r.items)).catch(complain);
  }, [name]);
  return (
    <ToolbarCard toolbar={<h1 className="min-w-0 flex-1 truncate text-base font-semibold"><span className="text-primary">#</span>{name}</h1>}>
      <div className="p-1.5">
        {!found ? <div className="grid gap-2 p-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div> : !found.length ? <Empty message={t("pages.topic-none")} /> : (
          <div className="grid grid-cols-1">
            {found.map((p) => (
              <a key={p.id} href={href("pages", p.id)} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-accent/50">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={p.icon || "icon:hash"} size={16} /></span>
                <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </ToolbarCard>
  );
}

/** The two arrows in the app's header: back through the pages read, and on again. */
function WalkButtons() {
  const [back] = useSignal(walkedBack);
  const [on] = useSignal(walkedOn);
  const arrow = (forward: boolean) => {
    const words = t(forward ? "pages.walk-on" : "pages.walk-back");
    return (
      <Tip label={words}>
        <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={words} disabled={(forward ? on : back) < 1} onClick={() => walk(forward)}>
          {forward ? ICON.right() : ICON.left()}
        </Button>
      </Tip>
    );
  };
  return <span className="flex items-center">{arrow(false)}{arrow(true)}</span>;
}

/**
 * The pages, for the app's route: the wiki's home, a page, or a topic's
 * pages, by the address. From the main area's own edge, not centred in the
 * app's widest column: centring moved the page every time the sidebar folded.
 */
export function PagesScreen() {
  // Anew, as the screen opens: unless the app has only just asked.
  React.useEffect(() => loadPages(false, true), []);
  const [at] = useSignal(detail as () => string | null | undefined);
  return (
    <div className="flex w-full flex-col gap-2 md:gap-3">
      {/* `<page>:changes`, from a letter: the page, with what changed open. `topic:<name>`: the pages with that topic. */}
      {at?.endsWith(":changes") ? <PageScreen key={at} id={at.slice(0, -8)} showChanges /> : at?.startsWith("topic:") ? <TopicScreen name={at.slice(6)} /> : at ? <PageScreen key={at} id={at.replace(/\/read$/, "")} /> : <Overview />}
    </div>
  );
}

/** What belongs in the app's header beside its title: the way back and on, and "New page" on the wiki's home. */
export function PagesToolbar() {
  const [at] = useSignal(detail as () => string | null | undefined);
  const [may] = useSignal(mayCreate);
  return (
    <>
      {/* Reading a wiki is following links: the way back, and on again. */}
      <WalkButtons />
      {!at && may && (
        <Button size="sm" className="gap-1.5" aria-label={t("pages.new")} onClick={() => makingPage.set(true)}>
          {ICON.plus()}
          <span className="hidden sm:inline">{t("pages.new")}</span>
        </Button>
      )}
    </>
  );
}
