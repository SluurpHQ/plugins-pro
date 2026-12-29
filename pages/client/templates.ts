/**
 * Page templates: a page to start others from.
 *
 * A template is what a kind of page always has — a room's bookings, a
 * helpdesk, a teaching plan: its words, its data tables with their columns,
 * titles, icons and views, its look and cover, sometimes a few rows to
 * start with. A page made from one is an ordinary page, its own from then
 * on; the template is not linked to it.
 *
 * Templates come two ways. An app offers its own (`configurePages({
 * templates })`), written as data. And any page can be made one — "Use as a
 * template" in its menu marks it (`look.template`), and it is offered
 * beside the app's from then on, as it stands. A page made from a template
 * is filed in a folder of the template's name, where the app files pages.
 */

import type { PageBlock, PageColumn, PageDef, PageField, PageLook, PageView } from "@sluurp/client";
import { appTemplates, fileUnder, sluurp } from "@sluurp-plugins/blocks/client/host.tsx";
import { pages } from "./state.ts";

/** One of a template's data tables. */
export interface TemplateTable {
  fields: PageField[];
  /** Column titles and icons, by field name. */
  columns?: Record<string, PageColumn>;
  /** Saved views; the first is how it opens. */
  views?: PageView[];
  /** Rows to start with. */
  rows?: Record<string, unknown>[];
}

export interface PageTemplate {
  id: string;
  name: string;
  icon: string;
  description?: string;
  /** The sidebar folder pages made from it are filed in; its name by default. */
  folder?: string;
  /**
   * The page's blocks. A data table's block says which of `tables` it shows
   * by index: `{ type: "table", table: "#0" }`.
   */
  blocks: PageBlock[];
  tables: TemplateTable[];
  look?: PageLook;
  cover?: PageDef["cover"];
  /** Sign-ups, as each page made from it takes them. */
  join?: PageDef["join"];
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** A page as a template: its words, tables and look, without its rows. */
export function templateOf(page: PageDef): PageTemplate {
  const index = new Map(page.tables.map((table, i) => [table.collection, i]));
  return {
    id: `page:${page.id}`,
    name: page.name,
    icon: page.icon,
    description: page.description,
    blocks: page.blocks.map((b) => (b.type === "table" && b.table && index.has(b.table) ? { ...b, table: `#${index.get(b.table)}` } : b)),
    tables: page.tables.map((table) => ({
      fields: table.fields,
      columns: page.columns?.[table.collection],
      views: page.views?.[table.collection],
    })),
    look: { ...page.look, template: false } as PageLook,
    cover: page.cover ?? null,
    join: page.join ?? null,
  };
}

/** Every template on offer: the app's, then the pages marked as templates. */
// A function, read as needed — reactive where it is read — rather than a
// computed made at load: this module and the page view import each other.
export const templates = (): PageTemplate[] => [
  // What the app offers, as it gave them to configurePages (typed here: the block editor does not know templates).
  ...(appTemplates() as PageTemplate[]),
  ...pages()
    .filter((p) => (p.look as PageLook & { template?: boolean })?.template)
    .map((p) => ({ id: `page:${p.id}`, name: p.name, icon: p.icon, description: p.description, blocks: [], tables: [] })),
];

/** The whole of a template, reading a page-made one in full. */
async function full(template: PageTemplate): Promise<PageTemplate> {
  if (!template.id.startsWith("page:") || template.tables.length) return template;
  return templateOf(await sluurp.pages.read(template.id.slice(5)));
}

/**
 * A new page from a template, named and set as asked: its tables made,
 * its words placed with them, its views, columns, look and cover given, its
 * starting rows written, and the page filed in the template's folder.
 */
export async function pageFromTemplate(
  chosen: PageTemplate,
  made: { name: string; icon?: string; description?: string; read?: string | null; edit?: string | null; parent?: string; of?: string },
): Promise<PageDef> {
  const template = await full(chosen);
  const [first, ...more] = template.tables;
  let page = await sluurp.pages.create({
    name: made.name,
    icon: made.icon ?? template.icon,
    description: made.description ?? template.description ?? "",
    ...(first ? { fields: first.fields } : {}),
    ...(made.read !== undefined ? { read: made.read } : {}),
    ...(made.edit !== undefined ? { edit: made.edit } : {}),
    ...(made.parent ? { parent: made.parent } : {}),
    // A page of the type the template is, when it is a page: its properties
    // are the ones this page fills in.
    of: made.of ?? (chosen.id.startsWith("page:") ? chosen.id : ""),
    ...(template.join ? { join: template.join } : {}),
  });
  const collections = [page.collection];
  for (const table of more) collections.push((await sluurp.pages.addTable(page.id, table.fields)).collection);

  const blocks = template.blocks.map((b) => {
    const at = b.type === "table" && b.table?.startsWith("#") ? Number(b.table.slice(1)) : -1;
    return { ...b, id: uid(), ...(at >= 0 ? { table: collections[at] } : {}) };
  });
  const views: Record<string, PageView[]> = {};
  const columns: Record<string, Record<string, PageColumn>> = {};
  template.tables.forEach((table, i) => {
    // One collection made for each table, in order.
    const name = collections[i]!;
    if (table.views?.length) views[name] = table.views.map((v) => ({ ...v, id: uid() }));
    if (table.columns) columns[name] = table.columns;
  });
  page = await sluurp.pages.update(page.id, {
    ...(blocks.length ? { blocks } : {}),
    ...(Object.keys(views).length ? { views } : {}),
    ...(Object.keys(columns).length ? { columns } : {}),
    ...(template.look ? { look: { ...template.look, template: false } as PageLook } : {}),
    ...(template.cover !== undefined ? { cover: template.cover } : {}),
  });
  for (const [i, table] of template.tables.entries()) {
    for (const row of table.rows ?? []) await sluurp.collection(collections[i]!).create(row).catch(() => {});
  }
  // In a folder page it is filed already; otherwise in the sidebar folder of its kind.
  if (!made.parent) fileUnder(page.id, template.folder ?? template.name);
  return page;
}
