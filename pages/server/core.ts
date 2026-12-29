// The Pages plugin's server core: the pages as kept, who may read and change each, and a page as its reader sees
// it. Ported from Sluurp's src/pages.rs, which it replaces endpoint by endpoint; until then both read and write
// the same collections (`_pages`, `_pages_publishes`, `_pages_board_journal`, …). Endpoints that use it run as the
// system (they read every page to decide which the caller may see) and check the caller themselves.

export interface Member {
  id: string;
  role: "view" | "edit" | string;
}

export interface Page {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  collection: string;
  parent?: string;
  kind?: string;
  props?: unknown[];
  values?: Record<string, unknown>;
  template?: string;
  of?: string;
  nav?: boolean;
  join?: any;
  live?: string[];
  tables?: string[];
  blocks?: any[];
  views?: unknown;
  columns?: unknown;
  cover?: unknown;
  look?: any;
  share?: string | null;
  read?: string | null;
  edit?: string | null;
  members?: Member[];
  created_by?: string;
  created_at?: string;
  updated_at?: string;
  editors?: string[];
  published?: string;
  published_id?: string;
}

export interface Publish {
  id: string;
  at: string;
  by: string;
  changelog?: string;
  name: string;
  icon?: string;
  description?: string;
  blocks?: any[];
}

const parsed = <T>(v: unknown, or: T): T => {
  if (typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return or;
    }
  }
  return (v ?? or) as T;
};

/** Every row of a collection, a page of rows at a time. */
export function rowsOf(ctx: any, collection: string, query: Record<string, unknown> = {}): any[] {
  const out: any[] = [];
  for (let page = 1; ; page++) {
    const got = ctx.collection(collection).list({ ...query, page, perPage: 500, skipTotal: true });
    out.push(...got.items);
    if (got.items.length < 500) return out;
  }
}

/** The pages as kept, in their order. */
export function stored(ctx: any): Page[] {
  return rowsOf(ctx, "_pages", { sort: "position" }).map((r) => parsed<Page>(r.data, null as never)).filter(Boolean);
}

/** A value in a filter, quoted. */
export const q = (s: string) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The rules the pages are kept under in `field` (`read`, `edit`), each checked once: the ones the caller passes. */
function passed(ctx: any, field: "read" | "edit"): (string | null)[] {
  const groups = ctx.collection("_pages").aggregate({ group: field, op: "count" }).groups as { key: (string | null)[] }[];
  return groups.map((g) => g.key[0] ?? null).filter((rule) => (rule == null ? field === "read" && !!ctx.auth.id : !rule.trim() || ctx.rule(rule.trim())));
}

/** The pages the caller may read, as a filter: one of the rules they pass, or one of the page's people. Empty:
 * every page. */
export function readFilter(ctx: any): string {
  if (ctx.auth.superuser) return "";
  const ok = passed(ctx, "read").map((r) => (r == null ? "read = null" : `read = ${q(r)}`));
  if (ctx.auth.id) ok.push(`viewers ~ ${q(` ${ctx.auth.id} `)}`);
  return ok.length ? `(${ok.join(" || ")})` : `id = ""`;
}

/** The pages the caller may change, as a filter (see `mayEdit`). */
export function editFilter(ctx: any): string {
  if (ctx.auth.superuser) return "";
  if (!ctx.auth.id) return `id = ""`;
  const me = q(ctx.auth.id);
  const ok = [`maker = ${me}`, `writers ~ ${q(` ${ctx.auth.id} `)}`];
  for (const r of passed(ctx, "edit")) if (r != null && r.trim()) ok.push(`edit = ${q(r)}`);
  return `(${ok.join(" || ")})`;
}

/** Both, as one filter. */
export const both = (...filters: string[]) => filters.filter(Boolean).map((f) => `(${f})`).join(" && ");

/** The pages a filter finds, in their order, boards as of their journal. */
export function found(ctx: any, filter: string, most = Infinity): Page[] {
  const out: Page[] = [];
  const perPage = Math.min(500, most);
  for (let page = 1; out.length < most; page++) {
    const got = ctx.collection("_pages").list({ filter, sort: "position", page, perPage, skipTotal: true });
    out.push(...got.items.map((r: any) => parsed<Page>(r.data, null as never)).filter(Boolean));
    if (got.items.length < perPage) break;
  }
  return withJournal(ctx, out);
}

/** One page by its id, its board as of its journal; undefined when there is none. */
export function one(ctx: any, id: string): Page | undefined {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return undefined;
  return found(ctx, `id = ${q(id)}`, 1)[0];
}

/** Boards brought up to date with what their journal has said since their checkpoint, for these pages only. */
function withJournal(ctx: any, pages: Page[]): Page[] {
  const boarded = pages.filter((p) => (p.blocks ?? []).some((b) => b.type === "board"));
  if (!boarded.length) return pages;
  const rows = rowsOf(ctx, "_pages_board_journal", { filter: boarded.map((p) => `page = ${q(p.id)}`).join(" || "), sort: "page,block,seq" });
  for (const row of rows) {
    const block = boarded.find((p) => p.id === row.page)?.blocks?.find((b) => b.type === "board" && b.id === row.block);
    if (!block) continue;
    const board = { ...(block.board ?? {}) };
    if (Number(row.seq) <= Number(board.seq ?? 0)) continue;
    const ops = parsed<any>(row.ops, null);
    if (!ops) continue;
    mergeBoard(board, ops);
    board.seq = Number(row.seq);
    block.board = board;
  }
  return pages;
}

/** A board with a change made to it: things and links put whole, fields set, ids removed, and the links left
 * without an end taken away. */
export function mergeBoard(board: any, ops: { put?: any[]; links?: any[]; set?: any[]; remove?: string[] }) {
  const items: any[] = [...(board.items ?? [])];
  const links: any[] = [...(board.links ?? [])];
  const upsert = (list: any[], v: any) => {
    if (typeof v?.id !== "string") return;
    const at = list.findIndex((x) => x.id === v.id);
    if (at >= 0) list[at] = v;
    else list.push(v);
  };
  for (const v of ops.put ?? []) upsert(items, v);
  for (const v of ops.links ?? []) upsert(links, v);
  // Fields merged into whatever has that id; one removed by somebody else meanwhile is let be.
  for (const v of ops.set ?? []) {
    if (typeof v?.id !== "string") continue;
    const target = items.find((x) => x.id === v.id) ?? links.find((x) => x.id === v.id);
    if (!target) continue;
    for (const [k, val] of Object.entries(v)) {
      if (k === "id") continue;
      if (val === null) delete target[k];
      else target[k] = val;
    }
  }
  const gone = new Set(ops.remove ?? []);
  const kept = items.filter((i) => !gone.has(i.id));
  const here = new Set(kept.map((i) => i.id));
  board.items = kept;
  board.links = links.filter((l) => !gone.has(l.id) && here.has(l.from) && here.has(l.to));
}

/** A page's tables: the first, and any added since. */
export const tablesOf = (page: Page) => (page.tables?.length ? page.tables : [page.collection]);

/** Is the caller one of the page's people, with at least this role? */
export const member = (ctx: any, page: Page, editing: boolean) =>
  !!ctx.auth.id && (page.members ?? []).some((m) => m.id === ctx.auth.id && (!editing || m.role === "edit"));

/** Whether the caller passes a rule: none is `unset`, "" anybody. A superuser passes all. */
export const check = (ctx: any, rule: string | null | undefined, unset: boolean): boolean => {
  if (ctx.auth.superuser) return true;
  if (rule == null) return unset;
  if (!rule.trim()) return true;
  return ctx.rule(rule.trim());
};

export const mayRead = (ctx: any, page: Page) => member(ctx, page, false) || check(ctx, page.read, !!ctx.auth.id);

export function mayEdit(ctx: any, page: Page): boolean {
  if (!ctx.auth.id) return !!ctx.auth.superuser;
  const mine = ctx.auth.id === page.created_by || member(ctx, page, true);
  const rule = page.edit?.trim();
  if (!rule) return !!ctx.auth.superuser || mine;
  return mine || check(ctx, rule, false);
}

/** The people as a rule: `@request.auth.id = "a" || …`, or nothing. */
export function membersRule(page: Page, editing: boolean): string | null {
  const ids = (page.members ?? []).filter((m) => !editing || m.role === "edit").map((m) => `@request.auth.id = "${m.id.replace(/"/g, "")}"`);
  return ids.length ? ids.join(" || ") : null;
}

/** The rules a page's tables take: read as the page is read, changed by whoever may edit it. */
export function pageRules(page: Page) {
  const r = page.read == null ? null : page.read.trim();
  let read: string;
  if (r === null) read = "@request.auth.id != null";
  else if (r === "") read = "";
  else {
    const people = membersRule(page, false);
    read = people ? `(${r}) || ${people}` : r;
  }
  let mine = `@request.auth.id = "${(page.created_by ?? "").replace(/"/g, "")}"`;
  const editors = membersRule(page, true);
  if (editors) mine = `${mine} || ${editors}`;
  const e = page.edit?.trim();
  const edit = e ? `(${e}) || ${mine}` : mine;
  return { list: read, view: read, create: edit, update: edit, delete: edit };
}

/** A table's rules: the page's, and for its first table, if the page takes sign-ups, a joiner adding a row of
 * their own and taking it away again (theirs by `by`, which the server fills in). */
export function rulesFor(page: Page, table: string) {
  const rules = pageRules(page);
  const rule = table === page.collection ? String(page.join?.rule ?? "").trim() : "";
  if (!rule) return rules;
  // Claiming: the rows are the editors' (a meeting's times), and a joiner takes a free one, or one already theirs.
  if (page.join?.claim === true) {
    rules.update = `(${rules.update}) || ((${rule}) && (by = null || by = "" || by = @request.auth.id))`;
    return rules;
  }
  const own = `((${rule}) && by = @request.auth.id)`;
  rules.create = `(${rules.create}) || ${own}`;
  rules.update = `(${rules.update}) || ${own}`;
  rules.delete = `(${rules.delete}) || ${own}`;
  return rules;
}

/** The page with this id and every page, when the caller may read it; else null (as if it were not there). */
export function pageFor(ctx: any, id: string): { pages: Page[]; at: number } | null {
  const page = one(ctx, id);
  return page && mayRead(ctx, page) ? { pages: [page], at: 0 } : null;
}

/** A page's publishes, newest first. */
/** A page's last publish. Asked for many pages in one request (a list), every page's are read in one go instead. */
function lastPublish(ctx: any, id: string): Publish | undefined {
  const a = once(ctx);
  a.asks = (a.asks ?? 0) + 1;
  if (a.asks <= 3) return publishesOf(ctx, id)[0];
  if (!a.lasts) {
    a.lasts = new Map();
    for (let n = 1; ; n++) {
      const got = ctx.collection("_pages_publishes").list({ page: n, perPage: 500, skipTotal: true });
      for (const r of got.items) {
        const first = parsed<Publish[]>(r.list, [])[0];
        if (first) a.lasts.set(String(r.page), first);
      }
      if (got.items.length < 500) break;
    }
  }
  return a.lasts.get(id);
}

export function publishesOf(ctx: any, id: string): Publish[] {
  const row = ctx.collection("_pages_publishes").list({ filter: `page = "${id.replace(/"/g, "")}"`, perPage: 1 }).items[0];
  return row ? parsed<Publish[]>(row.list, []) : [];
}

/** The page links in a text: `[[Name]]`, not `[[@Name]]`, which is a person. */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  for (let at = rest.indexOf("[["); at >= 0; at = rest.indexOf("[[")) {
    rest = rest.slice(at + 2);
    const end = rest.indexOf("]]");
    if (end < 0) break;
    const inner = rest.slice(0, end);
    if (inner && !inner.startsWith("@") && !inner.includes("\n") && Array.from(inner).length <= 120) out.push(inner.trim());
    rest = rest.slice(end + 2);
  }
  return out;
}

const LETTER = /\p{L}/u;
const WORDISH = /[\p{L}\p{N}_-]/u;

/** The topics in a text: `#budget`, `#launch-2026`, at the start of a word, with at least one letter (`#1` is a
 * number), not in code, a link's address or a page link; lowercased, so `#Maths` and `#maths` are one topic. */
export function tagsIn(text: string): string[] {
  // Code, page links and link addresses blanked out: a `#` in them is not a topic.
  const chars = Array.from(text);
  let clean = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const end = c === "`" ? "`" : c === "[" && chars[i + 1] === "[" ? "]" : c === "(" && clean.endsWith("]") ? ")" : null;
    if (end) {
      clean += " ";
      for (i++; i < chars.length && chars[i] !== end; i++);
    } else clean += c;
  }
  const cs = Array.from(clean);
  const out: string[] = [];
  for (let i = 0; i < cs.length; ) {
    const starts = cs[i] === "#" && (i === 0 || /\s/u.test(cs[i - 1]!) || "([{,;:!?\"'".includes(cs[i - 1]!));
    if (!starts) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < cs.length && WORDISH.test(cs[j]!) && j - i <= 40) j++;
    const name = cs.slice(i + 1, j).join("").replace(/[-_]+$/, "").toLowerCase();
    if (LETTER.test(name) && !out.includes(name)) out.push(name);
    i = Math.max(j, i + 1);
  }
  return out;
}

/** A block's words, as search reads them: its text, an HTML block's without its tags, a board's its notes'. */
export function wordsOf(block: any): string {
  const text = typeof block?.text === "string" ? block.text : "";
  if (block?.type === "board") {
    return [...(block.board?.items ?? []), ...(block.board?.links ?? [])].map((i: any) => i?.text).filter((t: unknown) => typeof t === "string" && t.trim()).join("\n");
  }
  if (block?.type === "html") {
    let out = "", inside = false;
    for (const c of text) {
      if (c === "<") inside = true;
      else if (c === ">") (inside = false), (out += " ");
      else if (!inside) out += c;
    }
    return out;
  }
  return text;
}

/** Some words either side of where `needle` is in `hay`, for a result. */
export function snippet(hay: string, needle: string): string | null {
  const lower = hay.toLowerCase();
  const at = lower.indexOf(needle);
  if (at < 0) return null;
  const chars = Array.from(hay);
  const start = Array.from(lower.slice(0, at)).length;
  const from = Math.max(0, start - 40);
  const to = Math.min(chars.length, start + Array.from(needle).length + 80);
  let s = chars.slice(from, to).join("").split(/\s+/u).filter(Boolean).join(" ");
  if (from > 0) s = `…${s}`;
  if (to < chars.length) s += "…";
  return s;
}

/** When the caller last looked at each page: which publish they saw, by page. */
export function seenByMe(ctx: any): Map<string, string> {
  if (!ctx.auth.id) return new Map();
  return new Map(rowsOf(ctx, "_pages_seen", { filter: `user = "${String(ctx.auth.id).replace(/"/g, "")}"` }).map((r) => [r.page, r.at]));
}

/** Published since the caller last looked, by somebody else. */
export const unread = (page: Page, by: string, me: string, seen: Map<string, string>) =>
  !!me && !!page.published_id && by !== me && seen.get(page.id) !== page.published_id;

/** A page as its reader sees it: its words as last published unless they may edit it, what they may do, and,
 * for whoever may edit, who sees it and who changes it. */
/** Asked once for a request however many pages it shows: a collection's schema, whether a model is set up. */
const asked = new WeakMap<object, { cols: Map<string, any>; ai?: boolean; asks?: number; lasts?: Map<string, Publish> }>();
const once = (ctx: any) => {
  let a = asked.get(ctx);
  if (!a) asked.set(ctx, (a = { cols: new Map() }));
  return a;
};
const collectionOf = (ctx: any, name: string) => {
  const cols = once(ctx).cols;
  if (!cols.has(name)) cols.set(name, ctx.collections.get(name) ?? null);
  return cols.get(name);
};

export function shown(ctx: any, page: Page): Record<string, any> {
  const first = collectionOf(ctx, page.collection) as any;
  // Pruned while nothing used it: shown as it would be made again, a title and nothing else.
  const schema: any[] = first?.schema ?? [{ name: "title", type: "text", required: false, unique: false, cascade_delete: false, immutable: false }];
  const tables = tablesOf(page).map((name) => [name, collectionOf(ctx, name) as any] as const).filter(([, c]) => c).map(([name, c]) => ({ collection: name, fields: c.schema }));
  // A page from before blocks: its one table, where the body would be.
  const blocks = page.blocks?.length ? page.blocks : [{ id: "t0", type: "table", table: page.collection }];
  const editor = mayEdit(ctx, page);
  // Published, a page's readers see its words as they were published; its editors, the draft they write.
  const last = page.published ? lastPublish(ctx, page.id) : undefined;
  const asPublished = last && !editor;
  const out: Record<string, any> = {
    id: page.id,
    name: asPublished ? last.name : page.name,
    icon: asPublished ? last.icon ?? "" : page.icon ?? "",
    description: asPublished ? last.description ?? "" : page.description ?? "",
    collection: page.collection,
    parent: page.parent ?? "",
    kind: page.kind ?? "",
    props: page.props ?? [],
    values: page.values ?? {},
    template: page.template ?? "",
    of: page.of ?? "",
    nav: !!page.nav,
    join: page.join ?? null,
    live: page.live ?? [],
    fields: schema,
    tables,
    blocks: asPublished ? last.blocks ?? [] : blocks,
    look: page.look ?? {},
    views: page.views ?? {},
    columns: page.columns ?? {},
    cover: page.cover ?? null,
    may: {
      edit: editor,
      // May add a row of their own to its first table: a sign-up.
      join: typeof page.join?.rule === "string" ? editor || check(ctx, page.join.rule, false) : false,
      // Whether a model may be asked for a draft: one is set up, and the caller could apply what it proposes.
      ai: editor && (once(ctx).ai ??= !!ctx.ai.ready()),
    },
    created_at: page.created_at ?? "",
    created_by: page.created_by ?? "",
    updated_at: page.updated_at || page.created_at || "",
    editors: page.editors ?? [],
  };
  // Who a joiner may sign up: themselves, and whoever they answer for (rows linking them, seldom theirs to read).
  if (out.may.join && ctx.auth.id && typeof page.join?.self?.field === "string") {
    let people: string[] = [ctx.auth.id];
    const via = String(page.join.self.via ?? "").split(".");
    if (via.length === 3 && via.every(Boolean)) {
      try {
        const found = ctx.collection(via[0]!).list({ filter: `${via[2]} = "${ctx.auth.id}"`, perPage: 100 });
        people.push(...found.items.map((r: any) => r[via[1]!]).filter((v: unknown) => v != null));
      } catch {
        /* not there: themselves only */
      }
    }
    // Only those the field would take: somebody its filter leaves out is not offered.
    const field = schema.find((f) => f.name === page.join.self.field);
    if (field?.filter?.trim() && field.relation) {
      people = people.filter((id) => /^[A-Za-z0-9]+$/.test(String(id)) && ctx.collection(field.relation).count(`(${field.filter}) && id = "${id}"`) > 0);
    }
    out.join_for = people;
  }
  if (last) {
    out.published = { at: last.at, by: last.by, changelog: last.changelog ?? "" };
    // A reader's page last changed when it was last published: a draft's edits are not theirs to see.
    if (!editor) {
      out.updated_at = last.at;
      out.editors = [last.by];
    } else {
      out.draft = last.name !== page.name || (last.icon ?? "") !== (page.icon ?? "") || (last.description ?? "") !== (page.description ?? "") || JSON.stringify(last.blocks ?? []) !== JSON.stringify(page.blocks ?? []);
    }
  }
  const maker = !!ctx.auth.superuser || ctx.auth.id === page.created_by;
  // Who sees it and who changes it: shown to whoever may edit, so the settings say what they are; changed by its maker.
  if (maker || editor) {
    out.rules = { read: page.read ?? null, edit: page.edit ?? null };
    out.members = page.members ?? [];
    out.created_by = page.created_by ?? "";
  }
  out.may.share = maker;
  if (maker) out.share = page.share ?? null;
  return out;
}
