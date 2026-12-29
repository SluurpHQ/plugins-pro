// The Pages API, as /api/pages has it, from the plugin: /api/fn/pages/api/… answers what /api/pages/… does.
// Ported from Sluurp's src/pages.rs a group at a time: reading, then making, changing and deleting a page.
import { both, check, editFilter, found, found as found_, linksIn, rowsOf, mayEdit, mergeBoard, mayRead, one, pageFor, publishesOf, q, readFilter, rulesFor, seenByMe, shown, snippet, tablesOf, unread, wordsOf, type Page } from "../server/core.ts";
import * as w from "../server/write.ts";
import * as ai from "../server/ai.ts";
import { MODES, nameOf, tell } from "../server/mail.ts";

export const rule = "";
export const runAs = "system";

/** Every how many changes a board is folded into its page. */
const CHECKPOINT_EVERY = 50;
const MAX_COVER = 10 * 1024 * 1024;
const MAX_BOARD_IMAGE = 5 * 1024 * 1024;

/** The request's file, held to being a picture (never SVG, which a browser would run) of at most `most` bytes. */
function picture(ctx: any, most: number, what: string, called: string) {
  const file = ctx.upload;
  if (!file || !file.type.startsWith("image/") || file.type.includes("svg")) throw new HttpError(400, what);
  if (!file.size || file.size > most) throw new HttpError(400, `${called} is at most ${most / 1024 / 1024} MB`);
}

/** A kept picture, versioned by the page so a browser may keep it. */
const kept = (ctx: any, key: string) => ({ status: 200, body: ctx.blobs.answer(key), headers: { "cache-control": "private, max-age=31536000, immutable" } });

const missing = (id: string) => ({ status: 404, body: { message: `page ${id} not found` } });
/** Names compared as Sluurp compares them: ASCII letters alike in either case. */
const sameName = (a: string, b: string) => a.replace(/[A-Z]/g, (c) => c.toLowerCase()) === b.replace(/[A-Z]/g, (c) => c.toLowerCase());
const brief = (p: Page) => ({ id: p.id, name: p.name, icon: p.icon ?? "" });
const textOf = (b: any): string | null => (typeof b?.text === "string" ? b.text : null);

/** The page as the caller sees it, with whether it is unread. */
const withUnread = (ctx: any, page: Page, seen: Map<string, string>) => {
  const out = shown(ctx, page);
  out.unread = unread(page, out.published?.by ?? "", ctx.auth.id ?? "", seen);
  return out;
};

/** The page addressed, when the caller may read it. */
function readable(ctx: any): Page {
  const page = one(ctx, String(ctx.params.id));
  if (!page || !mayRead(ctx, page)) throw new HttpError(404, `page ${ctx.params.id} not found`);
  return page;
}

/** The pages the caller may read whose name is one of these, by ASCII letters alike in either case. */
function named(ctx: any, names: string[]): Page[] {
  if (!names.length) return [];
  const wanted = names.slice(0, 200);
  return found(ctx, both(readFilter(ctx), wanted.map((n) => `name ~ ${q(n)}`).join(" || "))).filter((p) => wanted.some((n) => sameName(p.name, n)));
}

function editable(ctx: any, refused = "you may not change this page") {
  const page = one(ctx, String(ctx.params.id));
  if (!page || !mayRead(ctx, page)) throw new HttpError(404, `page ${ctx.params.id} not found`);
  if (!mayEdit(ctx, page)) throw new HttpError(403, refused);
  return { pages: [page], before: w.track([page]), page };
}

const notesOf = (ctx: any) => ctx.collection("_pages_notes");

/** A note as the API gives it. */
const noteJson = (r: any) => ({
  id: r.id, block: r.block ?? "", quote: r.quote ?? "", body: r.body, author: r.author, kind: r.kind ?? "person",
  private: !!r.private, reply_to: r.reply_to ?? "", created_at: r.created_at, edited: r.edited ?? "",
});

/** A note on a page, or a 404. */
function noteOn(ctx: any, page: string, note: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(note) || !/^[A-Za-z0-9_-]+$/.test(page)) throw new HttpError(404, `note ${note} not found`);
  const row = notesOf(ctx).list({ filter: `id = "${note}" && page = "${page}"`, perPage: 1 }).items[0];
  if (!row) throw new HttpError(404, `note ${note} not found`);
  return row;
}

/** Whoever is watching notes told one on a page changed: everyone, for a shared note; its author alone, for a
 * private one. Only the ids go: they read the notes again, and see what they may. */
const ping = (ctx: any, page: string, note: string, author: string, isPrivate: boolean) =>
  ctx.realtime.ping("_pages_notes", { id: note, page }, isPrivate ? { to: author } : {});

/** How the caller hears of pages by email, and whether the server sends any. */
function mailPref(ctx: any) {
  const usable = !!ctx.mailReady();
  if (!ctx.auth.id) return { mode: "off", usable };
  const row = ctx.collection("_pages_mail").list({ filter: `user = "${ctx.auth.id}"`, perPage: 1 }).items[0];
  return { mode: row?.mode || "off", usable };
}

const wordCount = (blocks: any[] | undefined) => (blocks ?? []).reduce((n, b) => n + wordsOf(b).split(/\s+/).filter(Boolean).length, 0);

/** A page's versions, newest first, each named by its place in the log. */
function versionsOf(ctx: any, id: string) {
  return ctx.documents.list(w.VERSIONS, id).map((e: any) => {
    const row = typeof e.row === "string" ? JSON.parse(e.row) : (e.row ?? {});
    return { id: String(e.seq), at: e.at, by: e.who, name: row.name ?? "", icon: row.icon ?? "", description: row.description ?? "", blocks: row.blocks ?? [], reason: e.reason ?? null };
  }) as { id: string; at: string; by: string; name: string; icon: string; description: string; blocks: any[]; reason: string | null }[];
}

/** The page's words put back as they were (a version, a publish), what it says now kept first; a table block
 * whose table is gone since is not brought back. */
function putBack(ctx: any, pages: Page[], before: Map<string, string>, page: Page, was: { name: string; icon?: string; description?: string; blocks?: any[] }) {
  w.remember(ctx, page, true);
  page.name = was.name;
  page.icon = was.icon ?? "";
  page.description = was.description ?? "";
  const known = tablesOf(page);
  page.blocks = w.checkedBlocks(page, (was.blocks ?? []).filter((b) => b.type !== "table" || typeof b.table !== "string" || known.includes(b.table)));
  w.touched(ctx, page);
  w.save(ctx, pages, before);
  w.prune(ctx, [page]);
  return shown(ctx, page);
}

export default router()
  // The pages the caller may read, and whether they may make one.
  .get("/", (ctx: any) => {
    const seen = seenByMe(ctx);
    const items = found(ctx, readFilter(ctx)).map((p) => withUnread(ctx, p, seen));
    const create = ctx.setting("pages.create");
    return { items, may: { create: (!!ctx.auth.id && check(ctx, create, false)) || !!ctx.auth.superuser } };
  })
  // Pages whose name, description or words have it: the names first, each with the words around the find.
  .get("/search", (ctx: any) => {
    const needle = String(ctx.query.q ?? "").trim().toLowerCase();
    if (Array.from(needle).length < 2) return { items: [] };
    const named: any[] = [], rest: any[] = [];
    // Found by the words index: a reader in what was published, an editor in what they write too.
    const draft = both(editFilter(ctx), `words @@ ${q(needle)}`);
    const where = both(readFilter(ctx), `name ~ ${q(needle)} || pub_words @@ ${q(needle)}${draft ? ` || (${draft})` : ""}`);
    for (const page of found(ctx, where, 200)) {
      // A reader searches what was published, not a draft they cannot see.
      if (page.published && !mayEdit(ctx, page)) {
        const p = publishesOf(ctx, page.id)[0];
        if (p) Object.assign(page, { name: p.name, icon: p.icon ?? "", description: p.description ?? "", blocks: p.blocks ?? [] });
      }
      const hit = (snip: string | null) => ({ id: page.id, name: page.name, icon: page.icon ?? "", parent: page.parent ?? "", snippet: snip });
      const description = page.description ?? "";
      if (page.name.toLowerCase().includes(needle)) named.push(hit(description || null));
      else {
        const near = snippet(description, needle) ?? (page.blocks ?? []).reduce<string | null>((s, b) => s ?? snippet(wordsOf(b), needle), null);
        rest.push(hit(near ?? (description || null)));
      }
      if (named.length + rest.length >= 50) break;
    }
    return { items: [...named, ...rest] };
  })
  // The pages one may read and the links between them; a link to a page one may not read is no edge.
  .get("/graph", (ctx: any) => {
    // Each page's links, as kept beside it: the edges are those whose name is a node's.
    const rows = rowsOf(ctx, "_pages", { filter: readFilter(ctx), sort: "position" });
    const byName = new Map(rows.map((r) => [String(r.name).toLowerCase().replace(/\s+/g, "\u00a0"), r.id]));
    const edges: { from: string; to: string }[] = [];
    for (const r of rows) {
      for (const name of String(r.links ?? "").split(" ").filter(Boolean)) {
        const to = byName.get(name);
        if (to && to !== r.id) edges.push({ from: r.id, to });
      }
    }
    const icon = (r: any) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data)?.icon ?? "";
    return { nodes: rows.map((r) => ({ id: r.id, name: r.name, icon: icon(r) })), edges };
  })
  // The topics in the pages one may read, with how many pages have each, most used first.
  .get("/tags", (ctx: any) => {
    const counts = new Map<string, number>();
    const rows = rowsOf(ctx, "_pages", { filter: both(readFilter(ctx), `tags != ""`) });
    for (const r of rows) for (const tag of String(r.tags).split(" ").filter(Boolean)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    const items = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { items: items.map(([tag, pages]) => ({ tag, pages })) };
  })
  // The pages one may read that have this topic.
  .get("/tags/:tag", (ctx: any) => {
    const tag = ctx.params.tag.replace(/^#+/, "").toLowerCase();
    const items = found(ctx, both(readFilter(ctx), `tags ~ ${q(` ${tag} `)}`)).map(brief);
    return { tag, items };
  })
  // How the caller hears of pages by email, and whether the server sends email at all.
  .get("/mail", (ctx: any) => mailPref(ctx))
  // `off`, `now` or `daily`: letters are written in the language the caller chose this in.
  .put("/mail", (ctx: any) => {
    const me = ctx.auth.id;
    if (!me) throw new HttpError(403, "sign in to choose your email");
    const mode = String(ctx.body?.mode ?? "");
    if (!MODES.includes(mode)) throw new HttpError(400, "mode is off, now or daily");
    ctx.collection("_pages_mail").upsert({ user: me }, { collection: ctx.auth.collection ?? "", mode, lang: ctx.lang });
    return mailPref(ctx);
  })
  // Notes others wrote that are for the caller: answers to theirs, and notes on pages they made or have written
  // in, on pages they may read, newest first.
  .get("/notes/recent", (ctx: any) => {
    const me = ctx.auth.id;
    if (!me) return { items: [] };
    const since = String(ctx.query.since ?? "").replace(/"/g, "");
    const rows = ctx.collection("_pages_notes").list({ filter: `author != "${me}" && private = false && created_at > "${since}"`, sort: "-created_at", perPage: 200 }).items;
    const on: string[] = [...new Set<string>(rows.map((r: any) => String(r.page)))];
    const pages = new Map((on.length ? found_(ctx, both(readFilter(ctx), on.map((id) => `id = ${q(id)}`).join(" || "))) : []).map((p) => [p.id, p] as const));
    const authors = new Map<string, string>();
    const authorOf = (id: string) => {
      if (!authors.has(id)) authors.set(id, notesOf(ctx).list({ filter: `id = "${id.replace(/"/g, "")}"`, perPage: 1 }).items[0]?.author ?? "");
      return authors.get(id)!;
    };
    const items: any[] = [];
    for (const r of rows) {
      const p = pages.get(r.page);
      if (!p) continue;
      const involved = p.created_by === me || (p.editors ?? []).includes(me);
      const answersMe = !!r.reply_to && authorOf(r.reply_to) === me;
      if (!(answersMe || involved)) continue;
      items.push({ ...noteJson(r), page: p.id, page_name: p.name, reply_to_me: answersMe });
      if (items.length >= 50) break;
    }
    return { items };
  })
  // A shared page, for anybody with its link: its words, and its tables' rows as its maker set them out. A person is
  // their name and no more of their record.
  .get("/shared/:token", (ctx: any) => {
    const token = String(ctx.params.token);
    const page = token.length >= 20 ? found_(ctx, `share = ${q(token)}`, 1)[0] : undefined;
    if (!page) throw new HttpError(404, "this link does not open a page any more");
    const names = new Map<string, string>();
    const nameOf = (collection: string, id: string) => {
      const key = `${collection}/${id}`;
      if (!names.has(key)) {
        let name = "";
        try {
          const r = ctx.collection(collection).getOne(id);
          name = String(r.name || [r.first_name, r.family_name].filter(Boolean).join(" ") || "").trim();
        } catch {
          /* gone: no name */
        }
        names.set(key, name);
      }
      return names.get(key)!;
    };
    const tables: any[] = [];
    for (const name of tablesOf(page)) {
      const table = ctx.collections.get(name) as any;
      if (!table) continue;
      // Its people: fields naming somebody of an auth collection (who signs in).
      const people = table.schema.filter((f: any) => f.type === "relation" && (ctx.collections.get(f.relation) as any)?.type === "auth");
      const rows = ctx.collection(name).list({ perPage: 500, sort: "created_at" }).items.map((row: any) => {
        for (const f of people) {
          const id = row[f.name];
          if (typeof id === "string" && id) row[f.name] = { id, name: nameOf(f.relation, id) };
        }
        return row;
      });
      tables.push({ collection: name, fields: table.schema, rows });
    }
    return {
      name: page.name,
      icon: page.icon ?? "",
      description: page.description ?? "",
      blocks: page.blocks?.length ? page.blocks : [{ id: "t0", type: "table", table: page.collection }],
      tables,
      look: page.look ?? {},
      views: page.views ?? {},
      columns: page.columns ?? {},
      cover: page.cover ?? null,
    };
  })
  // A page as the caller sees it.
  .get("/:id", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    return found ? withUnread(ctx, found.pages[found.at], seenByMe(ctx)) : missing(ctx.params.id);
  })
  // The pages the caller may read that link to this one by its name.
  .get("/:id/backlinks", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const name = found.pages[found.at].name.toLowerCase().replace(/\s+/g, "\u00a0");
    const items = found_(ctx, both(readFilter(ctx), `id != ${q(ctx.params.id)} && links ~ ${q(` ${name} `)}`)).map(brief);
    return { items };
  })
  // The pages a page links to, in the order its words link them, readable ones once each: a book's chapters.
  .get("/:id/chapters", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    // Its links in order; the pages of those names it may read, found at once.
    const links = (found.pages[found.at].blocks ?? []).flatMap((b) => linksIn(textOf(b) ?? ""));
    const pages = named(ctx, [...new Set(links)]);
    const items: any[] = [];
    const seen = new Set<string>();
    for (const name of links) {
      const p = pages.find((x) => sameName(x.name, name));
      if (!p || p.id === ctx.params.id || seen.has(p.id)) continue;
      seen.add(p.id);
      items.push({ id: p.id, name: p.name, icon: p.icon ?? "", description: p.description ?? "" });
    }
    return { items };
  })
  // A page, and the collection its rows go in.
  .post("/", (ctx: any) => {
    const who = ctx.auth.id;
    if (!who) throw new HttpError(401, "sign in to make a page");
    if (!check(ctx, ctx.setting("pages.create"), false)) throw new HttpError(403, "you may not make pages here");
    const body = ctx.body ?? {};
    const read = body.read ?? null, edit = body.edit ?? null;
    w.compiles(ctx, read);
    w.compiles(ctx, edit);
    const parent = String(body.parent ?? "");
    // Made in a folder, a page is of the folder's type unless it says: the folder's template when that is a page,
    // else the folder itself.
    let of = String(body.of ?? "");
    if (parent) {
      w.mayFileUnder(ctx, parent);
      const folder = one(ctx, parent);
      if (!of && folder?.kind === "folder") {
        const t = folder.template ?? "";
        if (t.startsWith("page:") && one(ctx, t.slice(5))) of = t;
        else if (folder.props?.length) of = `page:${folder.id}`;
      }
    }
    const id = ctx.newId();
    const join = w.checkedJoin(body.join);
    // A table needs something to call each row by.
    const fields: any[] = Array.isArray(body.fields) && body.fields.length ? [...body.fields] : [{ name: "title", type: "text" }];
    if (join && !fields.some((f) => f?.name === "by")) fields.push({ name: "by", type: "relation", relation: "_users" });
    const page: Page = {
      id,
      name: w.named(body.name),
      icon: w.checkedIcon(body.icon),
      description: String(body.description ?? "").trim(),
      collection: `_page_${id}`,
      parent,
      kind: w.checkedKind(body.kind),
      props: w.checkedProps(Array.isArray(body.props) ? body.props : []),
      values: w.checkedValues(body.values && typeof body.values === "object" ? body.values : {}),
      template: w.checkedTemplate(body.template),
      of: w.checkedTemplate(of),
      nav: body.nav === true,
      join,
      read,
      edit,
      created_by: who,
      created_at: ctx.now(),
      // One empty line: a new page is a page to write on, not a table.
      blocks: [{ id: "b1", type: "text", text: "" }],
    };
    ctx.collections.create({ name: page.collection, schema: fields, rules: rulesFor(page, page.collection) });
    // A folder is made with the list of its pages (a `pages` block) already in its words.
    w.listFolders(ctx, [page]);
    w.save(ctx, [page], new Map());
    w.prune(ctx, [page]);
    return { status: 201, body: shown(ctx, page) };
  })
  // A page changed, by whoever may edit it; who sees it and who changes it, by its maker.
  .patch("/:id", (ctx: any) => {
    const id = ctx.params.id;
    const patch = ctx.body ?? {};
    const has = (k: string) => patch[k] !== undefined && patch[k] !== null;
    const present = (k: string) => k in patch;
    const found = one(ctx, String(id));
    if (!found || !mayRead(ctx, found)) throw new HttpError(404, `page ${id} not found`);
    // The page, and what else this change touches, read as it is needed.
    const pages = [found];
    const before = w.track(pages);
    const at = 0;
    if (!mayEdit(ctx, pages[at])) throw new HttpError(403, "you may not change this page");
    const maker = !!ctx.auth.superuser || ctx.auth.id === pages[at].created_by;
    const rulesChanged = present("read") || present("edit") || has("members") || present("join");
    if (!maker && (rulesChanged || has("nav"))) throw new HttpError(403, "only whoever made a page changes who sees it");
    const writes = rulesChanged || ["name", "icon", "description", "blocks", "fields", "columns", "kind", "props", "values", "template", "of", "nav", "live"].some(has);
    if (has("parent") && patch.parent !== "") {
      w.mayFileUnder(ctx, patch.parent);
      // Not under itself, nor under anything beneath it.
      let up = String(patch.parent);
      for (let steps = 0; up && steps < 64; steps++) {
        if (up === id) throw new HttpError(400, "a page cannot go under itself or a page beneath it");
        up = one(ctx, up)?.parent ?? "";
      }
    }
    // What it said before, kept, when what it says is about to change.
    if (["name", "icon", "description", "blocks"].some(has)) w.remember(ctx, pages[at], patch.checkpoint === true);
    // Renamed: every `[[Old name]]` becomes `[[New name]]` in every page, so no link goes stale.
    if (has("name")) {
      const now = w.named(patch.name);
      const old = pages[at].name;
      // The pages that link to it, found by their links.
      if (old !== now) {
        const linking = found_(ctx, `id != ${q(id)} && links ~ ${q(` ${old.toLowerCase().replace(/\s+/g, "\u00a0")} `)}`);
        for (const p of linking) before.set(p.id, JSON.stringify(w.serialize(p)));
        pages.push(...linking);
      }
      if (old !== now) for (const b of pages.flatMap((p) => p.blocks ?? [])) {
        const done = typeof b.text === "string" ? w.relinked(b.text, old, now) : null;
        if (done !== null) b.text = done;
      }
    }
    const page = pages[at];
    if (has("parent")) page.parent = String(patch.parent);
    if (has("name")) page.name = w.named(patch.name);
    if (has("icon")) page.icon = w.checkedIcon(patch.icon);
    if (has("kind")) page.kind = w.checkedKind(patch.kind);
    if (has("props")) page.props = w.checkedProps(patch.props);
    if (has("values")) page.values = w.checkedValues(patch.values);
    if (has("template")) page.template = w.checkedTemplate(patch.template);
    if (has("of")) page.of = w.checkedTemplate(patch.of);
    if (has("nav")) page.nav = patch.nav === true;
    if (has("live")) {
      const tables = tablesOf(page);
      const stranger = (patch.live as string[]).find((t) => !tables.includes(t));
      if (stranger !== undefined) throw new HttpError(400, `${stranger} is not one of the page's tables`);
      page.live = patch.live;
    }
    if (present("join")) {
      page.join = w.checkedJoin(patch.join);
      // Its first table given `by`, when it starts taking sign-ups.
      if (page.join) {
        const c = ctx.collections.get(page.collection) as any;
        if (c && !c.schema.some((f: any) => f.name === "by")) ctx.collections.update(page.collection, { schema: [...c.schema, { name: "by", type: "relation", relation: "_users" }] });
      }
    }
    if (has("description")) page.description = String(patch.description).trim();
    if (present("read")) {
      w.compiles(ctx, patch.read);
      page.read = patch.read;
    }
    if (has("members")) page.members = w.checkedMembers(patch.members);
    if (present("edit")) {
      w.compiles(ctx, patch.edit);
      page.edit = patch.edit;
    }
    const dropped: string[] = [];
    if (has("blocks")) {
      const blocks: any[] = patch.blocks;
      // A board already on the page keeps what is stored: its things change one at a time, by whoever is on it.
      for (const b of blocks) if (b?.type === "board") {
        const kept = (page.blocks ?? []).find((x) => x.type === "board" && x.id === b.id);
        if (kept) b.board = kept.board;
      }
      const was = w.shownTables(page);
      page.blocks = w.checkedBlocks(page, blocks);
      // A table block taken away takes its table with it, once no other block shows it.
      const now = w.shownTables(page);
      for (const table of was.filter((t) => !now.includes(t))) {
        if (table !== page.collection) page.tables = (page.tables ?? []).filter((t) => t !== table);
        dropped.push(table);
      }
    }
    if (has("look")) {
      // Whether a folder's list was made a block is the server's to know, not the editor's to send back.
      const listed = page.look?.listed === true;
      page.look = w.checkedLook(patch.look);
      if (listed) page.look.listed = true;
    }
    if (has("views")) page.views = w.checkedViews(page, patch.views);
    if (present("cover")) {
      const was: any = page.cover;
      page.cover = patch.cover === null ? undefined : w.checkedCover(was, patch.cover);
      // An uploaded picture no longer shown is not kept, or counted.
      if (was?.kind === "upload" && (page.cover as any)?.kind !== "upload") ctx.blobs.delete(`cover/${page.id}`);
    }
    if (has("columns")) page.columns = w.checkedColumns(page, patch.columns);
    if (writes) w.touched(ctx, page);
    if (has("fields") || rulesChanged || (page.blocks ?? []).some((b) => b.type === "table")) w.ensureTables(ctx, page);
    if (has("fields")) ctx.collections.update(page.collection, { schema: patch.fields });
    // Every table has the page's rules, so they change together.
    if (rulesChanged) for (const table of tablesOf(page)) ctx.collections.update(table, { rules: rulesFor(page, table) });
    // A page made a folder gets the list of its pages, as one made a folder does; they are of its type.
    if (page.kind === "folder" && page.look?.listed !== true) {
      const children = found_(ctx, `parent = ${q(id)}`).filter((c) => !pages.some((p) => p.id === c.id));
      for (const c of children) before.set(c.id, JSON.stringify(w.serialize(c)));
      pages.push(...children);
    }
    w.listFolders(ctx, pages);
    w.save(ctx, pages, before);
    w.prune(ctx, [page]);
    for (const table of dropped) {
      // Still in what readers see of the published page: kept until that is published again.
      if (!w.inPublished(ctx, page, table) && ctx.collections.get(table)) ctx.collections.delete(table);
    }
    return shown(ctx, page);
  })
  // The draft becomes what its readers see, with a word on what changed; earlier publishes kept (its changelog),
  // and those who pinned it or have read it told.
  .post("/:id/publish", (ctx: any) => {
    const { pages, before, page } = editable(ctx, "only somebody who may edit the page publishes it");
    const changelog = String(ctx.body?.changelog ?? "").trim();
    if (Array.from(changelog).length > 4000) throw new HttpError(400, "a changelog is at most 4000 characters");
    const now = ctx.now();
    const which = ctx.newId();
    const list = [{ id: which, at: now, by: ctx.auth.id ?? "", changelog, name: page.name, icon: page.icon ?? "", description: page.description ?? "", blocks: page.blocks ?? [] }, ...publishesOf(ctx, page.id)].slice(0, 50);
    ctx.collection("_pages_publishes").upsert({ page: page.id }, { list });
    page.published = now;
    page.published_id = which;
    w.save(ctx, pages, before);
    const people = [...ctx.plugins.call("pins", "by", { kind: "page", id: page.id }), ...ctx.collection("_pages_seen").list({ filter: `page = "${page.id}"`, perPage: 500 }).items.map((r: any) => r.user)];
    tell(ctx, people, {
      page: page.id,
      subject: { key: "pages.mail-published", vars: { who: nameOf(ctx, ctx.auth.collection ?? "", ctx.auth.id ?? ""), page: page.name } },
      more: changelog,
      link: ctx.link(`#/pages/${page.id}:changes`),
    });
    return shown(ctx, page);
  })
  // Pay for a row's yes/no column (an event, a ticket) as the column says: to whom and how much. Whoever may read the
  // row may pay for it; the column is ticked once the provider says it was paid (queues/paid.ts).
  .post("/:id/tables/:table/rows/:row/pay/:field", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const page = found.pages[found.at];
    const { table, row, field } = ctx.params;
    if (!tablesOf(page).includes(table)) throw new HttpError(404, `table ${table} not found`);
    const column = (page.columns as any)?.[table]?.[field] ?? {};
    const pay = column.pay ?? {};
    if (typeof pay.payee !== "string" || !Number.isInteger(pay.amount_cents)) throw new HttpError(400, "this column is not paid for online");
    // A page's tables are read as the page is (pageFor): one who may read it may read the row, and pay for it.
    const record = ctx.collection(table).getOne(row);
    if (record[field] === true) throw new HttpError(409, "already paid");
    // The column as the page names it; its field's name, capitalised and spaced, when it has no title.
    const words = String(field).replace(/_/g, " ");
    const title = String(column.title ?? "").trim() || words.charAt(0).toUpperCase() + words.slice(1);
    return ctx.plugins.call("payments", "start", { payee: pay.payee, cents: pay.amount_cents, what: `${page.name} — ${title}`, back: String(ctx.body?.back ?? ""), ref: `page:${page.id}:${table}:${row}:${field}` });
  })
  // The notes on a page the caller may see — everyone's shared ones and their own private ones — oldest first.
  .get("/:id/notes", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const me = String(ctx.auth.id ?? "").replace(/"/g, "");
    const items = notesOf(ctx).list({ filter: `page = "${ctx.params.id}" && (private = false || author = "${me}")`, sort: "created_at,id", perPage: 500 }).items.map(noteJson);
    return { items };
  })
  // A note on the page, by anybody who may read it. A reply is as private as what it answers.
  .post("/:id/notes", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const page = found.pages[found.at];
    const me = ctx.auth.id;
    if (!me) throw new HttpError(403, "sign in to write a note");
    const n = ctx.body ?? {};
    const body = String(n.body ?? "").trim();
    if (!body || Array.from(body).length > 20000) throw new HttpError(400, "a note is 1 to 20000 characters");
    const kind = n.kind === "ai" ? "ai" : "person";
    let isPrivate = n.private === true;
    let block = Array.from(String(n.block ?? "")).slice(0, 64).join("");
    const replyTo = String(n.reply_to ?? "");
    let answered: string | null = null;
    // What an answer is told with: the note it answers.
    let answerTo = "";
    if (replyTo) {
      const parent = noteOn(ctx, page.id, replyTo);
      if (parent.private && parent.author !== me) throw new HttpError(404, `note ${replyTo} not found`);
      isPrivate = !!parent.private;
      answered = parent.author;
      answerTo = parent.body ?? "";
      block = parent.block ?? "";
    }
    const quote = Array.from(String(n.quote ?? "")).slice(0, 2000).join("");
    const row = notesOf(ctx).create({ page: page.id, block, quote, body, author: me, kind, private: isPrivate, reply_to: replyTo });
    ping(ctx, page.id, row.id, me, isPrivate);
    if (!isPrivate && kind === "person") {
      const who = nameOf(ctx, ctx.auth.collection ?? "", me);
      const said = (answerTo || quote).trim();
      const more = `${said ? `> ${said.replace(/\n/g, "\n> ")}\n\n` : ""}${body}`;
      const people = [...(page.editors ?? []), page.created_by ?? "", ...(answered ? [answered] : [])];
      // Each is told as it is to them: an answer to the one answered, a comment to the rest.
      const link = ctx.link(`#/pages/${page.id}`);
      const vars = { who, page: page.name };
      if (answered) tell(ctx, [answered], { page: page.id, subject: { key: "pages.mail-replied", vars }, more, lead: ":", link });
      tell(ctx, people.filter((p) => p !== answered), { page: page.id, subject: { key: "pages.mail-commented", vars }, more, lead: ":", link });
    }
    return { status: 201, body: noteJson(row) };
  })
  // Its words, or whether it is shared — by its author.
  .patch("/:id/notes/:note", (ctx: any) => {
    const row = noteOn(ctx, ctx.params.id, ctx.params.note);
    if (row.author !== ctx.auth.id) throw new HttpError(403, "only its author changes a note");
    const patch = ctx.body ?? {};
    const notes = notesOf(ctx);
    if (patch.body != null) {
      const body = String(patch.body).trim();
      if (!body || Array.from(body).length > 20000) throw new HttpError(400, "a note is 1 to 20000 characters");
      notes.update(row.id, { body, edited: ctx.now() });
    }
    if (patch.private != null) {
      // Its replies go with it: shared together, or kept together.
      const isPrivate = patch.private === true;
      notes.update(row.id, { private: isPrivate });
      for (const r of notes.list({ filter: `reply_to = "${row.id}"`, perPage: 500 }).items) notes.update(r.id, { private: isPrivate });
    }
    // Shared or kept back, everyone who could see it before hears of it.
    ping(ctx, ctx.params.id, row.id, row.author, false);
    return noteJson(notes.getOne(row.id));
  })
  // By its author, or by whoever may edit the page, whose it is to keep tidy. Its replies go with it.
  .delete("/:id/notes/:note", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const row = noteOn(ctx, ctx.params.id, ctx.params.note);
    const mine = row.author === ctx.auth.id;
    if (!mine && (row.private || !mayEdit(ctx, found.pages[found.at]))) throw new HttpError(403, "only its author, or an editor of the page, removes a note");
    const notes = notesOf(ctx);
    for (const r of notes.list({ filter: `reply_to = "${row.id}"`, perPage: 500 }).items) notes.delete(r.id);
    notes.delete(row.id);
    ping(ctx, ctx.params.id, row.id, row.author, !!row.private);
    return { status: 204, body: null };
  })
  // Its changelog: when it was published, by whom, and what they said changed, newest first.
  .get("/:id/publishes", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const items = publishesOf(ctx, ctx.params.id).map((p) => ({ id: p.id, at: p.at, by: p.by, changelog: p.changelog ?? "", name: p.name, words: wordCount(p.blocks) }));
    return { items };
  })
  // The page as it was published then.
  .get("/:id/publishes/:publish", (ctx: any) => {
    if (!pageFor(ctx, ctx.params.id)) return missing(ctx.params.id);
    const p = publishesOf(ctx, ctx.params.id).find((x) => x.id === ctx.params.publish);
    if (!p) throw new HttpError(404, `publish ${ctx.params.publish} not found`);
    return { ...p, changelog: p.changelog ?? "", icon: p.icon ?? "", description: p.description ?? "", blocks: p.blocks ?? [] };
  })
  // The draft becomes what was published then, to look over and publish again; the draft kept as a version first.
  .post("/:id/publishes/:publish/restore", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    const p = publishesOf(ctx, page.id).find((x) => x.id === ctx.params.publish);
    if (!p) throw new HttpError(404, `publish ${ctx.params.publish} not found`);
    return putBack(ctx, pages, before, page, p);
  })
  // The caller has looked at the page as it is now: what was published so far is no longer new to them.
  .post("/:id/seen", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const me = ctx.auth.id;
    if (!me) return { status: 204, body: null };
    // `at` holds which publish was seen.
    const at = found.pages[found.at].published_id ?? "";
    ctx.collection("_pages_seen").upsert({ user: me, page: found.pages[found.at].id }, { at });
    return { status: 204, body: null };
  })
  // What the page said before each run of changes, newest first: when, by whom and why for its readers, what it
  // said for its editors.
  .get("/:id/versions", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const editor = mayEdit(ctx, found.pages[found.at]);
    const items = versionsOf(ctx, ctx.params.id).map((v) =>
      editor
        ? { id: v.id, at: v.at, by: v.by, reason: v.reason, name: v.name, icon: v.icon, blocks: v.blocks.length, words: wordCount(v.blocks) }
        : { id: v.id, at: v.at, by: v.by, reason: v.reason });
    return { items };
  })
  // One version whole, for its editors only.
  .get("/:id/versions/:version", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    if (!mayEdit(ctx, found.pages[found.at])) throw new HttpError(403, "only somebody who may edit the page sees its history");
    const v = versionsOf(ctx, ctx.params.id).find((x) => x.id === ctx.params.version);
    if (!v) throw new HttpError(404, `version ${ctx.params.version} not found`);
    return v;
  })
  // The page says again what it said then; what it says now kept as a version first, so a restore is undone alike.
  .post("/:id/versions/:version/restore", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    const v = versionsOf(ctx, page.id).find((x) => x.id === ctx.params.version);
    if (!v) throw new HttpError(404, `version ${ctx.params.version} not found`);
    return putBack(ctx, pages, before, page, v);
  })
  // A read-only link, a new one each time, so a link that went too far is stopped by making another: its maker's.
  .post("/:id/share", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    if (!ctx.auth.superuser && ctx.auth.id !== page.created_by) throw new HttpError(403, "only whoever made a page shares it");
    page.share = ctx.newId() + ctx.newId();
    w.save(ctx, pages, before);
    return { share: page.share };
  })
  // The link stops working.
  .delete("/:id/share", (ctx: any) => {
    const found = pageFor(ctx, ctx.params.id);
    if (!found) return missing(ctx.params.id);
    const page = found.pages[found.at];
    if (!ctx.auth.superuser && ctx.auth.id !== page.created_by) throw new HttpError(403, "only whoever made a page shares it");
    const before = new Map(found.pages.map((p) => [p.id, JSON.stringify(w.serialize(p))]));
    delete page.share;
    w.save(ctx, found.pages, before);
    return { status: 204, body: null };
  })
  // Another table for the page, with its rules; the app puts a block where it goes.
  // The page's cover, uploaded: kept as the plugin's file, the page's cover naming a new version so browsers ask again.
  .put("/:id/cover", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    picture(ctx, MAX_COVER, "a cover is a picture: PNG, JPEG, WebP, GIF or AVIF", "a cover");
    ctx.blobs.keep(`cover/${page.id}`);
    const was = (page.cover ?? {}) as any;
    page.cover = { kind: "upload", value: ctx.newId(), y: typeof was.y === "number" ? was.y : 50, inside: was.inside === true };
    w.save(ctx, pages, before);
    return shown(ctx, page);
  })
  .get("/:id/cover", (ctx: any) => {
    const page = one(ctx, String(ctx.params.id));
    if (!page || !mayRead(ctx, page) || !ctx.blobs.size(`cover/${page.id}`)) throw new HttpError(404, "no cover");
    return kept(ctx, `cover/${page.id}`);
  })
  .get("/shared/:token/cover", (ctx: any) => {
    const token = String(ctx.params.token);
    const page = token.length >= 20 ? found_(ctx, `share = ${q(token)}`, 1)[0] : undefined;
    if (!page) throw new HttpError(404, "this link does not open a page any more");
    if (!ctx.blobs.size(`cover/${page.id}`)) throw new HttpError(404, "no cover");
    return kept(ctx, `cover/${page.id}`);
  })
  // A picture for a board on the page; answers its id, which the board's thing names.
  .post("/:id/images", (ctx: any) => {
    const { page } = editable(ctx);
    picture(ctx, MAX_BOARD_IMAGE, "a picture: PNG, JPEG, WebP, GIF or AVIF", "a picture on a board");
    const id = ctx.newId();
    ctx.blobs.keep(`image/${page.id}/${id}`);
    return { id };
  })
  .get("/:id/images/:image", (ctx: any) => {
    const page = one(ctx, String(ctx.params.id));
    const key = `image/${ctx.params.id}/${String(ctx.params.image).replace(/[^A-Za-z0-9]/g, "")}`;
    if (!page || !mayRead(ctx, page) || !ctx.blobs.size(key)) throw new HttpError(404, "no such picture");
    return kept(ctx, key);
  })
  // A model's help: a draft, words for words chosen, an answer about them, and the agent with what it was asked.
  .post("/:id/propose", (ctx: any) => {
    const page = readable(ctx);
    return ai.propose(ctx, page, ctx.body);
  })
  .post("/:id/assist", (ctx: any) => ai.assist(ctx, readable(ctx), ctx.body))
  .post("/:id/ask", (ctx: any) => ai.ask(ctx, readable(ctx), ctx.body))
  .post("/:id/agent", (ctx: any) => {
    const page = readable(ctx);
    const answer = ai.agent(ctx, page, ctx.body, (id) => versionsOf(ctx, id));
    // Asked plainly rather than line by line: the answer alone, as it always was.
    if (ctx.request.headers.accept?.includes("application/x-ndjson")) return answer;
    const { type, ...rest } = answer;
    return rest;
  })
  .get("/:id/agent/runs", (ctx: any) => ai.runs(ctx, readable(ctx)))
  .patch("/:id/agent/runs/:run", (ctx: any) => ai.updateRun(ctx, readable(ctx), String(ctx.params.run), ctx.body))
  // A board's changes: numbered, kept in its journal, said to everybody on the page. Every so many, folded into
  // the page and the journal trimmed.
  .post("/:id/board/:block", (ctx: any) =>
    ctx.transaction(() => {
      const { pages, before, page } = editable(ctx);
      const b = (page.blocks ?? []).find((x) => x.type === "board" && x.id === ctx.params.block);
      if (!b) throw new HttpError(404, `board ${ctx.params.block} not found`);
      const journal = ctx.collection("_pages_board_journal");
      const board = { ...(b.board ?? {}) };
      for (const row of journal.list({ filter: `page = "${page.id}" && block = "${b.id}"`, sort: "seq", perPage: 500 }).items) {
        if (Number(row.seq) <= Number(board.seq ?? 0)) continue;
        mergeBoard(board, typeof row.ops === "string" ? JSON.parse(row.ops) : row.ops);
        board.seq = Number(row.seq);
      }
      const o = ctx.body ?? {};
      const said = { put: o.put ?? [], links: o.links ?? [], set: o.set ?? [], remove: o.remove ?? [] };
      mergeBoard(board, said);
      const seq = Number(board.seq ?? 0) + 1;
      board.seq = seq;
      b.board = board;
      // Its limits, checked on the board as it would be.
      w.checkedBlocks(page, page.blocks ?? []);
      if (seq % CHECKPOINT_EVERY === 0) {
        w.save(ctx, pages, before);
        for (const row of journal.list({ filter: `page = "${page.id}" && block = "${b.id}"`, perPage: 500 }).items) journal.delete(row.id);
      } else {
        journal.create({ page: page.id, block: b.id, seq, ops: JSON.stringify(said) });
      }
      ctx.realtime.emit(`page:${page.id}`, "board", { block: b.id, by: o.by ?? null, seq, ops: said });
      return { seq };
    }),
  )
  // A few short ideas under a mind map's node; nothing kept, the board puts them on as notes.
  .post("/:id/board/:block/ideas", (ctx: any) => {
    const { page } = editable(ctx, "only somebody who may edit the page asks for ideas on it");
    const cut = (s: unknown, n: number) => [...String(s ?? "")].slice(0, n).join("");
    const topic = cut(String(ctx.body?.topic ?? "").trim(), 300);
    if (!topic) throw new HttpError(400, "ideas about what? write the node first");
    const list = (v: unknown, most: number) => (Array.isArray(v) ? v : []).slice(0, most).map((s) => cut(s, 200));
    const system =
      "You help a class build a mind map. Give 3 to 5 short branches under the node: a few words each, for pupils to read at a glance, in the node's language. Not what is already there, and nothing but the branches.";
    const prompt = JSON.stringify({ page: page.name, map: list(ctx.body?.path, 8), node: topic, already: list(ctx.body?.have, 20) });
    const schema = { type: "object", additionalProperties: false, required: ["ideas"], properties: { ideas: { type: "array", items: { type: "string" } } } };
    const answer = ctx.ai(system, prompt, schema);
    if (!answer) throw new HttpError(400, "AI is not set up");
    const ideas = (Array.isArray(answer.ideas) ? answer.ideas : []).filter((s: unknown) => typeof s === "string").map((s: string) => cut(s.trim(), 120)).filter(Boolean).slice(0, 5);
    return { ideas };
  })
  .post("/:id/tables", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    const fields: any[] = Array.isArray(ctx.body?.fields) && ctx.body.fields.length ? ctx.body.fields : [{ name: "title", type: "text" }];
    const name = `_page_${page.id}_${ctx.newId()}`;
    const made = ctx.collections.create({ name, schema: fields, rules: rulesFor(page, name) }) as any;
    page.tables = [...tablesOf(page), name];
    w.save(ctx, pages, before);
    w.prune(ctx, [page]);
    return { status: 201, body: { collection: name, fields: made.schema } };
  })
  // A table's columns: the whole list it should end up with.
  .patch("/:id/tables/:table", (ctx: any) => {
    const { page } = editable(ctx);
    const table = ctx.params.table;
    if (!tablesOf(page).includes(table)) throw new HttpError(404, `table ${table} of page ${page.id} not found`);
    if (!Array.isArray(ctx.body?.fields)) throw new HttpError(400, "fields is the whole list of columns");
    w.ensureTables(ctx, page);
    const changed = ctx.collections.update(table, { schema: ctx.body.fields }) as any;
    return { collection: table, fields: changed.schema };
  })
  // A table the page grew, and its blocks; not its first, which is the page's own.
  .delete("/:id/tables/:table", (ctx: any) => {
    const { pages, before, page } = editable(ctx);
    const table = ctx.params.table;
    if (table === page.collection) throw new HttpError(400, "a page's first table is the page's own");
    if (!tablesOf(page).includes(table)) throw new HttpError(404, `table ${table} of page ${page.id} not found`);
    if (ctx.collections.get(table)) ctx.collections.delete(table);
    page.tables = (page.tables ?? []).filter((t) => t !== table);
    page.blocks = (page.blocks ?? []).filter((b) => b.table !== table);
    w.touched(ctx, page);
    w.save(ctx, pages, before);
    w.prune(ctx, [page]);
    return { status: 204, body: null };
  })
  // The page and its rows, by whoever made it or a superuser; its subpages move up a level.
  .delete("/:id", (ctx: any) => {
    const id = ctx.params.id;
    const page = one(ctx, String(id));
    if (!page || !mayRead(ctx, page)) throw new HttpError(404, `page ${id} not found`);
    // Its subpages, which move up a level; the page itself is read and not kept, so it goes.
    const pages = found_(ctx, `parent = ${q(id)}`);
    const before = w.track([page, ...pages]);
    if (!ctx.auth.superuser && ctx.auth.id !== page.created_by) throw new HttpError(403, "only whoever made a page deletes it");
    // Already gone when nothing used it.
    for (const table of tablesOf(page)) if (ctx.collections.get(table)) ctx.collections.delete(table);
    ctx.blobs.delete(`cover/${page.id}`);
    ctx.blobs.delete(`image/${page.id}/`);
    ctx.documents.clear(w.VERSIONS, page.id);
    for (const name of ["_pages_publishes", "_pages_seen", "_pages_notes"]) {
      const rows = ctx.collection(name);
      for (let got = rows.list({ filter: `page = "${id}"`, perPage: 500 }); got.items.length; got = rows.list({ filter: `page = "${id}"`, perPage: 500 })) {
        for (const r of got.items) rows.delete(r.id);
      }
    }
    for (const child of pages) if (child.parent === page.id) child.parent = page.parent ?? "";
    w.save(ctx, pages, before);
    return { status: 204, body: null };
  });
