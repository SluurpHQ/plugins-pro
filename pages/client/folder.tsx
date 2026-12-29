/**
 * Folders: a page that holds pages, and the properties they share.
 *
 * A folder (`kind: "folder"`) is a page of its own — its words, its rules —
 * that lists the pages under it, a row each: each event there is, each
 * room there is to book. What a row shows is the folder's `props`,
 * which every page in it fills in (`values`): a day, a host, how many
 * places there are. A `formula` property is computed rather than filled
 * in, from the page's values and `rows`, the number of rows in its first
 * table — `capacity - rows` is places left, as sign-ups come in.
 *
 * "New" in a folder makes a page from the folder's template, under it: a
 * kind of page made the same way every time, without making a developer
 * write a screen for it.
 */

import * as React from "react";
import { signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { PageBlock, PageDef as Page, PageProp } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DatePicker } from "@/components/sluurp/date-picker";
import { SmartTable } from "@/components/sluurp/smart-table";
import { Tip } from "@/components/sluurp/tip";
import { MagazineFront } from "@sluurp-plugins/blocks/client/magazine.tsx";
import { expression } from "@sluurp-plugins/blocks/client/chart-query.ts";
import { complain, go, href, sluurp, t, type Key } from "@sluurp-plugins/blocks/client/host.tsx";
import { FeedIcon, ICON, typeIcon } from "./icons.tsx";
import { dragToReorder, loadPages, pages, readingMode } from "./state.ts";
import { pageFromTemplate, templates } from "./templates.ts";
import { Choice } from "./ui.tsx";

type Values = NonNullable<Page["values"]>;

/**
 * What a formula may say about a page's table: `rows`, how many there are;
 * `<field>.<value>`, how many have that value (`consent.yes`, `paid.no`);
 * `<field>.sum`, a number field added up. Worked out from the rows once
 * read, by page, and again when asked.
 */
type Tally = Record<string, number>;
export const counted = signal(new Map<string, Tally>());
/** Each page's table, by page, once asked about. */
const tables = new Map<string, string>();
const slug = (v: unknown) => String(v).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
function tally(rows: Record<string, unknown>[], total: number): Tally {
  const out: Tally = { rows: total };
  const add = (key: string, n: number) => (out[key] = (out[key] ?? 0) + n);
  for (const row of rows) {
    for (const [field, v] of Object.entries(row)) {
      if (["id", "created_at", "updated_at", "created_by", "updated_by", "by"].includes(field) || v === null || v === undefined || v === "") continue;
      if (typeof v === "boolean") add(`${field}.${v ? "yes" : "no"}`, 1);
      else if (typeof v === "number") add(`${field}.sum`, v);
      else if (typeof v === "string" && v.length <= 40) add(`${field}.${slug(v)}`, 1);
    }
  }
  return out;
}
const count = (id: string) => {
  const collection = tables.get(id);
  if (!collection) return;
  sluurp
    .collection(collection)
    .list({ perPage: 500 })
    .then((got: { items?: Record<string, unknown>[]; totalItems?: number }) =>
      counted.update((all) => new Map(all).set(id, tally(got.items ?? [], got.totalItems ?? 0))))
    .catch(() => {});
};
function rowsOf(page: Page): () => Tally | undefined {
  if (!tables.has(page.id) && page.collection) {
    tables.set(page.id, page.collection);
    count(page.id);
  }
  return () => counted().get(page.id);
}

/** Count a page's rows again, now: after a sign-up, say. */
export function recount(page: string): void {
  count(page);
}

/**
 * A formula's value for a page; `null` while its rows are being read, or
 * when it does not work out. A count of a value nobody has is 0.
 */
export function formulaValue(prop: PageProp, values: Values, rows: Tally | undefined): number | null {
  const text = prop.formula ?? "";
  if (/\brows\b|[A-Za-z_]\w*\.\w/.test(text) && rows === undefined) return null;
  const counts = Object.fromEntries([...text.matchAll(/[A-Za-z_]\w*\.\w+/g)].map((m) => [m[0], rows?.[m[0]] ?? 0]));
  try {
    const v = expression(text)({ ...values, ...counts, rows: rows?.rows ?? 0 });
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  } catch {
    return null;
  }
}

const title = (p: PageProp) => p.title || p.name.replaceAll("_", " ");

/** How a value reads in a list. */
function shown(prop: PageProp, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (prop.type === "bool") return value ? t("pages.yes") : t("pages.no");
  if (prop.type === "date") {
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(document.documentElement.lang || undefined);
  }
  return String(value);
}

/** A type's id for a page that is one: `page:<id>`. */
export const typeId = (page: Page) => `page:${page.id}`;

/** The page a type id names, when it is a page. */
const typePage = (of: string | undefined, all: () => Page[]) =>
  of?.startsWith("page:") ? all().find((p) => p.id === of.slice(5)) : undefined;

/**
 * The properties a page fills in: its type's — the template it was made
 * from — or, for a page from before types, its folder's.
 */
export function propsOf(page: Page, all: () => Page[]): PageProp[] {
  const type = typePage(page.of, all);
  if (type?.props?.length) return type.props;
  return all().find((f) => f.id === page.parent && f.kind === "folder")?.props ?? [];
}

/** The types there are to list: pages with properties, and templates. */
const typesIn = (all: () => Page[]) =>
  all().filter((p) => p.props?.length || (p.look as { template?: boolean } | undefined)?.template);

/**
 * A `pages` block: the pages of a type (`of`), or those filed under a page
 * (`under`), or both — a row each, the type's properties as columns, sorted
 * by any of them. "New" makes one of that type from its template, filed
 * under the page it is listed for. Whoever may edit the page chooses the
 * type, and designs its properties here, where their columns are.
 *
 * What people keep a list of — their events, their clubs, their rooms — is a
 * type it made and a page with this block on it, not a screen somebody had
 * to write.
 */
export function PagesBlock({ host, block, change }: { host: Page; block: PageBlock & { of?: string; under?: string; view?: string }; change: (next: PageBlock) => void }) {
  const [all] = useSignal(pages);
  const [reading] = useSignal(readingMode);
  const [making, setMaking] = React.useState(false);
  const [designing, setDesigning] = React.useState(false);
  // The page it is on, when the type is that page's own: as just read, not as the list had it.
  const type = typePage(block.of, () => all) ?? (block.of === typeId(host) ? host : undefined);
  const props = type?.props ?? [];
  const editable = !!host.may?.edit;
  // In the order they come; the table sorts them by the heading pressed.
  const inside = all.filter((p) => p.id !== host.id && (!block.of || p.of === block.of) && (!block.under || p.parent === block.under));
  const make = async () => {
    if (making) return;
    setMaking(true);
    try {
      // A template makes it; a type that is not one, from the template its own "New" used — or blank.
      const from = type && (type.look as { template?: boolean } | undefined)?.template ? block.of : type?.template;
      const template = templates().find((tpl) => tpl.id === from);
      const made = { name: t("pages.untitled"), parent: block.under || host.id, ...(block.of ? { of: block.of } : {}) };
      const page = template ? await pageFromTemplate(template, made) : await sluurp.pages.create(made as never);
      loadPages(true);
      go("pages", page.id);
    } catch (error) {
      complain(error);
    } finally {
      setMaking(false);
    }
  };
  // Not yet a list of anything: which type, for whoever may choose.
  if (!block.of && !block.under) {
    if (!editable) return <div />;
    return (
      <div className="not-prose grid gap-2 rounded-lg border border-dashed p-4 text-sm" data-pages-block="">
        <span className="font-medium">{t("pages.list-which")}</span>
        <span className="text-muted-foreground">{t("pages.list-which-hint")}</span>
        <div className="max-w-sm">
          <Choice
            value=""
            placeholder={t("pages.list-type")}
            options={[...typesIn(() => all).map((p) => ({ value: typeId(p), label: p.name })), { value: "new", label: t("pages.list-type-new") }]}
            onChange={async (v) => {
              if (v !== "new") return change({ ...block, of: v } as PageBlock);
              // A new type: a template of its own, under this page, to give properties to.
              try {
                const made = await sluurp.pages.create({ name: t("pages.list-type-name"), parent: host.id } as never);
                await sluurp.pages.update(made.id, { look: { ...(made.look ?? {}), template: true } } as never);
                loadPages(true);
                change({ ...block, of: typeId(made) } as PageBlock);
              } catch (error) {
                complain(error);
              }
            }}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="not-prose grid gap-3" data-pages-block="">
      <div className="flex items-center gap-2">
        {/* How many is said under the table, in its footer. */}
        <span className="flex-1" />
        {editable && block.of?.startsWith("page:") && (
          <Tip label={t("pages.list-properties")}>
            <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={t("pages.list-properties")} onClick={() => setDesigning(true)}>{ICON.settings()}</Button>
          </Tip>
        )}
        {/* A magazine is for articles: offered where the pages are laid out as one, or where the list already is one (to go back). */}
        {editable && (block.view === "magazine" || type?.look?.article) && (
          <Button size="sm" variant="ghost" onClick={() => change({ ...block, view: block.view === "magazine" ? undefined : "magazine" } as PageBlock)}>
            {t(block.view === "magazine" ? "magazine.as-table" : "magazine.as-front")}
          </Button>
        )}
        {editable && <Button size="sm" className="gap-1.5" disabled={making} onClick={make}>{ICON.plus()}{t("pages.folder-new")}</Button>}
      </div>
      {block.view === "magazine" ? <MagazineFront pages={inside} /> : reading ? (
        // Reading: a plain table, to read: no sorting, sizing, links, hovering or count.
        <div className="overflow-x-auto rounded-lg border">
          {/* The outer edge is the box's, rounded; the lines inside are the cells', none doubling it. */}
          <table className="w-full border-collapse text-sm [&_td]:border [&_th]:border [&_tr>*:first-child]:border-l-0 [&_tr>*:last-child]:border-r-0 [&_thead_th]:border-t-0 [&_tbody_tr:last-child>*]:border-b-0">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t("pages.name")}</th>
                {props.map((p) => <th key={p.name} className={`px-3 py-2 font-medium ${p.type === "number" || p.type === "formula" ? "text-right" : ""}`}>{title(p)}</th>)}
              </tr>
            </thead>
            <tbody>
              {inside.map((page) => (
                <tr key={page.id}>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2.5 font-medium">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={page.icon || "icon:hash"} size={16} /></span>
                      <span className="min-w-0">{page.name}</span>
                    </span>
                  </td>
                  {props.map((p) => <td key={p.name} className={`px-3 py-2 ${p.type === "number" || p.type === "formula" ? "text-right tabular-nums" : ""}`}><Value page={page} prop={p} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <SmartTable<Page>
          rows={inside}
          rowKey={(page) => page.id}
          /* Its widths, order and sort kept in this browser, one look per list of pages. */
          storageKey={`pages.${block.of ?? block.under}`}
          empty={t("pages.folder-empty")}
          count={(n) => (n === 1 ? t("pages.folder-count-one") : t("pages.folder-count", { count: n }))}
          columns={[
            {
              key: "name",
              label: t("pages.name"),
              minWidth: 160,
              value: (page) => page.name,
              cell: (page) => (
                <a href={href("pages", page.id)} className="flex min-h-11 items-center gap-2.5 font-medium hover:underline">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted"><FeedIcon icon={page.icon || "icon:hash"} size={16} /></span>
                  <span className="min-w-0 truncate">{page.name}</span>
                </a>
              ),
            },
            ...props.map((p) => ({
              key: p.name,
              label: title(p),
              type: p.type === "number" || p.type === "formula" ? ("number" as const) : p.type === "bool" ? ("bool" as const) : ("text" as const),
              value: (page: Page) => (p.type === "formula" ? formulaValue(p, page.values ?? {}, counted.peek().get(page.id)) : page.values?.[p.name]),
              cell: (page: Page) => <Value page={page} prop={p} />,
            })),
          ]}
        />
      )}
      {type && <PropsDialog key={type.id} type={type} open={designing} onOpenChange={setDesigning} />}
    </div>
  );
}

/** A property's value for a page, as it reads; a formula worked out from the page's rows. */
function Value({ page, prop }: { page: Page; prop: PageProp }) {
  const [tally] = useSignal(prop.type === "formula" ? () => rowsOf(page)() : () => (counted(), undefined));
  if (prop.type !== "formula") return <>{shown(prop, page.values?.[prop.name])}</>;
  const v = formulaValue(prop, page.values ?? {}, tally);
  return <>{v === null ? "…" : String(v)}</>;
}

const PROP_TYPES: PageProp["type"][] = ["text", "number", "date", "bool", "select", "person", "formula"];

/**
 * A type's properties, designed: each a title and a kind, a choice's
 * choices, a formula's sum; added, moved and taken away. A property keeps
 * the key it was made with, since pages hold their values by it.
 */
function PropsDialog({ type, open, onOpenChange }: { type: Page; open: boolean; onOpenChange: (open: boolean) => void }) {
  const list = React.useMemo(() => signal<(PageProp & { key: string })[]>(structuredClone(type.props ?? []).map((p) => ({ ...p, key: Math.random().toString(36).slice(2) }))), [open]);
  const [props, setProps] = useSignal(list);
  const box = React.useRef<HTMLDivElement>(null);
  const reorder = dragToReorder(list, () => [...(box.current?.querySelectorAll<HTMLElement>("[data-prop-row]") ?? [])]);
  const set = (i: number, patch: Partial<PageProp>) => setProps(props.map((p, at) => (at === i ? { ...p, ...patch } : p)));
  // Onto the property itself, not by replacing it: replacing draws the rows again, and the box typed into with them.
  const write = (i: number, patch: Partial<PageProp>) => Object.assign(list.peek()[i]!, patch);
  const keyOf = (text: string) => {
    const base = text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "property";
    let key = base;
    for (let n = 2; props.some((p) => p.name === key); n++) key = `${base}_${n}`;
    return key;
  };
  const save = async () => {
    try {
      // A property made here is named after its title as it was saved; one there before keeps its key.
      const kept = new Set((type.props ?? []).map((p) => p.name));
      const named = new Set<string>();
      const out = list.peek().map(({ key: _, ...p }) => {
        let name = p.name;
        if (!kept.has(name)) {
          const base = (p.title ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "property";
          name = base;
          for (let n = 2; kept.has(name) || named.has(name); n++) name = `${base}_${n}`;
        }
        named.add(name);
        return { ...p, name, title: p.title || name };
      });
      const saved = await sluurp.pages.update(type.id, { props: out } as never);
      type.props = saved.props;
      onOpenChange(false);
      loadPages(true);
    } catch (error) {
      complain(error);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("pages.list-properties-of", { name: type.name })}</DialogTitle>
          <DialogDescription>{t("pages.list-properties-hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[60vh] gap-4 overflow-y-auto" ref={box}>
          {/* As Edit columns lays a column out: its kind's icon (the handle it is dragged by), then its name, kind and removal; a formula or its choices under the name. */}
          {props.map((p, i) => {
            const more = p.type === "select" || p.type === "formula";
            return (
              <div key={p.key} className="group/prop grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2" data-prop-row="">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 cursor-grab touch-none justify-self-center text-muted-foreground active:cursor-grabbing [&_svg]:size-3.5"
                  aria-label={t("pages.move-column", { name: p.title || p.name })}
                  data-grip=""
                  onPointerDown={reorder(i)}
                  onKeyDown={(e) => {
                    // By keyboard: up and down arrows move it a place.
                    const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
                    if (to < 0 || to >= props.length) return;
                    e.preventDefault();
                    setProps(props.map((x, j) => (j === to ? props[i]! : j === i ? props[to]! : x)));
                    queueMicrotask(() => box.current?.querySelectorAll<HTMLElement>("[data-prop-row] [data-grip]")[to]?.focus());
                  }}
                >
                  <span className="flex group-hover/prop:hidden group-has-[[data-grip]:focus-visible]/prop:hidden">{typeIcon(p.type)}</span>
                  <span className="hidden group-hover/prop:flex group-has-[[data-grip]:focus-visible]/prop:flex [&_svg]:size-4">{ICON.grip()}</span>
                </Button>
                <div className="grid grid-cols-[minmax(0,1fr)_8.5rem_2rem] items-center gap-2">
                  <Input defaultValue={p.title ?? p.name} aria-label={t("pages.name")} onChange={(e) => write(i, { title: e.currentTarget.value })} />
                  <Choice value={p.type} options={PROP_TYPES.map((kind) => ({ value: kind, label: t(`pages.prop-${kind}` as Key) }))} onChange={(v) => set(i, { type: v as PageProp["type"] })} />
                  <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label={t("pages.prop-remove")} onClick={() => setProps(props.filter((_, at) => at !== i))}>{ICON.x()}</Button>
                </div>
                {more && <span />}
                {more && (
                  <Input
                    defaultValue={p.type === "formula" ? p.formula ?? "" : (p.values ?? []).join(", ")}
                    placeholder={p.type === "formula" ? "cost * rows" : t("pages.prop-choices")}
                    aria-label={p.type === "formula" ? t("pages.prop-formula") : t("pages.prop-choices")}
                    className={p.type === "formula" ? "font-mono text-xs" : ""}
                    onChange={(e) => {
                      const raw = e.currentTarget.value;
                      write(i, p.type === "formula" ? { formula: raw } : { values: raw.split(",").map((v) => v.trim()).filter(Boolean) });
                    }}
                  />
                )}
              </div>
            );
          })}
          {/* Under the names, where a new one will be: in their column, not the icons'. */}
          <div className="mt-1 grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2">
            <span />
            <div>
              <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setProps([...props, { key: Math.random().toString(36).slice(2), name: keyOf(t("pages.prop-new")), title: t("pages.prop-new"), type: "text" }])}>
                {ICON.plus()}
                {t("pages.prop-add")}
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("pages.cancel")}</Button>
          <Button onClick={save}>{t("pages.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Every value sits in a quiet field — no border until pointed at or typed in — so a page's properties read as a
// list of facts, not a form, and a value typed and one computed line up at the same inset.
const QUIET = "h-9 w-full max-w-none border-transparent bg-transparent shadow-none hover:bg-background focus-visible:bg-background";
const STILL = "flex h-9 min-w-0 items-center truncate px-3";

/** One property's value, filled in by whoever may edit the page; a formula worked out. */
function PropValue({ prop, value, values, rows, editable, save }: { prop: PageProp; value: unknown; values: Values; rows: Tally | undefined; editable: boolean; save: (name: string, value: Values[string]) => void }) {
  if (prop.type === "formula") {
    const v = formulaValue(prop, values, rows);
    return <span className={`${STILL} tabular-nums font-medium`}>{v === null ? "…" : String(v)}</span>;
  }
  if (!editable) return <span className={STILL}>{shown(prop, value) || "—"}</span>;
  if (prop.type === "bool") return <span className={STILL}><Switch checked={!!value} onCheckedChange={(on) => save(prop.name, on)} /></span>;
  if (prop.type === "select") {
    return <Choice value={String(value ?? "")} onChange={(v) => save(prop.name, v)} options={(prop.values ?? []).map((v) => ({ value: v, label: v }))} placeholder={title(prop)} className={QUIET} />;
  }
  if (prop.type === "date") {
    return <DatePicker value={value ? new Date(String(value)) : null} onValueChange={(d) => save(prop.name, d ? d.toISOString().slice(0, 10) : null)} placeholder="—" className={QUIET} />;
  }
  return (
    <Input
      defaultValue={String(value ?? "")}
      type={prop.type === "number" ? "number" : "text"}
      placeholder="—"
      className={`${QUIET} ${prop.type === "number" ? "tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" : ""}`}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        save(prop.name, prop.type === "number" ? (raw === "" ? null : Number(raw)) : raw);
      }}
    />
  );
}

/**
 * A page's values for its folder's properties, under its title: filled in
 * by whoever may edit the page, shown to everyone who reads it. Formulas
 * are computed, not filled in.
 */
export function PropsPanel({ page, props, onSaved }: { page: Page; props: PageProp[]; onSaved: (p: Page) => void }) {
  const editable = !!page.may?.edit;
  const [values, setValues] = React.useState<Values>({ ...(page.values ?? {}) });
  const [rows] = useSignal(rowsOf(page));
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = React.useRef(values);
  const save = (name: string, value: Values[string]) => {
    const next = { ...latest.current, [name]: value };
    latest.current = next;
    setValues(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        onSaved(await sluurp.pages.update(page.id, { values: latest.current } as never));
      } catch (error) {
        complain(error);
      }
    }, 400);
  };
  if (!props.length) return null;
  return (
    // As many columns as fit at 20rem each — one on a phone, two on a page — every label as wide as the others.
    <div className="not-prose grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-x-8 text-sm" data-page-props="">
      {props.map((prop) => (
        <div key={prop.name} className="grid min-w-0 grid-cols-[7.5rem_minmax(0,1fr)] items-center">
          <span className="truncate text-muted-foreground">{title(prop)}</span>
          <div className="min-w-0"><PropValue prop={prop} value={values[prop.name]} values={values} rows={rows} editable={editable} save={save} /></div>
        </div>
      ))}
    </div>
  );
}
