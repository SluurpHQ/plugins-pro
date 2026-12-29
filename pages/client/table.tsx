/**
 * One of a page's tables: its rows as a table, a board, a timeline or a
 * gallery, searched, sorted and arranged by whoever is looking — and, for a
 * sign-up sheet, the reader's own sign-ups. Its model (rows, views, widths)
 * is made once with signals; what it draws is React's.
 */
import * as React from "react";
import { computed, effect, signal, untrack, type Signal } from "@sluurp/twist/signals";
import { useModel, useSignal } from "@sluurp/react";
import type { PageColumn, PageDef as Page, PageField, PageTable, PageView } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { Tip } from "@/components/sluurp/tip";
import { TagInput } from "@/components/sluurp/tag-input";
import { EmojiPicker } from "@/components/sluurp/emoji-picker";
import { fitWidths, moveName, planResize, roomIn, sortRows } from "@/lib/table-layout";
import { choosable, complain, formatDateTime, groups, groupWord, me, presetOf, sluurp, stored, t, users, type Key } from "@sluurp-plugins/blocks/client/host.tsx";
import { liveShape } from "@sluurp-plugins/blocks/client/rows.ts";
import { Cell, DOTS, Pill, tone, type Row } from "./cells.tsx";
import { ICON, typeIcon } from "./icons.tsx";
import { recount } from "./folder.tsx";
import { CommitInput, Choice, Confirm, Empty, Menu } from "./ui.tsx";
import { dragToReorder, isPerson, label as fieldLabel, loadPeople, nameOf, personName, pickFiles, pictureOf, phone, readingMode, settledPayments, textOf, titleField, people } from "./state.ts";

/** A row of a menu of our own, as the kit's menus draw theirs: one size for every menu. */
const MENU_ROW = "flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left font-[family-name:var(--sans)] text-[0.8125rem] hover:bg-accent [&_svg]:size-4";

/**
 * A table's columns as last saved, by collection: every drawing of the table
 * takes them, not only the one whose dialog saved them — the page draws
 * itself anew while saving, and a table drawn from before kept the old ones.
 */
const latest = signal(new Map<string, { fields?: PageField[]; columns?: Record<string, PageColumn> }>());

/** The row actions' column, at the end of every table. */
const ACTIONS = 48;

interface Look { order: string[]; hidden: string[]; sort: { field: string; desc: boolean } | null; widths: Record<string, number> }

const readLocal = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};
const writeLocal = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window: remembered until the page closes */
  }
};

/** What a table is and does, made once for it: run inside an owner, its effects end with it. */
function makeTable(host: Page, table: PageTable) {
  const page = signal<Page | null>({ ...host, collection: table.collection, fields: table.fields });
  const gone = signal(false);
  const rows = signal<Row[] | null>(null);
  const store = new Map<string, Signal<Row>>();
  const editing = signal(false);
  const deleting = signal<Row | null>(null);

  /*
   * Saved views: named ways of looking at the table — its layout, sort,
   * hidden columns, order and widths — kept with the page and the same for
   * everyone. Whoever may edit the page changes them; anybody else may still
   * sort and hide for themselves, in this browser, without changing the view.
   */
  const defaults = (): PageView[] => [
    { id: "table", name: t("pages.table"), type: "table" },
    ...(table.fields.some((f) => f.type === "select") ? [{ id: "board", name: t("pages.board"), type: "board" as const }] : []),
    ...(table.fields.some((f) => f.type === "date") ? [{ id: "timeline", name: t("pages.timeline"), type: "timeline" as const }] : []),
  ];
  /*
   * Column titles and icons: how the page names a column, not what the
   * column is called — a rule or a filter that says `due_date` keeps working
   * whatever the heading says.
   */
  const columns = signal<Record<string, PageColumn>>(host.columns?.[table.collection] ?? {});
  effect(() => {
    const now = latest().get(table.collection);
    if (now?.columns) columns.set(now.columns);
    const shown = untrack(page);
    if (now?.fields && shown && shown.fields !== now.fields) page.set({ ...shown, fields: now.fields });
  });
  const label = (name: string) => columns()[name]?.title?.trim() || fieldLabel(name);
  const setColumn = async (name: string, change: PageColumn) => {
    const before = columns.peek();
    const next = { ...before, [name]: { ...before[name], ...change } };
    if (!next[name]!.title?.trim()) delete next[name]!.title;
    if (!next[name]!.icon) delete next[name]!.icon;
    if (!next[name]!.pay) delete next[name]!.pay;
    if (!Object.keys(next[name]!).length) delete next[name];
    columns.set(next);
    host.columns = { ...host.columns, [table.collection]: next };
    try {
      await sluurp.pages.update(host.id, { columns: host.columns });
    } catch (error) {
      columns.set(before);
      complain(error);
    }
  };
  /**
   * Pay for a row's column: off to the provider's page, back here with
   * `?paid=`, where the page says how it went and the server has ticked it.
   */
  const payFor = async (row: Signal<Row>, f: PageField) => {
    try {
      const { url } = await sluurp.pages.payRow(host.id, table.collection, String(row.peek().id), f.name, location.href);
      location.href = url;
    } catch (error) {
      complain(error);
    }
  };
  /** Which column is being given a price, in the dialog. */
  const pricing = signal<PageField | null>(null);

  const saved = signal<PageView[]>(host.views?.[table.collection]?.length ? host.views[table.collection]! : defaults());
  const CHOSEN_KEY = stored(`view.${table.collection}`);
  const chosen = signal<string>(readLocal(CHOSEN_KEY, saved.peek()[0]!.id));
  const currentView = computed(() => saved().find((v) => v.id === chosen()) ?? saved()[0]!);
  const view = computed(() => currentView().type);
  const lookOf = (v: PageView): Look => ({ order: v.order ?? [], hidden: v.hidden ?? [], sort: v.sort ?? null, widths: v.widths ?? {} });
  const LOCAL_KEY = () => stored(`look.${table.collection}.${currentView.peek().id}`);
  const look = signal<Look>(host.may.edit ? lookOf(currentView.peek()) : { ...lookOf(currentView.peek()), ...readLocal(LOCAL_KEY(), {}) });

  /** The views, saved with the page: this table's among the page's others. */
  let saving: ReturnType<typeof setTimeout> | undefined;
  const setViews = (next: PageView[]) => {
    saved.set(next);
    clearTimeout(saving);
    saving = setTimeout(() => {
      host.views = { ...(host.views ?? {}), [table.collection]: saved.peek() };
      sluurp.pages.update(host.id, { views: host.views }).catch(complain);
    }, 400);
  };
  // A change of sort, columns or widths: the view's, for an editor; this person's own, for anybody else.
  let quiet = true;
  effect(() => {
    const l = look();
    if (quiet) return;
    if (host.may.edit) setViews(saved.peek().map((v) => (v.id === currentView.peek().id ? { ...v, ...l } : v)));
    else writeLocal(LOCAL_KEY(), l);
  });
  quiet = false;
  const choose = (id: string) => {
    chosen.set(id);
    writeLocal(CHOSEN_KEY, id);
    quiet = true;
    const v = currentView.peek();
    look.set(host.may.edit ? lookOf(v) : { ...lookOf(v), ...readLocal(LOCAL_KEY(), {}) });
    quiet = false;
  };
  const search = signal("");

  /** The page's fields in this person's order; new fields at the end. */
  const ordered = (p: Page) => {
    const order = look().order;
    const at = (name: string) => {
      const i = order.indexOf(name);
      return i < 0 ? Infinity : i;
    };
    return [...p.fields].sort((a, b) => at(a.name) - at(b.name));
  };
  // On a sign-up sheet, `by` is the server's note of whose row it is, not a column to read. Where times are claimed,
  // who took each is what the editors read the table for — and not the other joiners' business.
  const visible = (p: Page) => ordered(p).filter((f) => !look().hidden.includes(f.name) && !(host.join && f.name === "by" && !(host.join.claim && p.may.edit)));
  /** The columns the table shows, in order. */
  const shownFields = computed(() => {
    const p = page();
    return p ? visible(p) : [];
  });

  /** The rows searched and sorted, for every view. */
  const shown = computed((): Row[] => {
    const p = page();
    const all = rows() ?? [];
    if (!p) return all;
    const words = search().trim().toLowerCase();
    const current = all.map((r) => store.get(r.id)?.() ?? r);
    const found = words ? current.filter((r) => p.fields.some((f) => textOf(f, r[f.name]).toLowerCase().includes(words))) : current;
    const sort = look().sort;
    if (!sort) return found;
    const field = p.fields.find((f) => f.name === sort.field);
    const key = (r: Row) => {
      const v = r[sort.field];
      if (field?.type === "select") return (field.values ?? []).indexOf(String(v ?? ""));
      if (field?.type === "number" || field?.type === "bool") return Number(v ?? 0);
      return (field ? textOf(field, v) : String(v ?? "")).toLowerCase();
    };
    return sortRows(found, key, sort.desc);
  });

  const move = (p: Page, from: string, to: string) => look.set({ ...look.peek(), order: moveName(ordered(p).map((f) => f.name), from, to) });

  /** A column's least, reckoned without drawing it — for fitting the table to its card: the icon, a checkbox, a select's longest pill. */
  const leastOf = (f: PageField) =>
    f.type === "select" ? Math.max(40, Math.ceil(Math.max(0, ...(f.values ?? []).map((v) => v.length)) * 6.5) + 44) : wordsLeast(f);
  /** A column of words is no narrower than a few of them: a person's first name beside the picker, some letters before "…". */
  const wordsLeast = (f: PageField) => (f.type === "bool" ? 40 : f.type === "relation" ? 120 : 80);
  /**
   * A column's width: set by dragging its edge, or what suits its type — wide
   * enough for its header's icon and name. Never below its least.
   */
  const savedWidth = (f: PageField) => {
    const set = look().widths[f.name];
    if (typeof set === "number" && Number.isFinite(set)) return Math.max(set, leastOf(f));
    return Math.max(f.type === "bool" ? 96 : f.type === "number" || f.type === "date" ? 140 : 200, Math.min(260, Math.ceil(label(f.name).length * 7.5) + 64));
  };
  /** How wide the table's card is, as drawn; 0 until it is. */
  const room = signal(0);
  /** A column edge is being dragged: the card's room is not taken anew till it lets go. */
  let resizing = false;
  /**
   * The widths the columns are drawn at: as saved, unless together they are
   * wider than the card — then the last columns give up the difference first,
   * each down to its least. Only when every column is at its least does the
   * table outgrow its card and scroll.
   */
  const fitted = computed(() => {
    const fields = shownFields();
    return fitWidths({
      names: fields.map((f) => f.name),
      width: Object.fromEntries(fields.map((f) => [f.name, savedWidth(f)])),
      least: Object.fromEntries(fields.map((f) => [f.name, leastOf(f)])),
      room: room(),
      extra: ACTIONS,
    });
  });
  /** A column's width as drawn. */
  const widthOf = (f: PageField) => fitted()[f.name] ?? savedWidth(f);
  /**
   * How narrow a column may go: its header's icon, whole, and what its cells
   * hold that is not to be cut — a checkbox, a select's pill. Measured as drawn.
   */
  const narrowest = (from: Element | null, f?: PageField) => {
    const th = from?.closest("th");
    const button = th?.querySelector<HTMLElement>("button");
    const icon = button?.firstElementChild;
    if (!th || !button || !icon) return 40;
    const padOf = (el: Element) => parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).paddingRight);
    let least = icon.getBoundingClientRect().width + padOf(button) + padOf(th);
    const at = [...(th.parentElement?.children ?? [])].indexOf(th);
    for (const tr of th.closest("table")?.querySelectorAll("tbody tr") ?? []) {
      const td = tr.children[at];
      if (!td) continue;
      for (const control of td.querySelectorAll<HTMLElement>("[role=checkbox], input[type=checkbox]")) least = Math.max(least, control.getBoundingClientRect().width + padOf(td));
      // A select's cell is a button filling it, its pill inside, cut to fit: the pill's whole width is what it would scroll to.
      const pill = f?.type === "select" ? td.querySelector<HTMLElement>("button .rounded-full") : null;
      const fill = pill?.closest("button");
      if (pill && fill) least = Math.max(least, pill.scrollWidth + padOf(fill) + padOf(td));
    }
    if (f && f.type !== "select") least = Math.max(least, wordsLeast(f));
    return Number.isFinite(least) ? Math.ceil(least + 2) : 40;
  };
  /** The table as a drag or a key press finds it: taken once, at the start, so the plan never reads back what the drag moved. */
  const snapshot = (from: Element, p: Page) => {
    const row = from.closest("tr");
    const scroller = from.closest("[data-sizer]")?.parentElement as HTMLElement | null | undefined;
    const fields = visible(p);
    return {
      fields,
      width: Object.fromEntries(fields.map((g) => [g.name, widthOf(g)])) as Record<string, number>,
      least: Object.fromEntries(fields.map((g, i) => [g.name, narrowest(row?.children[i]?.querySelector("[role=separator]") ?? null, g)])) as Record<string, number>,
      room: scroller ? roomIn(scroller) : 0,
    };
  };
  /** Every column's width with `f` dragged to `want` (see planResize). */
  const planned = (snap: ReturnType<typeof snapshot>, f: PageField, want: number) =>
    planResize({ names: snap.fields.map((g) => g.name), width: snap.width, least: snap.least, room: snap.room, extra: ACTIONS }, f.name, want);
  const setWidths = (widths: Record<string, number>) => look.set({ ...look.peek(), widths: { ...look.peek().widths, ...widths } });
  const setWidth = (name: string, width: number | null) => {
    const widths = { ...look.peek().widths };
    if (width === null) delete widths[name];
    else widths[name] = Math.max(40, Math.round(width));
    look.set({ ...look.peek(), widths });
  };
  const hide = (name: string, off: boolean) => look.set({ ...look.peek(), hidden: off ? [...look.peek().hidden, name] : look.peek().hidden.filter((h) => h !== name) });

  const keep = (row: Row) => {
    const known = store.get(row.id);
    if (known) known.set(row);
    else store.set(row.id, signal(row));
    return row;
  };
  /**
   * Live, when the page says so for this table: its rows through a sync
   * shape — everyone's changes shown as they are made. Otherwise read when
   * the page opens, and read again when asked.
   */
  const live = signal(!!host.live?.includes(table.collection));
  const load = async () => {
    try {
      // Not followed: a page drawn anew is not a reason to read its rows again.
      const p = untrack(page)!;
      if (p.fields.some(isPerson)) void loadPeople();
      if (untrack(live)) return;
      const list = (await sluurp.collection(p.collection).listAll({ sort: "created_at" })) as Row[];
      rows.set(list.map(keep));
    } catch {
      gone.set(true);
    }
  };
  effect(() => {
    if (!live()) return;
    const shape = liveShape(table.collection);
    const got = shape.rows() as Row[];
    if (!shape.ready() && !got.length) return;
    rows.set([...got].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))).map(keep));
  });
  const setLive = async (on: boolean) => {
    const next = [...new Set([...(host.live ?? []).filter((c) => c !== table.collection), ...(on ? [table.collection] : [])])];
    live.set(on);
    try {
      await sluurp.pages.update(host.id, { live: next });
      host.live = next;
      if (!on) void load();
    } catch (error) {
      live.set(!on);
      complain(error);
    }
  };
  // Now, and again once a payment made on the way here is settled.
  effect(() => {
    settledPayments();
    void load();
  });

  const collection = () => sluurp.collection(page.peek()!.collection);
  const save = (row: Signal<Row>) => async (patch: Record<string, unknown>) => {
    const before = row.peek();
    row.set({ ...before, ...patch });
    try {
      keep((await collection().update(before.id, patch)) as Row);
    } catch (error) {
      row.set(before);
      complain(error);
    }
  };
  const add = async (values: Record<string, unknown> = {}) => {
    const p = page.peek()!;
    const title = titleField(p);
    try {
      const made = (await collection().create({ ...(title.type === "text" ? { [title.name]: t("pages.untitled") } : {}), ...values })) as Row;
      keep(made);
      // In, as the server made it: the optimistic copy shown meanwhile gives way to it.
      const listed = rows.peek() ?? [];
      rows.set(listed.some((r) => r.id === made.id) ? listed.map((r) => (r.id === made.id ? made : r)) : [...listed, made]);
      // Straight into its name, so a new row is typed rather than hunted for.
      if (view.peek() === "table") setTimeout(() => (document.querySelector(`[data-row="${made.id}"] input`) as HTMLInputElement | null)?.select(), 50);
    } catch (error) {
      complain(error);
    }
  };
  const remove = async (row: Row) => {
    try {
      await collection().delete(row.id);
      rows.set((rows.peek() ?? []).filter((r) => r.id !== row.id));
    } catch (error) {
      complain(error);
    }
  };
  /**
   * A new row with required fields that have no value of their own (a
   * person, a date): asked for first, in a small form of the same cells the
   * table has, and made once they are given — not made empty and refused.
   */
  const drafting = signal(false);
  const draft = signal<Row>({ id: "" } as Row);
  const needed = (p: Page) => {
    const title = titleField(p);
    return p.fields.filter((f) => (f.required || columns.peek()[f.name]?.required) && f.type !== "bool" && !(f.name === title.name && title.type === "text"));
  };
  const startRow = (p: Page) => {
    if (!needed(p).length) return void add();
    draft.set({ id: "" } as Row);
    drafting.set(true);
  };
  /** A row a joiner added, which is theirs to take back. */
  const mine = (row: Row) => !!host.may.join && !!me()?.id && row.by === me()!.id;

  const boardField = () => page()?.fields.find((f) => f.type === "select");
  /** A timeline's dates: its first date column, and a second as the end. */
  const dateFields = () => page()?.fields.filter((f) => f.type === "date") ?? [];
  /** A gallery's pictures: its first file column. */
  const fileField = () => page()?.fields.find((f) => f.type === "file");

  /** A new column like this one, beside it, with the same values in every row. */
  const duplicate = async (f: PageField) => {
    const p = page.peek()!;
    let name = `${f.name}_2`;
    for (let n = 3; p.fields.some((x) => x.name === name); n++) name = `${f.name}_${n}`;
    const at = p.fields.findIndex((x) => x.name === f.name) + 1;
    const fields = [...p.fields.slice(0, at), { ...f, name }, ...p.fields.slice(at)];
    try {
      const done = await sluurp.pages.updateTable(host.id, p.collection, fields);
      page.set({ ...page.peek()!, fields: done.fields });
      if (look.peek().order.length) look.set({ ...look.peek(), order: look.peek().order.flatMap((x) => (x === f.name ? [x, name] : [x])) });
      const own = columns.peek()[f.name];
      if (own) void setColumn(name, { icon: own.icon, title: own.title ? `${own.title} 2` : undefined });
      await Promise.all(
        (rows.peek() ?? [])
          .filter((r) => r[f.name] !== undefined && r[f.name] !== null && r[f.name] !== "")
          .map((r) => save(store.get(r.id)!)({ [name]: r[f.name] })),
      );
    } catch (error) {
      complain(error);
    }
  };
  const dropping = signal<PageField | null>(null);
  const drop = async (f: PageField) => {
    try {
      const p = page.peek()!;
      const done = await sluurp.pages.updateTable(host.id, p.collection, p.fields.filter((x) => x.name !== f.name));
      page.set({ ...p, fields: done.fields });
      if (columns.peek()[f.name]) void setColumn(f.name, { title: "", icon: "" });
    } catch (error) {
      complain(error);
    }
  };

  return {
    host, table, page, gone, rows, store, editing, deleting, columns, label, setColumn, payFor, pricing, saved, currentView, view,
    look, setViews, choose, search, ordered, visible, shownFields, shown, move, room, fitted, widthOf, snapshot, planned,
    setWidths, setWidth, hide, live, setLive, load, keep, save, add, remove, drafting, draft, needed, startRow, mine,
    boardField, dateFields, fileField, duplicate, dropping, drop,
    get resizing() { return resizing; },
    set resizing(on: boolean) { resizing = on; },
  };
}

type Model = ReturnType<typeof makeTable>;
const TableContext = React.createContext<Model>(null!);
const useTable = () => React.useContext(TableContext);

/** The kinds of view this table can have: a board needs a choice, a timeline a date, a gallery a file. */
const kindsOf = (m: Model) => [
  { type: "table" as const, key: "pages.table" as Key, icon: ICON.tableView },
  ...(m.boardField() ? [{ type: "board" as const, key: "pages.board" as Key, icon: ICON.boardView }] : []),
  ...(m.dateFields().length ? [{ type: "timeline" as const, key: "pages.timeline" as Key, icon: ICON.timelineView }] : []),
  ...(m.fileField() ? [{ type: "gallery" as const, key: "pages.gallery" as Key, icon: ICON.galleryView }] : []),
];
const iconOf = (type: PageView["type"]) => (type === "board" ? ICON.boardView() : type === "timeline" ? ICON.timelineView() : type === "gallery" ? ICON.galleryView() : ICON.tableView());
const newId = () => Math.random().toString(36).slice(2, 10);

/**
 * The views, as Notion has them: the one showing, and a list to switch to
 * another — each with its own menu to rename, duplicate or delete it — and a
 * new one of any kind the table allows.
 */
function ViewSwitcher({ p }: { p: Page }) {
  const m = useTable();
  const [saved] = useSignal(m.saved);
  const [current] = useSignal(m.currentView);
  const [look] = useSignal(m.look);
  const [open, setOpen] = React.useState(false);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const add = (type: PageView["type"]) => {
    const id = newId();
    const kind = kindsOf(m).find((k) => k.type === type)!;
    m.setViews([...saved, { id, name: t(kind.key), type }]);
    m.choose(id);
    setRenaming(id);
  };
  const rename = (id: string, name: string) => {
    setRenaming(null);
    if (name.trim()) m.setViews(saved.map((v) => (v.id === id ? { ...v, name: name.trim().slice(0, 60) } : v)));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className="flex h-8 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-accent" />}>
        <span className="text-muted-foreground">{iconOf(current.type)}</span>
        <span className="max-w-40 truncate">{current.name}</span>
        <span className="text-muted-foreground">{ICON.chevron()}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <div className="grid">
          {saved.map((v) => (
            <div key={v.id} className={`group/view flex h-8 items-center gap-2 rounded-sm px-2 font-[family-name:var(--sans)] font-normal text-[0.8125rem] [&_svg]:size-4 ${v.id === current.id ? "bg-accent" : "hover:bg-accent/60"}`}>
              <span className="text-muted-foreground">{iconOf(v.type)}</span>
              {renaming === v.id ? (
                <Input
                  defaultValue={v.name}
                  autoFocus
                  aria-label={t("pages.view-name")}
                  className="h-7 flex-1 px-1.5 text-sm"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") rename(v.id, e.currentTarget.value);
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  onBlur={(e) => rename(v.id, e.currentTarget.value)}
                />
              ) : (
                <button type="button" className="flex-1 truncate text-left" onClick={() => { m.choose(v.id); setOpen(false); }}>{v.name}</button>
              )}
              {p.may.edit && renaming !== v.id && (
                <Menu
                  side="right"
                  trigger={<Button variant="ghost" size="icon" className="size-6 text-muted-foreground opacity-0 group-hover/view:opacity-100 focus-visible:opacity-100" aria-label={t("pages.view-actions")}>{ICON.more()}</Button>}
                  items={[
                    { label: t("pages.view-rename"), onSelect: () => setRenaming(v.id) },
                    {
                      label: t("pages.view-duplicate"),
                      onSelect: () => {
                        const id = newId();
                        const at = saved.findIndex((x) => x.id === v.id);
                        const next = [...saved];
                        next.splice(at + 1, 0, { ...v, ...(v.id === current.id ? look : {}), id, name: `${v.name} ${t("pages.view-copy")}` });
                        m.setViews(next);
                        m.choose(id);
                      },
                    },
                    ...(saved.length > 1
                      ? [{ separator: true as const }, {
                          label: t("pages.view-delete"),
                          destructive: true,
                          onSelect: () => {
                            const next = saved.filter((x) => x.id !== v.id);
                            m.setViews(next);
                            if (v.id === current.id) m.choose(next[0]!.id);
                          },
                        }]
                      : []),
                  ]}
                />
              )}
            </div>
          ))}
          {p.may.edit && (
            <>
              <div className="my-1 border-t border-border" />
              <Menu
                side="right"
                trigger={<button type="button" className="flex h-8 w-full items-center gap-2 rounded-sm px-2 font-[family-name:var(--sans)] font-normal text-[0.8125rem] [&_svg]:size-4 text-muted-foreground hover:bg-accent hover:text-foreground">{ICON.plus()}{t("pages.view-new")}</button>}
                items={kindsOf(m).map((k) => ({ label: t(k.key), icon: k.icon(), onSelect: () => add(k.type) }))}
              />
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Which columns show, from the table's own corner. */
function ColumnsMenu({ p }: { p: Page }) {
  const m = useTable();
  const [look] = useSignal(m.look);
  useSignal(m.columns);
  return (
    <Menu
      align="end"
      trigger={<Button variant="ghost" size="icon" className="size-6 text-muted-foreground" aria-label={t("pages.columns")}>{ICON.columns()}</Button>}
      items={[
        { heading: true, label: t("pages.columns") },
        ...m.ordered(p).map((f) => ({ label: m.label(f.name), checked: !look.hidden.includes(f.name), onSelect: () => m.hide(f.name, !look.hidden.includes(f.name)) })),
        ...(look.hidden.length || look.order.length || look.sort || Object.keys(look.widths).length
          ? [{ separator: true as const }, { label: t("pages.reset-view"), onSelect: () => m.look.set({ order: [], hidden: [], sort: null, widths: {} }) }]
          : []),
      ]}
    />
  );
}

/** A joiner's answer to one question on their own row, saved as it is given. */
function Answer({ row, f }: { row: Signal<Row>; f: PageField }) {
  const m = useTable();
  const [now] = useSignal(row);
  const set = (v: unknown) => m.save(row)({ [f.name]: v }).then(() => recount(m.host.id));
  if (f.type === "bool") return <Switch checked={!!now[f.name]} onCheckedChange={(on) => void set(on)} aria-label={m.label(f.name)} />;
  if (f.type === "select") {
    return <Choice value={String(now[f.name] ?? "")} onChange={(v) => void set(v)} options={(f.values ?? []).map((v) => ({ value: v, label: v }))} placeholder={m.label(f.name)} aria-label={m.label(f.name)} />;
  }
  return (
    <CommitInput
      value={String(now[f.name] ?? "")}
      type={f.type === "number" ? "number" : "text"}
      placeholder={m.label(f.name)}
      aria-label={m.label(f.name)}
      onCommit={(raw) => void set(f.type === "number" ? (raw === "" ? null : Number(raw)) : raw)}
    />
  );
}

/** A joiner's own row, as a card: whose it is, its answers, and a button to take it back. */
function OwnRow({ r, title, onBack, backLabel, answers }: { r: Row; title: string; onBack: () => void; backLabel: string; answers: PageField[] }) {
  const m = useTable();
  const row = m.store.get(r.id) ?? signal(r);
  const [now] = useSignal(row);
  useSignal(m.columns);
  // What is required and not yet given: said, so whoever answers knows they are not done.
  const missing = answers.filter((f) => m.columns.peek()[f.name]?.required && (now[f.name] === undefined || now[f.name] === null || now[f.name] === ""));
  return (
    <div className="grid gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={backLabel} onClick={onBack}>{ICON.x()}</Button>
      </div>
      {answers.length > 0 && (
        <div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
          {answers.map((f) => (
            <React.Fragment key={f.name}>
              <span className="text-muted-foreground">{m.label(f.name)}{m.columns.peek()[f.name]?.required && <span className="text-destructive" aria-hidden="true"> *</span>}</span>
              <div className="min-w-0 max-w-sm"><Answer row={row} f={f} /></div>
            </React.Fragment>
          ))}
        </div>
      )}
      {missing.length > 0 && <p className="text-sm text-destructive">{t("pages.still-to-answer", { names: missing.map((f) => m.label(f.name)).join(", ") })}</p>}
    </div>
  );
}

/**
 * A sign-up sheet, for whoever may join without editing: "Sign up" for
 * themselves or somebody they answer for (who is not in yet), and each of
 * their own sign-ups as a card — its answers to fill in or change, and a
 * button to take it back.
 */
function JoinBar() {
  useSignal(people);
  const m = useTable();
  const host = m.host;
  const [rows] = useSignal(m.rows);
  const [page] = useSignal(m.page);
  if (host.join?.claim) return <ClaimBar />;
  const field = host.join?.self?.field;
  if (!host.may.join || host.may.edit || m.table.collection !== host.collection || !field || !host.join_for?.length) return null;
  const listed = rows ?? [];
  const taken = new Set(listed.map((r) => String(r[field] ?? "")));
  const left = host.join_for.filter((id) => !taken.has(id));
  const own = listed.filter(m.mine);
  const join = (id: string) => m.add({ [field]: id }).then(() => recount(host.id));
  const answers = (page?.fields ?? []).filter((f) => f.name !== field && f.name !== "by" && ["text", "number", "select", "bool"].includes(f.type));
  return (
    <div className="grid gap-2">
      {own.map((r) => (
        <OwnRow
          key={r.id}
          r={r}
          title={personName(r[field])}
          answers={answers}
          backLabel={t("pages.sign-up-cancel", { who: personName(r[field]) })}
          onBack={() => void m.remove(r).then(() => recount(host.id))}
        />
      ))}
      {left.length > 0 && (
        <div>
          {left.length === 1
            ? <Button size="sm" onClick={() => void join(left[0]!)}>{host.join?.label || t("pages.sign-up")}</Button>
            : <Menu trigger={<Button size="sm">{host.join?.label || t("pages.sign-up")}</Button>} items={left.map((id) => ({ label: personName(id), onSelect: () => void join(id) }))} />}
        </div>
      )}
    </div>
  );
}

/**
 * Times to claim, for whoever may join without editing: the ones they hold
 * as cards (what the time is, their answers, and a button to give it back),
 * and "Choose a time" among the free ones while they may hold another.
 */
function ClaimBar() {
  const m = useTable();
  const host = m.host;
  const [p] = useSignal(m.page);
  const [listed] = useSignal(m.shown);
  if (!host.may.join || host.may.edit || m.table.collection !== host.collection || !p) return null;
  const own = listed.filter(m.mine);
  const free = listed.filter((r) => !r.by);
  const limit = host.join?.limit;
  const most = typeof limit === "number" ? limit : typeof limit === "string" ? Number(host.values?.[limit] ?? 1) : 1;
  // A time is told by what the editors wrote: its dates, people and title; the rest is the joiner's to answer.
  const title = titleField(p);
  const told = p.fields.filter((f) => f.name !== "by" && (f === title || f.type === "date" || isPerson(f)));
  const answers = p.fields.filter((f) => f.name !== "by" && !told.includes(f) && ["text", "number", "select", "bool"].includes(f.type));
  const what = (r: Row) => told.map((f) => (f.type === "date" ? (r[f.name] ? formatDateTime(String(r[f.name])) : "") : textOf(f, r[f.name]))).filter(Boolean).join(" · ") || t("pages.untitled");
  const hold = async (r: Row, by: string | null) => {
    try {
      const saved = m.keep((await sluurp.collection(p.collection).update(r.id, { by })) as Row);
      m.rows.set((m.rows.peek() ?? []).map((x) => (x.id === saved.id ? saved : x)));
      recount(host.id);
    } catch (error) {
      complain(error);
      void m.load();
    }
  };
  return (
    <div className="grid gap-2">
      {own.map((r) => <OwnRow key={r.id} r={r} title={what(r)} answers={answers} backLabel={t("pages.give-back", { what: what(r) })} onBack={() => void hold(r, null)} />)}
      {own.length >= most ? null : free.length ? (
        <div>
          <Menu trigger={<Button size="sm">{host.join?.label || t("pages.choose-time")}</Button>} items={free.map((r) => ({ label: what(r), onSelect: () => void hold(r, me()!.id) }))} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("pages.all-taken")}</p>
      )}
    </div>
  );
}

/** A new row's form: the cells it needs given, before it is made. */
function NewRowDialog({ p }: { p: Page }) {
  const m = useTable();
  const [open, setOpen] = useSignal(m.drafting);
  const [draft] = useSignal(m.draft);
  useSignal(m.columns);
  const title = titleField(p);
  const asked = [...(title.type === "text" ? p.fields.filter((f) => f.name === title.name) : []), ...m.needed(p)];
  const given = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
  const ready = m.needed(p).every((f) => given(draft[f.name]));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            const { id: _, ...values } = m.draft.peek();
            setOpen(false);
            void m.add(values);
          }}
        >
          <DialogHeader><DialogTitle>{t("pages.new-row-title")}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
            {asked.map((f) => (
              <React.Fragment key={f.name}>
                <span className="text-muted-foreground">{m.label(f.name)}{(f.required || m.columns.peek()[f.name]?.required) && <span className="text-destructive" aria-hidden="true"> *</span>}</span>
                <div className="min-w-0 rounded-md border"><Cell page={p} field={f} row={m.draft} save={(patch) => m.draft.set({ ...m.draft.peek(), ...patch })} /></div>
              </React.Fragment>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>{t("pages.cancel")}</Button>
            <Button type="submit" disabled={!ready}>{t("pages.new-row-add")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Toolbar({ p }: { p: Page }) {
  const m = useTable();
  const [search, setSearch] = useSignal(m.search);
  const [live] = useSignal(m.live);
  return (
    <div className="flex min-h-12 items-center gap-2 border-b px-3 py-3 sm:h-12 sm:py-0">
      <ViewSwitcher p={p} />
      <div className="relative min-w-0 max-w-md flex-1">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">{ICON.search()}</span>
        <Input type="search" value={search} onChange={(e) => setSearch(e.currentTarget.value)} placeholder={t("pages.search-rows")} aria-label={t("pages.search-rows")} className="h-8 pl-8" />
      </div>
      <span className="grow" />
      {/* Live: everyone's changes as they are made; the page's editors switch it. */}
      {p.may.edit ? (
        <Tip label={t("pages.live-hint")}>
          <Toggle pressed={live} onPressedChange={(on) => void m.setLive(on)} size="sm" className="size-8 p-0" aria-label={t("pages.live")}>
            <span className={live ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>{ICON.live()}</span>
          </Toggle>
        </Tip>
      ) : live && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="size-2 rounded-full bg-emerald-500" />{t("pages.live")}</span>
      )}
      {p.may.edit && (
        <Tip label={t("pages.edit-columns")}>
          <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={t("pages.edit-columns")} onClick={() => m.editing.set(true)}>{ICON.settings()}</Button>
        </Tip>
      )}
      {p.may.edit && (
        <Tip label={t("pages.new-row")}>
          <Button size="icon" className="size-8" aria-label={t("pages.new-row")} onClick={() => m.startRow(p)}>{ICON.plus()}</Button>
        </Tip>
      )}
      {p.may.edit && <NewRowDialog p={p} />}
      {!p.may.edit && <JoinBar />}
    </div>
  );
}

/**
 * A column's own menu, from its heading: its title and icon where the page
 * may be edited, then sorting and hiding for anybody, then changing,
 * duplicating and deleting the column itself.
 */
function ColumnMenu({ p, f, sorted, children }: { p: Page; f: PageField; sorted: "asc" | "desc" | null; children: React.ReactElement }) {
  const m = useTable();
  const [columns] = useSignal(m.columns);
  const [open, setOpen] = React.useState(false);
  const title = React.useRef<HTMLInputElement>(null);
  const item = (key: string, icon: React.ReactNode, text: string, act: () => void, extra = "") => (
    <button key={key} type="button" className={`${MENU_ROW} ${extra}`} onClick={() => { setOpen(false); act(); }}>
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1">{text}</span>
    </button>
  );
  const commit = () => {
    const typed = title.current?.value.trim() ?? "";
    if (typed === m.label(f.name)) return;
    void m.setColumn(f.name, { title: typed && typed !== fieldLabel(f.name) ? typed : "" });
  };
  const look = m.look.peek();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={children} />
      <PopoverContent align="start" className="w-64 p-1">
        <div className="grid">
          {p.may.edit && (
            <>
              <div className="flex items-center gap-1.5 p-1">
                <EmojiPicker side="bottom" align="start" onSelect={(e: string) => void m.setColumn(f.name, { icon: e })}>
                  <button type="button" className="flex size-7 shrink-0 items-center justify-center rounded-md border text-sm hover:bg-accent [&_svg]:size-3.5" aria-label={t("pages.column-icon")}>
                    {columns[f.name]?.icon || <span className="text-muted-foreground">{typeIcon(f.type)}</span>}
                  </button>
                </EmojiPicker>
                <Input
                  ref={title}
                  defaultValue={m.label(f.name)}
                  className="h-7 px-2 text-[0.8125rem]"
                  aria-label={t("pages.column-title")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commit();
                      setOpen(false);
                    }
                  }}
                  onBlur={commit}
                />
              </div>
              {columns[f.name]?.icon && item("icon", ICON.x(), t("pages.column-icon-remove"), () => void m.setColumn(f.name, { icon: "" }))}
              {item("edit", ICON.settings(), t("pages.edit-column"), () => m.editing.set(true))}
              {f.type === "bool" && item("pay", ICON.card(), t(columns[f.name]?.pay ? "pages.paid-online-change" : "pages.paid-online"), () => m.pricing.set(f))}
              <div className="my-1 border-t border-border" />
            </>
          )}
          {item("up", ICON.up(), t("pages.sort-asc"), () => m.look.set({ ...look, sort: sorted === "asc" ? null : { field: f.name, desc: false } }), sorted === "asc" ? "bg-accent" : "")}
          {item("down", ICON.down(), t("pages.sort-desc"), () => m.look.set({ ...look, sort: sorted === "desc" ? null : { field: f.name, desc: true } }), sorted === "desc" ? "bg-accent" : "")}
          {item("hide", ICON.hide(), t("pages.hide-column"), () => m.hide(f.name, true))}
          {p.may.edit && (
            <>
              <div className="my-1 border-t border-border" />
              {item("copy", ICON.copy(), t("pages.duplicate-column"), () => void m.duplicate(f))}
              {item("delete", ICON.trash(), t("pages.delete-column"), () => m.dropping.set(f), "font-medium text-destructive [&>span]:text-destructive")}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The handle on a header's right edge: drag it, or use the arrow keys; a double click undoes. */
function Resizer({ f, p }: { f: PageField; p: Page }) {
  const m = useTable();
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={t("pages.resize", { column: m.label(f.name) })}
      tabIndex={0}
      className="absolute -right-1 top-1 z-10 h-6 w-2 cursor-col-resize touch-none select-none rounded-full outline-none after:absolute after:inset-y-1 after:left-[3px] after:w-0.5 after:rounded-full hover:after:bg-ring/50 focus-visible:after:bg-ring"
      onMouseDown={(e) => e.stopPropagation()}
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const start = e.clientX;
        const snap = m.snapshot(e.currentTarget, p);
        // While dragging, only the columns and the table's width move — the DOM directly, a frame at a time. The view
        // is written once, on letting go: written at every step, it drew every row again every step.
        const table = e.currentTarget.closest("table");
        const sizer = table?.closest<HTMLElement>("[data-sizer]");
        let widths = snap.width;
        let frame = 0;
        m.resizing = true;
        const move = (mv: PointerEvent) => {
          widths = m.planned(snap, f, snap.width[f.name]! + mv.clientX - start);
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            for (const [name, w] of Object.entries(widths)) {
              const c = table?.querySelector<HTMLElement>(`col[data-col="${CSS.escape(name)}"]`);
              if (c) c.style.width = `${w}px`;
            }
            const total = Object.values(widths).reduce((sum, w) => sum + w, 0) + ACTIONS;
            if (sizer) sizer.style.width = `max(100%, ${total}px)`;
          });
        };
        const up = () => {
          removeEventListener("pointermove", move);
          removeEventListener("pointerup", up);
          cancelAnimationFrame(frame);
          document.body.style.cursor = "";
          m.resizing = false;
          // Every column as it is drawn: what is saved is what was seen.
          if (widths[f.name] !== snap.width[f.name]) m.setWidths(widths);
        };
        document.body.style.cursor = "col-resize";
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
      }}
      onDoubleClick={() => m.setWidth(f.name, null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const snap = m.snapshot(e.currentTarget, p);
        m.setWidths(m.planned(snap, f, snap.width[f.name]! + (e.key === "ArrowLeft" ? -step : step)));
        e.preventDefault();
      }}
    />
  );
}

/** A column's heading: its icon and name (the name alone when there is room), its menu, its edge to drag. */
function Head({ p, f, dragging, over, setDragging, setOver }: { p: Page; f: PageField; dragging: string | null; over: string | null; setDragging: (name: string | null) => void; setOver: (name: string | null) => void }) {
  const m = useTable();
  const [look] = useSignal(m.look);
  const [columns] = useSignal(m.columns);
  const sorted = look.sort?.field === f.name ? (look.sort.desc ? "desc" : "asc") : null;
  // Too narrow for any of its name — room for no more than "…" — the header is its icon alone, centred, the name in the tooltip.
  const [iconOnly, setIconOnly] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  React.useLayoutEffect(() => {
    const el = button.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      const icon = el.firstElementChild?.getBoundingClientRect().width ?? 16;
      const cs = getComputedStyle(el);
      // The icon, the gap, and some 2 letters' room besides.
      setIconOnly(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) < icon + 6 + 18);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const trigger = (
    <button
      ref={button}
      type="button"
      // Squeezed narrower than its words, the label is cut with "…" — centred only while there is room to centre.
      style={iconOnly ? { justifyContent: "center" } : f.type === "bool" || f.type === "select" ? { justifyContent: "safe center" } : undefined}
      className={`flex h-6 w-full min-w-0 cursor-grab items-center gap-1.5 overflow-hidden rounded-md px-1.5 text-left font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground active:cursor-grabbing ${over === f.name ? "ring-2 ring-ring/40" : ""} ${dragging === f.name ? "opacity-50" : ""}`}
    >
      {columns[f.name]?.icon ? <span className="shrink-0 text-sm leading-none">{columns[f.name]!.icon}</span> : <span className="flex shrink-0">{typeIcon(f.type)}</span>}
      <span className={iconOnly ? "hidden" : "truncate"}>{m.label(f.name)}</span>
      {sorted && <span className="text-foreground">{sorted === "asc" ? ICON.up() : ICON.down()}</span>}
    </button>
  );
  return (
    <th
      className="relative h-8 whitespace-nowrap border-r px-1 text-left align-middle text-xs font-medium text-foreground"
      draggable
      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
      onDragStart={(e) => {
        setDragging(f.name);
        e.dataTransfer.setData("text/plain", f.name);
      }}
      onDragOver={(e) => {
        if (!dragging || dragging === f.name) return;
        e.preventDefault();
        setOver(f.name);
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(e) => {
        e.preventDefault();
        if (dragging && dragging !== f.name) m.move(p, dragging, f.name);
        setDragging(null);
        setOver(null);
      }}
      onDragEnd={() => {
        setDragging(null);
        setOver(null);
      }}
    >
      {/* The name, when the column is too narrow to show it whole. */}
      {iconOnly ? <Tip label={m.label(f.name)}><ColumnMenu p={p} f={f} sorted={sorted}>{trigger}</ColumnMenu></Tip> : <ColumnMenu p={p} f={f} sorted={sorted}>{trigger}</ColumnMenu>}
      <Resizer f={f} p={p} />
    </th>
  );
}

/** A row's "…": delete it. */
function RowActions({ row, size = "size-7" }: { row: Signal<Row>; size?: string }) {
  const m = useTable();
  return (
    <Menu
      align="end"
      trigger={<Button variant="ghost" size="icon" className={`${size} text-muted-foreground`} aria-label={t("pages.row-actions")}>{ICON.more()}</Button>}
      items={[{ label: t("pages.delete-row"), destructive: true, onSelect: () => m.deleting.set(row.peek()) }]}
    />
  );
}

/** One row of the table, drawn again only when it changes. */
const TableRow = React.memo(function TableRow({ p, id, fields }: { p: Page; id: string; fields: PageField[] }) {
  const m = useTable();
  const row = m.store.get(id)!;
  const [now] = useSignal(row);
  const [columns] = useSignal(m.columns);
  return (
    <tr data-row={id} className="border-b transition-colors hover:bg-muted/50">
      {fields.map((f) => (
        <td key={f.name} className="overflow-hidden border-r p-1 align-middle [&:has([role=checkbox])]:pr-1">
          <Cell page={p} field={f} row={row} save={m.save(row)} pay={columns[f.name]?.pay} onPay={() => void m.payFor(row, f)} />
        </td>
      ))}
      <td className="p-1 align-middle">{(p.may.edit || m.mine(now)) && <RowActions row={row} />}</td>
    </tr>
  );
});

/** The rows as a table: fixed columns at the widths chosen, scrolling sideways when they add up to more than there is room for. */
function TableView({ p }: { p: Page }) {
  const m = useTable();
  const [fields] = useSignal(m.shownFields);
  const [fitted] = useSignal(m.fitted);
  const [shown] = useSignal(m.shown);
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  // How wide the card is, kept as it changes, for the columns to fit it.
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => m.resizing || m.room.set(roomIn(el)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const widthOf = (f: PageField) => fitted[f.name] ?? m.widthOf(f);
  const total = fields.reduce((sum, f) => sum + widthOf(f), 0) + ACTIONS;
  return (
    <div className="overflow-x-auto" ref={scroller}>
      <div data-sizer="" style={{ overflowX: "clip", width: `max(100%, ${total}px)` }}>
        <table className="w-full table-fixed caption-bottom text-sm">
          <colgroup>
            {fields.map((f) => <col key={f.name} data-col={f.name} style={{ width: widthOf(f) }} />)}
            {/* The row actions' column takes whatever is left, so every other column is exactly as wide as it was set. */}
            <col />
          </colgroup>
          <thead>
            <tr className="border-b">
              {fields.map((f) => <Head key={f.name} p={p} f={f} dragging={dragging} over={over} setDragging={setDragging} setOver={setOver} />)}
              <th className="h-8 px-1"><ColumnsMenu p={p} /></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => <TableRow key={r.id} p={p} id={r.id} fields={fields} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Rows as cards, for a phone: the row's first column as its heading, the
 * others beneath it with their names, each editable where the table's
 * would be — the same cells, the same rules — and the row's "…".
 */
function ListCard({ p, id, fields }: { p: Page; id: string; fields: PageField[] }) {
  const m = useTable();
  const row = m.store.get(id)!;
  const [now] = useSignal(row);
  const [columns] = useSignal(m.columns);
  const cell = (f: PageField) => <Cell page={p} field={f} row={row} save={m.save(row)} pay={columns[f.name]?.pay} onPay={() => void m.payFor(row, f)} />;
  return (
    <div data-row={id} className="ms-surface rounded-lg border bg-card p-3">
      <div className="flex min-h-9 items-center gap-2">
        <div className="min-w-0 flex-1 font-medium [&_*]:text-base">{fields[0] && cell(fields[0])}</div>
        {(p.may.edit || m.mine(now)) && <RowActions row={row} size="size-9" />}
      </div>
      <dl className="mt-1 grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
        {fields.slice(1).map((f) => (
          <React.Fragment key={f.name}>
            <dt className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="flex shrink-0">{columns[f.name]?.icon ? <span className="text-sm leading-none">{columns[f.name]!.icon}</span> : typeIcon(f.type)}</span>
              <span className="truncate">{m.label(f.name)}</span>
            </dt>
            <dd className="ms-card-value min-w-0">{cell(f)}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}
function ListView({ p }: { p: Page }) {
  const m = useTable();
  const [fields] = useSignal(m.shownFields);
  const [shown] = useSignal(m.shown);
  return <div className="grid gap-2 p-3">{shown.map((r) => <ListCard key={r.id} p={p} id={r.id} fields={fields} />)}</div>;
}

const DAY = 40;
const DAYS = 42;
const MS = 86_400_000;
const dayOf = (v: unknown) => (v ? Date.parse(String(v).slice(0, 10) + "T00:00:00Z") : NaN);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10) + "T00:00:00Z";

/** A row's bar across its days: dragged along, its dates move a whole day at a time. */
function Bar({ p, id, from, startField, endField }: { p: Page; id: string; from: number; startField: PageField; endField?: PageField }) {
  const m = useTable();
  const row = m.store.get(id)!;
  const [now] = useSignal(row);
  const [offset, setOffset] = React.useState(0);
  const title = titleField(p);
  const start = dayOf(now[startField.name]);
  const e0 = endField ? dayOf(now[endField.name]) : NaN;
  const end = Number.isNaN(e0) || e0 < start ? start : e0;
  return (
    <div className="relative h-9">
      <div
        role={p.may.edit ? "button" : undefined}
        tabIndex={p.may.edit ? 0 : undefined}
        className={`absolute top-1 flex h-7 items-center truncate rounded-md border bg-card px-2 text-xs font-medium shadow-xs ${p.may.edit ? "cursor-grab active:cursor-grabbing hover:bg-accent" : ""}`}
        style={{ left: ((start - from) / MS) * DAY + offset + 2, width: ((end - start) / MS + 1) * DAY - 4 }}
        onPointerDown={(e) => {
          if (!p.may.edit) return;
          e.preventDefault();
          const x = e.clientX;
          let moved = 0;
          const move = (mv: PointerEvent) => setOffset((moved = mv.clientX - x));
          const up = () => {
            removeEventListener("pointermove", move);
            removeEventListener("pointerup", up);
            const shift = Math.round(moved / DAY);
            setOffset(0);
            if (!shift) return;
            const patch: Record<string, unknown> = { [startField.name]: iso(start + shift * MS) };
            if (endField && !Number.isNaN(dayOf(now[endField.name]))) patch[endField.name] = iso(end + shift * MS);
            void m.save(row)(patch);
          };
          addEventListener("pointermove", move);
          addEventListener("pointerup", up);
        }}
      >{textOf(title, now[title.name]) || t("pages.untitled")}</div>
    </div>
  );
}

/**
 * Rows as bars across days: from the first date column to the second, or
 * one day. Today is a red line; weekends are shaded.
 */
function TimelineView({ p }: { p: Page }) {
  const m = useTable();
  const [shown] = useSignal(m.shown);
  const [startField, endField] = m.dateFields();
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime();
  const [from, setFrom] = React.useState(today - 14 * MS);
  const days = Array.from({ length: DAYS }, (_, i) => from + i * MS);
  const month = new Date(from + 14 * MS).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const dated = shown.filter((r) => !Number.isNaN(dayOf(r[startField!.name])));
  return (
    <div className="grid">
      <div className="flex h-10 items-center gap-2 border-b px-3">
        <span className="text-sm font-medium">{month}</span>
        <span className="grow" />
        <Button variant="ghost" size="icon" className="size-7" aria-label={t("pages.earlier")} onClick={() => setFrom(from - 7 * MS)}>{ICON.left()}</Button>
        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setFrom(today - 14 * MS)}>{t("pages.today")}</Button>
        <Button variant="ghost" size="icon" className="size-7" aria-label={t("pages.later")} onClick={() => setFrom(from + 7 * MS)}>{ICON.right()}</Button>
      </div>
      <div className="overflow-x-auto">
        <div className="relative" style={{ width: DAYS * DAY }}>
          {/* The days, and their shading, behind the bars. */}
          <div className="absolute inset-0 flex">
            {days.map((d) => {
              const wd = new Date(d).getUTCDay();
              return <div key={d} className={`h-full shrink-0 border-r border-border/50 ${wd === 0 || wd === 6 ? "bg-muted/60" : ""}`} style={{ width: DAY }} />;
            })}
          </div>
          {today >= from && today < from + DAYS * MS && <div className="pointer-events-none absolute inset-y-0 z-10 border-l border-rose-500" style={{ left: ((today - from) / MS) * DAY + DAY / 2 }} />}
          <div className="relative flex h-8 border-b">
            {days.map((d) => (
              <div key={d} className={`flex shrink-0 items-center justify-center text-xs tabular-nums ${d === today ? "font-semibold text-rose-600" : "text-muted-foreground"}`} style={{ width: DAY }}>
                {new Date(d).getUTCDate()}
              </div>
            ))}
          </div>
          <div className="relative min-h-24 py-1">
            {dated.map((r) => <Bar key={r.id} p={p} id={r.id} from={from} startField={startField!} endField={endField} />)}
            {p.may.edit && (
              <div className="relative h-9">
                <button
                  type="button"
                  className="absolute top-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
                  style={{ left: Math.max(0, ((today - from) / MS) * DAY) + 2 }}
                  onClick={() => void m.add({ [startField!.name]: iso(today) })}
                >{ICON.plus()}{t("pages.new-row")}</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A gallery's tile: its picture over its title. */
function Tile({ p, r, f, onOpen }: { p: Page; r: Row; f: PageField; onOpen: () => void }) {
  const title = titleField(p);
  const [url] = useSignal(pictureOf(p.collection, r, f.name, 480));
  return (
    <button type="button" className="group grid gap-1.5 text-left" onClick={onOpen}>
      <span className="block aspect-square overflow-hidden rounded-lg bg-muted">
        {url && <img src={url} alt="" loading="lazy" className="size-full object-cover transition-transform group-hover:scale-[1.02]" />}
      </span>
      {title.name !== f.name && !!r[title.name] && <span className="truncate px-0.5 text-sm">{String(r[title.name])}</span>}
    </button>
  );
}

/** One picture of a gallery, large. */
function Big({ p, r, f }: { p: Page; r: Row; f: PageField }) {
  const title = titleField(p);
  const [big] = useSignal(pictureOf(p.collection, r, f.name, 0));
  return big ? <img src={big} alt={String(r[title.name] ?? "")} className="max-h-[80dvh] max-w-full object-contain" /> : <Skeleton className="h-64 w-full" />;
}

/**
 * The rows as pictures, a grid of them, each its first file column's
 * picture over its title; one opened is shown large, the ones either side
 * a key (or a swipe) away. An editor adds several at once: a row each.
 */
function GalleryView({ p }: { p: Page }) {
  const m = useTable();
  const [list] = useSignal(m.shown);
  const f = m.fileField()!;
  const title = titleField(p);
  const [open, setOpen] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const startX = React.useRef(0);
  const addMany = async () => {
    const files = await pickFiles(true, "image/*");
    if (!files.length) return;
    setBusy(true);
    try {
      // A row each first, one after another, so the pictures keep the order they were chosen in.
      const queue: { file: File; made: Row }[] = [];
      for (const file of files) {
        const made = (await sluurp.collection(p.collection).create(title.type === "text" && title.name !== f.name ? { [title.name]: file.name.replace(/\.[^.]+$/, "") } : {})) as Row;
        queue.push({ file, made });
      }
      // Then the pictures, three at a time, each shown as soon as it is in: one after another, an outing's thirty would take a while.
      const one = async (): Promise<void> => {
        const next = queue.shift();
        if (!next) return;
        const saved = m.keep((await sluurp.collection(p.collection).upload(String(next.made.id), f.name, next.file)) as Row);
        m.rows.set([...(m.rows.peek() ?? []).filter((r) => r.id !== saved.id), saved]);
        return one();
      };
      await Promise.all([one(), one(), one()]);
      await m.load();
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  const step = (by: number) => setOpen((at) => (at === null ? null : (at + by + list.length) % list.length));
  React.useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    if (open === null) return;
    // Before the dialog, which keeps the arrow keys to itself.
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, [open === null, list.length]);
  const r = open === null ? null : list[open];
  return (
    <div className="grid gap-3 p-3">
      {p.may.edit && <div><Button size="sm" variant="outline" disabled={busy} onClick={addMany}>{ICON.plus()}{t("pages.add-pictures")}</Button></div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{list.map((x, i) => <Tile key={x.id} p={p} r={x} f={f} onOpen={() => setOpen(i)} />)}</div>
      <Dialog open={open !== null} onOpenChange={(on) => !on && setOpen(null)}>
        <DialogContent className="max-w-5xl p-2 pt-11 sm:p-3 sm:pt-11">
          <DialogTitle className="sr-only">{r ? String(r[title.name] ?? "") : ""}</DialogTitle>
          {r && (
            <div
              className="relative grid gap-2"
              onTouchStart={(e) => (startX.current = e.touches[0]!.clientX)}
              onTouchEnd={(e) => {
                const dx = e.changedTouches[0]!.clientX - startX.current;
                if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
              }}
            >
              <div className="flex max-h-[80dvh] items-center justify-center overflow-hidden rounded-md bg-muted"><Big p={p} r={r} f={f} /></div>
              <div className="flex items-center gap-2 px-1 text-sm">
                <Button variant="ghost" size="icon" aria-label={t("pages.previous-picture")} onClick={() => step(-1)}>{ICON.chevronLeft()}</Button>
                <span className="min-w-0 flex-1 truncate text-center">{title.name !== f.name ? String(r[title.name] ?? "") : ""}</span>
                <span className="tabular-nums text-muted-foreground">{(open ?? 0) + 1} / {list.length}</span>
                <Button variant="ghost" size="icon" aria-label={t("pages.next-picture")} onClick={() => step(1)}>{ICON.chevronRight()}</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A board card: its title and up to three of its values. */
function Card_({ p, id, by, rest, dragging, setDragging }: { p: Page; id: string; by: PageField; rest: PageField[]; dragging: string | null; setDragging: (id: string | null) => void }) {
  useSignal(people);
  const m = useTable();
  const row = m.store.get(id)!;
  const [now] = useSignal(row);
  const title = titleField(p);
  void by;
  return (
    <article
      data-row={id}
      draggable={p.may.edit}
      onDragStart={(e) => {
        setDragging(id);
        e.dataTransfer.setData("text/plain", id);
      }}
      onDragEnd={() => setDragging(null)}
      className={`grid gap-1.5 rounded-lg border bg-card p-2.5 shadow-xs ${p.may.edit ? "cursor-grab active:cursor-grabbing" : ""} ${dragging === id ? "opacity-50" : ""}`}
    >
      <p className="truncate text-sm font-medium">{textOf(title, now[title.name]) || t("pages.untitled")}</p>
      {rest.length > 0 && (
        <dl className="grid gap-1 text-xs text-muted-foreground">
          {rest.map((f) => {
            const v = now[f.name];
            return (
              <div key={f.name} className="flex items-center gap-2">
                <dt className="w-16 shrink-0 truncate">{m.label(f.name)}</dt>
                <dd className="min-w-0 flex-1 truncate text-foreground">
                  {f.type === "bool" ? (v ? "✓" : "—") : f.type === "select" ? <Pill field={f} value={String(v ?? "")} /> : f.type === "date" ? (v ? String(v).slice(0, 10) : "—") : isPerson(f) ? personName(v) || "—" : v === null || v === undefined || v === "" ? "—" : String(v)}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </article>
  );
}

/** Columns by a select field's values, and one for rows without. */
function BoardView({ p }: { p: Page }) {
  const m = useTable();
  const [shown] = useSignal(m.shown);
  const by = m.boardField()!;
  const title = titleField(p);
  const rest = p.fields.filter((f) => f !== by && f !== title).slice(0, 3);
  const lanes = [...(by.values ?? []), ""];
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  return (
    <div className="flex gap-3 overflow-x-auto p-3">
      {lanes.map((lane) => {
        const inLane = shown.filter((r) => String(r[by.name] ?? "") === lane);
        return (
          <section
            key={lane}
            className={`flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted/50 p-2 transition-colors ${over === lane ? "bg-accent" : ""}`}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOver(lane);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const row = dragging ? m.store.get(dragging) : null;
              setDragging(null);
              if (row && String(row.peek()[by.name] ?? "") !== lane) void m.save(row)({ [by.name]: lane });
            }}
          >
            <header className="flex h-7 items-center gap-2 px-1">
              <span className={`size-2 rounded-full ${lane ? DOTS[tone(by, lane)] : "bg-muted-foreground/30"}`} />
              <span className="truncate text-sm font-medium">{lane || t("pages.no-value", { field: m.label(by.name) })}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{inLane.length}</span>
            </header>
            {inLane.map((r) => <Card_ key={r.id} p={p} id={r.id} by={by} rest={rest} dragging={dragging} setDragging={setDragging} />)}
            {p.may.edit && (
              <button type="button" className="flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-background/70 hover:text-foreground" onClick={() => void m.add({ [by.name]: lane })}>
                {ICON.plus()}{t("pages.new-row")}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

/*
 * In reading mode, a table as a book prints one: its headings and its rows,
 * the values as they read — no views, no search, no count, no column menu,
 * nothing to edit.
 */
function ReadingView({ p }: { p: Page }) {
  const m = useTable();
  const [fields] = useSignal(m.shownFields);
  const [shown] = useSignal(m.shown);
  const still: Page = { ...p, may: { ...p.may, edit: false } };
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b">
            {fields.map((f) => <th key={f.name} scope="col" className="h-8 px-3 text-left text-xs font-medium text-muted-foreground">{m.label(f.name)}</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} className="border-b last:border-b-0">
              {fields.map((f) => <td key={f.name} className="h-9 px-3 py-1 align-middle [&>*]:!justify-start [&>*]:text-left [&>span]:whitespace-normal [&>span]:px-0"><Cell page={still} field={f} row={m.store.get(r.id)!} save={() => {}} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The rows as the view chosen asks: the count of them beneath. */
function Rows({ p }: { p: Page }) {
  const m = useTable();
  const [rows] = useSignal(m.rows);
  const [shown] = useSignal(m.shown);
  const [view] = useSignal(m.view);
  const [isPhone] = useSignal(phone);
  const body = () => {
    if (rows === null) return <div className="p-4"><Skeleton className="h-32 w-full" /></div>;
    // An empty gallery still offers to add pictures.
    if (!rows.length) return view === "gallery" && m.fileField() ? <GalleryView p={p} /> : <div className="p-4"><Empty message={t("pages.empty")} /></div>;
    if (!shown.length) return <div className="p-4"><Empty message={t("pages.no-match")} /></div>;
    if (view === "timeline" && m.dateFields().length) return <TimelineView p={p} />;
    if (view === "board" && m.boardField()) return <BoardView p={p} />;
    if (view === "gallery" && m.fileField()) return <GalleryView p={p} />;
    // On a phone a table is a list: each row a card, its columns one under another, named.
    return isPhone ? <ListView p={p} /> : <TableView p={p} />;
  };
  return (
    <>
      {body()}
      {/* How many, below the rows: what the table holds, and what the search let through. */}
      {rows && rows.length > 0 && (
        <div className="flex h-9 items-center border-t px-4 text-xs tabular-nums text-muted-foreground">
          {shown.length === rows.length ? t("pages.rows", { n: rows.length }) : t("pages.rows-of", { n: shown.length, total: rows.length })}
        </div>
      )}
    </>
  );
}

/** One of a page's tables, as whoever is looking may use it. */
export function TableBlock({ host, table }: { host: Page; table: PageTable }) {
  const m = useModel(`table:${host.id}:${table.collection}`, () => makeTable(host, table));
  const [gone] = useSignal(m.gone);
  const [p] = useSignal(m.page);
  const [reading] = useSignal(readingMode);
  const [rows] = useSignal(m.rows);
  const [pricing] = useSignal(m.pricing);
  const [dropping] = useSignal(m.dropping);
  const [deleting] = useSignal(m.deleting);
  const [columns] = useSignal(m.columns);
  return (
    <TableContext.Provider value={m}>
      {/* Its own boundary: a part loading below never discards this screen's model, made once as it first draws. */}
      <React.Suspense fallback={null}>
      {/* Only light or dark, whatever colours the page around it has taken. Out past the column's edges by 8px. */}
      <div className="ms-table-plain -mx-2">
        {gone ? <Empty message={t("pages.gone")} /> : !p ? <Skeleton className="h-40 w-full" /> : reading ? (
          rows === null ? <Skeleton className="h-32 w-full" /> : (
            <div className="grid gap-3">
              <JoinBar />
              {rows.length > 0 && <ReadingView p={p} />}
            </div>
          )
        ) : (
          <div>
            <Card className="gap-0 overflow-hidden p-0">
              <Toolbar p={p} />
              <Rows p={p} />
            </Card>
            <ColumnsDialog
              open={m.editing}
              page={host}
              table={{ collection: p.collection, fields: p.fields }}
              onSaved={(fields) => {
                // Into the page's own copy too, and told to every drawing of this table.
                const kept = host.tables?.find((x) => x.collection === p.collection);
                if (kept) kept.fields = fields;
                if (host.collection === p.collection) host.fields = fields;
                latest.set(new Map(latest.peek()).set(p.collection, { ...latest.peek().get(p.collection), fields }));
              }}
              onTitles={(next) => latest.set(new Map(latest.peek()).set(p.collection, { ...latest.peek().get(p.collection), columns: next }))}
            />
          </div>
        )}
        <PriceDialog
          field={pricing}
          current={pricing ? columns[pricing.name]?.pay ?? null : null}
          name={pricing ? m.label(pricing.name) : ""}
          onClose={() => m.pricing.set(null)}
          onSave={(pay) => {
            const f = m.pricing.peek();
            m.pricing.set(null);
            if (f) void m.setColumn(f.name, { pay: pay ?? undefined });
          }}
        />
        <Confirm
          open={!!dropping}
          onOpenChange={(on) => !on && m.dropping.set(null)}
          title={t("pages.delete-column")}
          description={t("pages.delete-column-confirm", { column: dropping ? m.label(dropping.name) : "" })}
          action={t("pages.delete-column")}
          destructive
          onAction={() => {
            const f = m.dropping.peek();
            m.dropping.set(null);
            if (f) void m.drop(f);
          }}
        />
        <Confirm
          open={!!deleting}
          onOpenChange={(on) => !on && m.deleting.set(null)}
          title={t("pages.delete-row")}
          description={t("pages.delete-row-confirm")}
          action={t("pages.delete-row")}
          destructive
          onAction={() => {
            const r = m.deleting.peek();
            m.deleting.set(null);
            if (r) void m.remove(r);
          }}
        />
      </div>
    </React.Suspense>
    </TableContext.Provider>
  );
}

/* ------------------------------------------------------------ columns */

/** What types a person making a page chooses from, in their words. */
const TYPES: { value: PageField["type"]; key: Key }[] = [
  { value: "text", key: "pages.type-text" },
  { value: "number", key: "pages.type-number" },
  { value: "bool", key: "pages.type-bool" },
  { value: "date", key: "pages.type-date" },
  { value: "select", key: "pages.type-select" },
  // A choice of Yes and No, made at once: what most of a form's questions are.
  { value: "yesno" as PageField["type"], key: "pages.type-yesno" },
  { value: "url", key: "pages.type-url" },
  { value: "file", key: "pages.type-file" },
  { value: "email", key: "pages.type-email" },
  { value: "relation", key: "pages.type-person" },
];

interface DraftField {
  /** A key of its own, for React: a draft has no name of its own until it is saved. */
  key: string;
  name: string;
  type: PageField["type"];
  values: string[];
  /** For a person column: who may be chosen, and the group when it is one group's people. */
  who: string;
  klass: string;
  /** Its filter as it was, when it is not one the dialog can say in words. */
  filter?: string;
  /** Kept from before: its name and type are fixed now, only a select's values change. */
  kept: boolean;
  /** The column's words, as typed: "Will you come?" — its title over the table and in a form, while its name stays short and fixed. */
  title?: string;
  /** Asked of whoever answers: marked, and counted as not answered until it is. */
  required?: boolean;
}

/** A person column's filter, as the app's choices say it: who, and which group. */
const whoOf = (filter?: string): { who: string; klass?: string } => {
  const found = presetOf(choosable(), filter ?? null);
  return { who: found.value, klass: found.group };
};
/** The filter for a choice of who, and a group when it takes one. */
const filterOf = (who: string, group: string): string | undefined => {
  const preset = choosable().find((x) => x.value === who);
  return preset ? preset.rule(preset.grouped ? group : undefined) ?? undefined : undefined;
};

/** A draft for each column a table has. */
const draftsOf = (fields: PageField[]): DraftField[] =>
  fields.map((f) => ({ key: newId(), name: fieldLabel(f.name), type: f.type, values: f.values ?? [], ...whoOf(f.filter), klass: whoOf(f.filter).klass ?? "", filter: f.filter, kept: true }));

/** The drafts as a table's fields: kept columns keep their names. */
const schemaOf = (drafts: DraftField[], before: PageField[]): PageField[] =>
  drafts
    .filter((f) => f.name.trim())
    .map((f) => ({
      name: f.kept ? before.find((x) => fieldLabel(x.name) === f.name)?.name ?? nameOf(f.name) : nameOf(f.name),
      type: f.type,
      ...(f.type === "select" ? { values: f.values } : {}),
      ...(f.type === "relation"
        ? { relation: users.name, ...(f.who === "custom" ? { filter: f.filter } : filterOf(f.who, f.klass) ? { filter: filterOf(f.who, f.klass) } : {}) }
        : {}),
    }));

/** Whether a column must be answered: a small toggle at the end of its name, a red asterisk when it must. */
function Required({ f, onChange, children }: { f: DraftField; onChange: (on: boolean) => void; children: React.ReactNode }) {
  const [on, setOn] = React.useState(!!f.required);
  return (
    <div className="relative min-w-0 [&_input]:pr-9">
      {children}
      <span className="absolute right-1 top-1/2 -translate-y-1/2">
        <Tip label={t("pages.required")}>
          <Toggle
            pressed={on}
            size="sm"
            className="size-7 min-w-7 p-0 text-base font-semibold leading-none text-muted-foreground/40 hover:text-destructive/70 data-[pressed]:bg-transparent data-[pressed]:text-destructive"
            aria-label={t("pages.required-for", { name: f.title || f.name || "" })}
            onPressedChange={(next) => {
              setOn(next);
              onChange(next);
            }}
          >*</Toggle>
        </Tip>
      </span>
    </div>
  );
}

/** A table's columns, one row each: name, type, and a choice's values or a person's who. */
function ColumnsEditor({ fields }: { fields: Signal<DraftField[]> }) {
  const [list, setList] = useSignal(fields);
  const [klasses, setKlasses] = React.useState<{ id: string; name: string }[]>([]);
  React.useEffect(() => {
    groups().then(setKlasses).catch(() => {});
  }, []);
  const box = React.useRef<HTMLDivElement>(null);
  const set = (i: number, patch: Partial<DraftField>) => setList(list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  // Onto the draft itself, not by replacing it: replacing draws the rows again, and the box being typed into with them.
  const write = (i: number, patch: Partial<DraftField>) => Object.assign(fields.peek()[i]!, patch);
  const typeOptions = TYPES.map((x) => ({ value: x.value, label: t(x.key) }));
  /** Reordered by its handle: the column follows the pointer, taking the place of whichever it passes the middle of. */
  const reorder = dragToReorder(fields, () => [...(box.current?.querySelectorAll<HTMLElement>("[data-column]") ?? [])]);
  return (
    <div className="grid gap-4" ref={box}>
      {list.map((f, i) => (
        // Every column, two lines: what it is called (its kind before it), and how it is taken.
        <div key={f.key} data-column="" className="group/column grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
          {/* Its kind's icon, and — pointed at — the handle it is moved by. */}
          {list.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 cursor-grab touch-none justify-self-center text-muted-foreground active:cursor-grabbing [&_svg]:size-3.5"
              aria-label={t("pages.move-column", { name: f.title || f.name || "" })}
              onPointerDown={reorder(i)}
              onKeyDown={(e) => {
                // By keyboard: up and down arrows move it a place.
                const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
                if (to < 0 || to >= list.length) return;
                e.preventDefault();
                setList(list.map((x, j) => (j === to ? list[i]! : j === i ? list[to]! : x)));
                queueMicrotask(() => box.current?.querySelectorAll<HTMLElement>("[data-column] [data-grip]")[to]?.focus());
              }}
              data-grip=""
            >
              <span className="flex group-hover/column:hidden group-has-[[data-grip]:focus-visible]/column:hidden">{typeIcon(f.type)}</span>
              <span className="hidden group-hover/column:flex group-has-[[data-grip]:focus-visible]/column:flex [&_svg]:size-4">{ICON.grip()}</span>
            </Button>
          ) : (
            <span className="flex justify-center text-muted-foreground [&_svg]:size-3.5">{typeIcon(f.type)}</span>
          )}
          {f.kept ? (
            // A column's name and kind are fixed once it has rows: said, not offered as boxes that cannot be changed.
            <Required f={f} onChange={(required) => write(i, { required })}><Input defaultValue={f.title ?? ""} placeholder={f.name} aria-label={t("pages.column-words", { name: f.name })} onChange={(e) => write(i, { title: e.currentTarget.value })} /></Required>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)_8.5rem_2rem] items-center gap-2">
              <Required f={f} onChange={(required) => write(i, { required })}><Input defaultValue={f.title ?? f.name} placeholder={t("pages.field-words")} aria-label={t("pages.field-name")} onChange={(e) => write(i, { name: e.currentTarget.value, title: e.currentTarget.value })} /></Required>
              <Choice
                value={f.type}
                options={typeOptions}
                onChange={(v) => set(i, v === "yesno" ? { type: "select", values: [t("pages.yes-word"), t("pages.no-word")] } : { type: v as PageField["type"], ...(v === "relation" ? { who: choosable()[0]?.value ?? "anyone" } : {}) })}
              />
              <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={t("pages.remove-field")} onClick={() => setList(list.filter((_, j) => j !== i))}>{ICON.x()}</Button>
            </div>
          )}
          {/* What it offers, under its name: whom it names, or its values. None, no line. */}
          {(f.type === "relation" || f.type === "select") && (
            <>
              <span />
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {f.type === "relation" ? (
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                    <Choice
                      value={f.who}
                      aria-label={t("pages.who-chosen")}
                      options={[...choosable().map((x) => ({ value: x.value, label: x.label() })), ...(f.who === "custom" ? [{ value: "custom", label: t("pages.custom") }] : [])]}
                      onChange={(v) => set(i, { who: v })}
                    />
                    {choosable().find((x) => x.value === f.who)?.grouped ? (
                      <Choice value={f.klass} placeholder={groupWord() || t("pages.pick-group")} aria-label={groupWord() || t("pages.pick-group")} options={klasses.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => set(i, { klass: v })} />
                    ) : <span />}
                  </div>
                ) : (
                  <div className="min-w-0 flex-1"><TagInput defaultValue={f.values} placeholder={t("pages.values-placeholder")} aria-label={t("pages.values")} onValueChange={(values: string[]) => write(i, { values })} /></div>
                )}
              </div>
            </>
          )}
        </div>
      ))}
      {/* Under the names, where a new one will be: in their column, not the icons'. */}
      <div className="mt-1 grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2">
        <span />
        <div>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setList([...list, { key: newId(), name: "", type: "text", values: [], who: "anyone", klass: "", kept: false }])}>{ICON.plus()}{t("pages.add-field")}</Button>
        </div>
      </div>
    </div>
  );
}

/** A table's columns, from its own toolbar. */
export function ColumnsDialog({ open: openSignal, page, table, onSaved, onTitles }: { open: Signal<boolean>; page: Page; table: PageTable; onSaved: (fields: PageField[]) => void; onTitles?: (columns: Record<string, PageColumn>) => void }) {
  const [open, setOpen] = useSignal(openSignal);
  const before = () => page.columns?.[table.collection] ?? {};
  const fields = React.useMemo(
    () => signal<DraftField[]>(draftsOf(table.fields).map((d, i) => ({ ...d, title: before()[table.fields[i]!.name]?.title ?? "", required: !!before()[table.fields[i]!.name]?.required || !!table.fields[i]!.required }))),
    [open, table.fields],
  );
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const drafts = fields.peek().filter((f) => f.name.trim());
      const schema = schemaOf(drafts, table.fields);
      const saved = await sluurp.pages.updateTable(page.id, table.collection, schema);
      // Each column's words, where they say more than its name does.
      const titles: Record<string, PageColumn> = { ...before() };
      schema.forEach((field, i) => {
        const words = drafts[i]!.title?.trim() ?? "";
        const next = { ...titles[field.name] };
        if (words && words !== fieldLabel(field.name)) next.title = words.slice(0, 60);
        else delete next.title;
        if (drafts[i]!.required) next.required = true;
        else delete next.required;
        if (Object.keys(next).length) titles[field.name] = next;
        else delete titles[field.name];
      });
      if (JSON.stringify(titles) !== JSON.stringify(before())) {
        const columns = { ...page.columns, [table.collection]: titles };
        await sluurp.pages.update(page.id, { columns });
        page.columns = columns;
        onTitles?.(titles);
      }
      setOpen(false);
      onSaved(saved.fields);
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{t("pages.edit-columns")}</DialogTitle></DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          {open && <ColumnsEditor fields={fields} />}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("pages.cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("pages.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * What paying for a yes/no column costs, and who is paid: one of the
 * payees online — billing's issuers among them. Or not paid online at all.
 */
function PriceDialog({ field, current, name, onSave, onClose }: { field: PageField | null; current: { payee: string; amount_cents: number } | null; name: string; onSave: (pay: { payee: string; amount_cents: number } | null) => void; onClose: () => void }) {
  const [payees, setPayees] = React.useState<{ value: string; label: string }[]>([]);
  const [payee, setPayee] = React.useState("");
  const [amount, setAmount] = React.useState("");
  // Kept after the dialog is let go, so its words do not change as it fades.
  const [column, setColumn] = React.useState("");
  React.useEffect(() => {
    if (!field) return;
    setColumn(name);
    setPayee(current?.payee ?? "");
    setAmount(current ? (current.amount_cents / 100).toFixed(2) : "");
    sluurp.send("/payments/payees").then((r: { items: { id: string; name: string; online: boolean }[] }) => {
      const online = r.items.filter((x) => x.online).map((x) => ({ value: x.id, label: x.name }));
      setPayees(online);
      setPayee((now) => now || online[0]?.value || "");
      // Without the payments plugin there is nobody to pay: the column says so, as it does with no payee.
    }).catch(() => setPayees([]));
  }, [field]);
  const cents = Math.round(Number(amount.replace(",", ".")) * 100);
  const valid = !!payee && Number.isFinite(cents) && cents >= 50;
  return (
    <Dialog open={!!field} onOpenChange={(on) => !on && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pages.paid-online-title")}</DialogTitle>
          <DialogDescription>{t("pages.paid-online-about", { column })}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {payees.length ? (
            <div className="grid gap-2">
              <Label htmlFor="price-payee">{t("pages.paid-to")}</Label>
              <Choice id="price-payee" value={payee} options={payees} onChange={setPayee} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("pages.no-payees")}</p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="price-amount">{t("pages.price")}</Label>
            <Input id="price-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} placeholder="18.50" className="tabular-nums" />
          </div>
        </div>
        <DialogFooter>
          {current && <Button variant="ghost" className="sm:mr-auto" onClick={() => onSave(null)}>{t("pages.paid-online-stop")}</Button>}
          <Button variant="ghost" onClick={onClose}>{t("pages.cancel")}</Button>
          <Button disabled={!valid} onClick={() => onSave({ payee, amount_cents: cents })}>{t("pages.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
