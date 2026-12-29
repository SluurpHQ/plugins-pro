// A migration's "pages" section (or an import's): pages made with their tables and rows, once each.
//
//   { "pages": [{ "id": "trips", "name": "Trips", "fields": [...], "rows": [...], "blocks": [{ "type": "table" }] }] }
//
// A page already there is let be, unless it says `merge`: then where it is filed, its folder, values, template,
// navigation, sign-ups and look are taken as given; its words and rows stay.
import { one, rulesFor, type Page } from "./server/core.ts";
import * as w from "./server/write.ts";

const by = { name: "by", type: "relation", relation: "_users" };

function merged(ctx: any, page: Page, s: any) {
  if (s.parent && s.parent !== page.id) page.parent = s.parent;
  if (s.kind) page.kind = w.checkedKind(s.kind);
  if (s.icon) page.icon = w.checkedIcon(s.icon);
  if (s.props?.length) page.props = w.checkedProps(s.props);
  if (s.values && Object.keys(s.values).length) page.values = w.checkedValues({ ...(page.values ?? {}), ...s.values });
  if (s.template) page.template = w.checkedTemplate(s.template);
  if (s.of) page.of = w.checkedTemplate(s.of);
  if (s.nav) page.nav = true;
  if (s.look) page.look = w.checkedLook(s.look);
  if (s.join != null) {
    page.join = w.checkedJoin(s.join);
    w.ensureTables(ctx, page);
    const schema: any[] = ctx.collections.get(page.collection).schema;
    ctx.collections.update(page.collection, {
      schema: page.join && !schema.some((f) => f.name === "by") ? [...schema, by] : schema,
      rules: rulesFor(page, page.collection),
    });
  }
}

function made(ctx: any, s: any): Page {
  const fields: any[] = [...(s.fields ?? [])];
  if (s.join != null && !fields.some((f) => f?.name === "by")) fields.push(by);
  const page: Page = {
    id: s.id,
    collection: `_page_${s.id}`,
    parent: s.parent ?? "",
    name: w.named(s.name),
    icon: w.checkedIcon(s.icon),
    description: s.description ?? "",
    kind: w.checkedKind(s.kind),
    props: w.checkedProps(s.props ?? []),
    values: w.checkedValues(s.values ?? {}),
    template: w.checkedTemplate(s.template),
    of: w.checkedTemplate(s.of),
    nav: s.nav === true,
    join: w.checkedJoin(s.join),
    read: s.read ?? null,
    edit: s.edit ?? null,
    created_by: s.created_by ?? "",
    created_at: ctx.now(),
    cover: s.cover ? w.checkedCover(null, s.cover) : undefined,
    look: s.look ? w.checkedLook(s.look) : undefined,
  };
  // A table block naming no table is the page's first.
  page.blocks = w.checkedBlocks(page, (s.blocks ?? []).map((b: any) => (b?.type === "table" && b.table === undefined ? { ...b, table: page.collection } : b)));
  if (s.columns) page.columns = w.checkedColumns(page, s.columns);
  ctx.collections.create({ name: page.collection, schema: fields, rules: rulesFor(page, page.collection) });
  const rows = ctx.collection(page.collection);
  for (const row of s.rows ?? []) rows.create(row);
  return page;
}

export default (ctx: any) => {
  const seeds: any[] = Array.isArray(ctx.body) ? ctx.body : [];
  const pages: Page[] = [];
  const before = new Map<string, string>();
  let count = 0;
  for (const s of seeds) {
    const there = pages.find((p) => p.id === s.id) ?? one(ctx, String(s.id ?? ""));
    if (there && !pages.includes(there)) (pages.push(there), before.set(there.id, JSON.stringify(w.serialize(there))));
    if (there) {
      if (!s.merge) continue;
      merged(ctx, there, s);
    } else {
      pages.push(made(ctx, s));
    }
    count++;
  }
  w.save(ctx, pages, before);
  return { pages: count };
};
