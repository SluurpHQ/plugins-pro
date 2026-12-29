// Writing pages: what a page may say, kept a row a page — only the rows a write changed. Ported from Sluurp's
// src/pages.rs (create, update, delete), which it replaces.
import { linksIn, mayEdit, one, publishesOf, q, rulesFor, tablesOf, tagsIn, wordsOf, type Member, type Page } from "./core.ts";

const bad = (message: string) => new HttpError(400, message);
const chars = (s: string) => Array.from(s).length;
const nameOk = (v: unknown) => v == null || (typeof v === "string" && v.length > 0 && v.length <= 40 && /^[A-Za-z0-9_]+$/.test(v));

/** A page as Sluurp keeps it: its keys in their order, the empty ones left out. */
export function serialize(p: Page): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, v: unknown, skip: boolean) => {
    if (!skip) out[k] = v;
  };
  const empty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);
  put("id", p.id, false);
  put("name", p.name, false);
  put("icon", p.icon ?? "", false);
  put("description", p.description ?? "", false);
  put("collection", p.collection, false);
  for (const k of ["parent", "kind", "props"] as const) put(k, p[k], empty(p[k]));
  put("values", p.values, !p.values || !Object.keys(p.values).length);
  for (const k of ["template", "of"] as const) put(k, p[k], empty(p[k]));
  put("nav", true, !p.nav);
  put("join", p.join, p.join == null);
  for (const k of ["live", "tables", "blocks"] as const) put(k, p[k], empty(p[k]));
  for (const k of ["views", "columns", "cover", "look", "share"] as const) put(k, p[k], p[k] == null);
  put("read", p.read ?? null, false);
  put("edit", p.edit ?? null, false);
  put("members", p.members, empty(p.members));
  put("created_by", p.created_by ?? "", false);
  put("created_at", p.created_at ?? "", false);
  for (const k of ["updated_at", "editors", "published", "published_id"] as const) put(k, p[k], empty(p[k]));
  return out;
}

/** What a page keeps in columns beside its data, for SQL to find it by: who may read and change it, its tables,
 * its words (searchable, as written and as published), its topics and the pages it links to. Spaced lists
 * (` a b `), so `viewers ~ " me "` finds one. */
export function columnsOf(ctx: any, p: Page): Record<string, unknown> {
  const spaced = (xs: string[]) => (xs.length ? ` ${xs.join(" ")} ` : "");
  const texts = (blocks: any[] | undefined) => (blocks ?? []).map(wordsOf);
  const words = (name: string, description: string | undefined, blocks: any[] | undefined) => [name, description ?? "", ...texts(blocks)].join("\n");
  const own = texts(p.blocks).join("\n");
  const published = p.published ? publishesOf(ctx, p.id)[0] : undefined;
  return {
    kind: p.kind ?? "",
    collection: p.collection,
    maker: p.created_by ?? "",
    read: p.read ?? null,
    edit: p.edit ?? null,
    share: p.share ?? "",
    viewers: spaced((p.members ?? []).map((m) => m.id)),
    writers: spaced((p.members ?? []).filter((m) => m.role === "edit").map((m) => m.id)),
    tables: spaced(tablesOf(p)),
    links: spaced([...new Set(linksIn(own).map((l) => l.toLowerCase().replace(/\s+/g, " ")))]),
    tags: spaced([...new Set((p.blocks ?? []).flatMap((b) => tagsIn(typeof b?.text === "string" ? b.text : "")))]),
    words: words(p.name, p.description, p.blocks),
    // What a reader finds: the words as last published, or as written where it never was.
    pub_words: published ? words(published.name, published.description, published.blocks) : words(p.name, p.description, p.blocks),
    boards: (p.blocks ?? []).some((b) => b?.type === "board"),
  };
}

/** How each page was as read: what `save` compares against. Only the pages read are written, or deleted. */
export const track = (pages: Page[]) => new Map(pages.map((p) => [p.id, JSON.stringify(serialize(p))]));

/** The pages written back: those changed, those new (after the last), those gone deleted. */
export function save(ctx: any, pages: Page[], before: Map<string, string>) {
  const rows = ctx.collection("_pages");
  let last = -1;
  for (const r of rows.list({ sort: "-position", perPage: 1 }).items) last = Number(r.position ?? 0);
  const here = new Set<string>();
  for (const p of pages) {
    here.add(p.id);
    const data = serialize(p);
    const was = before.get(p.id);
    if (was === JSON.stringify(data)) continue;
    const row = { name: p.name, parent: p.parent ?? "", data, ...columnsOf(ctx, p) };
    if (was === undefined) rows.create({ id: p.id, position: ++last, ...row });
    else rows.update(p.id, row);
  }
  for (const id of before.keys()) if (!here.has(id)) rows.delete(id);
}

/** Mark a page changed now, by the caller. */
export function touched(ctx: any, page: Page) {
  page.updated_at = ctx.now();
  const who = ctx.auth.superuser ? null : ctx.auth.id;
  if (who) page.editors = [who, ...(page.editors ?? []).filter((e) => e !== who)].slice(0, 20);
}

export function named(name: unknown): string {
  const n = String(name ?? "").trim();
  if (!n || chars(n) > 80) throw bad("a page needs a name, of at most 80 characters");
  return n;
}

export function checkedKind(kind: unknown): string {
  const k = String(kind ?? "").trim();
  if (k === "" || k === "page") return "";
  if (k === "folder") return "folder";
  throw bad(`no such kind of page as ${JSON.stringify(k)}`);
}

/** An emoji, `icon:<name>`, or `svg:<svg…>` of one's own (drawn through the app's sanitiser); held to a size. */
export function checkedIcon(icon: unknown): string {
  const i = String(icon ?? "").trim();
  const most = i.startsWith("svg:") ? 8000 : 80;
  if (chars(i) > most) throw bad(most > 80 ? "an SVG icon is at most 8,000 characters" : "an icon is an emoji or a name");
  return i;
}

const PROP_TYPES = ["text", "number", "date", "bool", "select", "person", "formula"];

/** A folder's properties: named as fields are, of a known type, and few. */
export function checkedProps(props: any[]): any[] {
  if (props.length > 30) throw bad("a folder has at most 30 properties");
  const names = new Set<string>();
  for (const p of props) {
    const name = typeof p?.name === "string" ? p.name : "";
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(name) || name === "rows") {
      throw bad(`${JSON.stringify(name)} is not a property name: lower case letters, digits and _, and not "rows"`);
    }
    if (names.has(name)) throw bad(`two properties called ${name}`);
    names.add(name);
    const kind = typeof p.type === "string" ? p.type : "";
    if (!PROP_TYPES.includes(kind)) throw bad(`no such property type as ${JSON.stringify(kind)}`);
    if (kind === "formula" && (typeof p.formula !== "string" || !p.formula.trim() || p.formula.length > 500)) {
      throw bad(`${name} needs a formula, of at most 500 characters`);
    }
    if (typeof p.title === "string" && chars(p.title) > 60) throw bad("a property's title is at most 60 characters");
  }
  if (JSON.stringify(props).length > 16_000) throw bad("that is more than a folder keeps about its properties");
  return props;
}

/** A page's values for its folder's properties: plain, and not a database. */
export function checkedValues(values: Record<string, unknown>): Record<string, unknown> {
  if (Object.keys(values).length > 60 || JSON.stringify(values).length > 16_000) throw bad("that is more than a page keeps as its values");
  if (Object.values(values).some((v) => v !== null && typeof v === "object")) throw bad("a value is a word, a number, a date or yes or no");
  return values;
}

export function checkedTemplate(template: unknown): string {
  const t = String(template ?? "").trim();
  if (t.length > 60) throw bad("a template is named by its id");
  return t;
}

/** Sign-ups: who may add a row without editing the page, how many there may be, which value says whether it is
 * open, and the field naming who a row is for (the joiner, or somebody they answer for, `via`). */
export function checkedJoin(join: any): any | null {
  if (join == null) return null;
  const rule = typeof join.rule === "string" ? join.rule.trim() : "";
  if (!rule || rule.length > 500) throw bad("sign-ups need a rule saying who may join, of at most 500 characters");
  const limit = join.limit;
  const limitOk = limit == null || (typeof limit === "number" && Number.isInteger(limit) && limit >= 0) || nameOk(limit);
  if (!limitOk || !nameOk(join.open) || !nameOk(join.self?.field)) {
    throw bad("a sign-up's limit is a number or a value's name; open and self name a value and a field");
  }
  if (typeof join.label === "string" && chars(join.label) > 40) throw bad("a sign-up's button says at most 40 characters");
  const via = typeof join.self?.via === "string" ? join.self.via : "";
  if (via && (via.split(".").length !== 3 || !via.split(".").every(nameOk))) throw bad("self.via is collection.field.field: guardians.person.guardian");
  return join;
}

/** People let in by name: known roles, ids that could be ids, not too many. */
export function checkedMembers(members: any[]): Member[] {
  if (members.length > 200) throw bad("a page lets in at most 200 people by name");
  const out: Member[] = [];
  for (const m of members) {
    if (typeof m?.id !== "string" || typeof m?.role !== "string") throw bad("a member is { id, role }");
    if (m.role !== "view" && m.role !== "edit") throw bad(`no such role as ${JSON.stringify(m.role)}`);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(m.id)) throw bad(`${JSON.stringify(m.id)} is not somebody`);
    const at = out.findIndex((x) => x.id === m.id);
    if (at >= 0) out.splice(at, 1);
    out.push({ id: m.id, role: m.role });
  }
  return out;
}

/** A cover: a colour, a gradient or gallery picture by name, a link, or the uploaded one as it was — never CSS. */
export function checkedCover(before: any, cover: any): any {
  const kind = typeof cover?.kind === "string" ? cover.kind : "";
  const value = typeof cover?.value === "string" ? cover.value : "";
  const num = (v: unknown, or: number) => (typeof v === "number" ? v : or);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const ok =
    kind === "color" ? value.length <= 9 && /^#[0-9A-Fa-f]*$/.test(value)
    : kind === "gradient" || kind === "gallery" ? /^[A-Za-z0-9-]{1,32}$/.test(value)
    : kind === "link" ? value.length <= 2000 && (value.startsWith("https://") || value.startsWith("http://"))
    : kind === "upload" ? before?.kind === "upload" && before?.value === value
    : false;
  if (!ok) throw bad(`that is not a cover: ${kind} ${JSON.stringify(value)}`);
  const kept: any = { kind, value, y: clamp(num(cover.y, 50), 0, 100), inside: cover.inside === true };
  const zoom = clamp(num(cover.zoom, 1), 0.8, 3);
  if (zoom !== 1) Object.assign(kept, { zoom, x: clamp(num(cover.x, 50), 0, 100) });
  // Its colours as read from it (the header's, and the one under the title), kept with it so a page opens in them.
  const rgb = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
  if (rgb(cover.colours?.top) && rgb(cover.colours?.title)) kept.colours = { top: cover.colours.top, title: cover.colours.title };
  return kept;
}

export const BLOCK_TYPES = ["text", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "callout", "divider", "code", "table", "html", "grid", "contents", "chart", "action", "pages", "board", "figure", "pullquote", "math"];
export const MAX_BLOCKS = 500;
export const MAX_BLOCK_TEXT = 20_000;
// An HTML block is a whole document (a slide deck, a small game), shown in a sandboxed frame.
const MAX_BLOCK_HTML = 300_000;
const MAX_BOARD_ITEMS = 2_000;
const MAX_BOARD_TEXT = 2_000;

/** Blocks: known kinds, text of a sane length, and tables that are the page's own. */
export function checkedBlocks(page: Page, blocks: any[]): any[] {
  if (blocks.length > MAX_BLOCKS) throw bad(`a page has at most ${MAX_BLOCKS} blocks`);
  const tables = tablesOf(page);
  for (const block of blocks) {
    const kind = typeof block?.type === "string" ? block.type : "";
    if (!BLOCK_TYPES.includes(kind)) throw bad(`no such block as ${JSON.stringify(kind)}`);
    const most = kind === "html" ? MAX_BLOCK_HTML : MAX_BLOCK_TEXT;
    if (typeof block.text === "string" && chars(block.text) > most) throw bad(`a ${kind} block holds at most ${most} characters`);
    if (kind === "table" && !(typeof block.table === "string" && tables.includes(block.table))) throw bad("a table block names one of the page's own tables");
    if (kind === "board") {
      const items: any[] = Array.isArray(block.board?.items) ? block.board.items : [];
      const links: any[] = Array.isArray(block.board?.links) ? block.board.links : [];
      if (items.length + links.length > MAX_BOARD_ITEMS) throw bad(`a board holds at most ${MAX_BOARD_ITEMS} things`);
      if ([...items, ...links].some((i) => typeof i?.text === "string" && chars(i.text) > MAX_BOARD_TEXT)) throw bad(`a board's note holds at most ${MAX_BOARD_TEXT} characters`);
    }
    if (kind === "pages" && ["of", "under"].some((k) => typeof block[k] === "string" && block[k].length > 60)) throw bad("a pages block names a type and a page by their ids");
  }
  return blocks;
}

/** Column titles and icons: for the page's own tables, short, and few. */
export function checkedColumns(page: Page, columns: any): any {
  const tables = tablesOf(page);
  if (!columns || typeof columns !== "object" || Array.isArray(columns)) throw bad("columns are an object of objects, by table");
  for (const [table, fields] of Object.entries<any>(columns)) {
    if (!tables.includes(table)) throw bad(`${table} is not one of the page's tables`);
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw bad("a table's columns are an object, by field");
    for (const column of Object.values<any>(fields)) {
      if (typeof column?.title === "string" && chars(column.title) > 60) throw bad("a column's title is at most 60 characters");
      if (typeof column?.icon === "string" && chars(column.icon) > 16) throw bad("a column's icon is one emoji");
      // A yes/no column readers may tick by paying: to whom, and how much.
      const pay = column?.pay;
      if (pay != null) {
        const cents = Number.isInteger(pay.amount_cents) ? pay.amount_cents : 0;
        if (typeof pay.payee !== "string" || !pay.payee || cents < 50 || cents > 1_000_000) {
          throw bad("paying for a column needs a payee and an amount between 0.50 and 10,000");
        }
      }
    }
  }
  if (JSON.stringify(columns).length > 32_000) throw bad("that is more than a page keeps about its columns");
  return columns;
}

/** Saved views: for the page's own tables, of the kinds there are, and not so many as to be a database. */
export function checkedViews(page: Page, views: any): any {
  const tables = tablesOf(page);
  if (!views || typeof views !== "object" || Array.isArray(views)) throw bad("views are an object of lists, by table");
  for (const [table, list] of Object.entries<any>(views)) {
    if (!tables.includes(table)) throw bad(`${table} is not one of the page's tables`);
    if (!Array.isArray(list)) throw bad("a table's views are a list");
    if (list.length > 20) throw bad("a table has at most 20 views");
    for (const view of list) {
      const kind = typeof view?.type === "string" ? view.type : "";
      if (!["table", "board", "timeline", "gallery"].includes(kind)) throw bad(`no such view as ${JSON.stringify(kind)}`);
      if (typeof view.name !== "string" || !view.name.trim() || chars(view.name) > 60) throw bad("a view needs a name, of at most 60 characters");
    }
  }
  if (JSON.stringify(views).length > 64_000) throw bad("that is more view than a page keeps");
  return views;
}

/** A page's look: the things it may say, and no more. */
export function checkedLook(look: any): any {
  const font = typeof look?.font === "string" ? look.font : "default";
  if (!["default", "serif", "mono"].includes(font)) throw bad(`no such page font as ${JSON.stringify(font)}`);
  const flag = (k: string) => look?.[k] === true;
  const palette = Array.isArray(look?.palette)
    ? look.palette.filter((c: unknown) => typeof c === "string" && /^#[0-9A-Fa-f]{6}$/.test(c)).slice(0, 12).map((c: string) => c.toLowerCase())
    : [];
  const whole = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  return {
    font,
    small: flag("small"),
    full: flag("full"),
    // The cover kept but not shown: switched back on, it is the same one.
    noCover: flag("noCover"),
    // Locked: shown to its writers as to its readers, until unlocked.
    locked: flag("locked"),
    palette: palette.length ? palette : null,
    accent: whole(look?.accent) && look.accent < 12 ? look.accent : null,
    saturation: whole(look?.saturation) ? Math.min(look.saturation, 100) : null,
    // Offered as a template for new pages (client/templates.ts).
    template: flag("template"),
    // Laid out as a magazine's article.
    article: flag("article"),
  };
}

/** Whether the caller may file a page under `parent`: it is there, and they may edit it. */
export function mayFileUnder(ctx: any, parent: string) {
  const p = one(ctx, parent);
  if (!p) throw new HttpError(404, `page ${parent} not found`);
  if (!mayEdit(ctx, p)) throw new HttpError(403, "you may not add pages under that page");
}

/** A rule that compiles, or a 400 saying why not. */
export function compiles(ctx: any, rule: string | null | undefined) {
  if (rule == null || !rule.trim()) return;
  const wrong = ctx.ruleError(rule);
  if (wrong) throw bad(`${JSON.stringify(rule)}: ${wrong}`);
}

/** Text with every `[[Old name]]` made `[[New name]]`, or null when it has none. */
export function relinked(text: string, old: string, now: string): string | null {
  const same = (a: string) => a.trim().replace(/[A-Z]/g, (c) => c.toLowerCase()) === old.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (!linksIn(text).some(same)) return null;
  let out = "";
  let rest = text;
  for (let at = rest.indexOf("[["); at >= 0; at = rest.indexOf("[[")) {
    out += rest.slice(0, at);
    const after = rest.slice(at + 2);
    const end = after.indexOf("]]");
    if (end >= 0 && same(after.slice(0, end))) {
      out += `[[${now}]]`;
      rest = after.slice(end + 2);
    } else {
      out += "[[";
      rest = after;
    }
  }
  return out + rest;
}

/** A folder from before its list was a block of its own. */
const unlisted = (p: Page) => p.kind === "folder" && p.look?.listed !== true;

/** Folders as pages like any other: the list of pages under one becomes a `pages` block, and its properties a
 * type's (the template its "New" made pages from, when that is a page; else the folder). Once a folder. */
export function listFolders(ctx: any, pages: Page[]) {
  for (const folder of pages.filter(unlisted)) {
    let of = "";
    if (folder.props?.length) {
      const t = folder.template?.startsWith("page:") ? pages.find((p) => p.id === folder.template!.slice(5)) : undefined;
      if (t) {
        if (!t.props?.length) t.props = folder.props;
        of = folder.template!;
        folder.props = [];
      } else of = `page:${folder.id}`;
    }
    if (of) for (const p of pages) if (p.parent === folder.id && !p.of) p.of = of;
    const blocks = folder.blocks ?? [];
    if (!blocks.some((b) => b.type === "pages")) {
      // A page from before blocks showed its table; it still does.
      if (!blocks.length) blocks.push({ id: "t0", type: "table", table: folder.collection });
      blocks.push(of ? { id: ctx.newId(), type: "pages", under: folder.id, of } : { id: ctx.newId(), type: "pages", under: folder.id });
      folder.blocks = blocks;
    }
    folder.look = { ...(folder.look && typeof folder.look === "object" ? folder.look : {}), listed: true };
  }
}

const TITLE = { name: "title", type: "text" };

/** A page's tables, made again (empty, with a title) where they were pruned, before anything is written to them. */
export function ensureTables(ctx: any, page: Page) {
  for (const name of tablesOf(page)) {
    if (!ctx.collections.get(name)) ctx.collections.create({ name, schema: [TITLE], rules: rulesFor(page, page.collection) });
  }
}

/** The tables of these pages that nothing uses, removed: one is used when a block shows it, another page mentions
 * it, it has rows, or a field besides its title. Made again, empty, when a block or a field needs it. */
export function prune(ctx: any, which: Page[]) {
  for (const p of which) {
    for (const name of new Set([...tablesOf(p), p.collection])) {
      const c = ctx.collections.get(name) as any;
      if (!c || ctx.collection(name).count() > 0) continue;
      const blocks = p.blocks ?? [];
      const shown = (!blocks.length && name === p.collection) || blocks.some((b) => b.type === "table" && (b.table === name || (!("table" in b) && name === p.collection)));
      const designed =
        (c.schema ?? []).some((f: any) => f.name !== "title") ||
        // A template, a page of one, a folder or a sign-up: its table is read without a table block.
        !!p.template || p.look?.template === true || !!p.of || p.join != null || p.kind === "folder";
      // Named by another page, or by something on this one besides a table block: asked of the pages in SQL.
      const elsewhere = ctx.collection("_pages").count(`id != ${q(p.id)} && data ~ ${q(name)}`) > 0 || blocks.some((b) => b.type !== "table" && JSON.stringify(b).includes(name));
      if (!shown && !designed && !elsewhere) ctx.collections.delete(name);
    }
  }
}

/** The tables a page's blocks show: each table block's, the first for one naming none (or a page of no blocks). */
export function shownTables(page: Page): string[] {
  const blocks = page.blocks ?? [];
  if (!blocks.length) return [page.collection];
  const out: string[] = [];
  for (const b of blocks) if (b.type === "table") {
    const t = typeof b.table === "string" ? b.table : page.collection;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** Where a page's versions are in the change log, how many are kept, and how close saves are one version. */
export const VERSIONS = "_pages";
const MAX_VERSIONS = 50;
const SESSION_MS = 10 * 60 * 1000;

/** Keep the page as it is now as a version, before it changes — unless the caller is still at it: theirs is the
 * newest version, less than ten minutes old. */
export function remember(ctx: any, page: Page, forced: boolean) {
  const now = ctx.now();
  const who = ctx.auth.id ?? "";
  const last = ctx.documents.list(VERSIONS, page.id)[0];
  if (!forced && last && last.who === who && Date.parse(now) - Date.parse(last.at) < SESSION_MS) return;
  const row = { id: "", at: now, by: who, name: page.name, icon: page.icon ?? "", description: page.description ?? "", blocks: page.blocks ?? [] };
  ctx.documents.log(VERSIONS, page.id, { row, at: now, who, reason: ctx.auth.reason ?? null }, MAX_VERSIONS);
}

/** Whether a table is still in what readers see of the page as published. */
export const inPublished = (ctx: any, page: Page, table: string) =>
  (publishesOf(ctx, page.id)[0]?.blocks ?? []).some((b) => JSON.stringify(b).includes(table));
