// Sign-ups on a page (`join`): a joiner's row is theirs by `by`, within the page's places and terms; on a page whose
// rows are claimed, `by` is how a joiner takes a free time or gives theirs back. Editors write anything.
import { mayEdit, type Page } from "../server/core.ts";

const isTable = (c: string) => c.startsWith("_page_") || c.startsWith("page_");

/** The page whose first table this is, found by its column. */
function pageOf(ctx: any): Page | undefined {
  const r = ctx.db.first("_pages", { filter: `collection = "${ctx.collection.replace(/"/g, "")}"` });
  const p: Page | undefined = r ? (typeof r.data === "string" ? JSON.parse(r.data) : r.data) : undefined;
  return p?.join ? p : undefined;
}

function signup(ctx: any) {
  if (!isTable(ctx.collection) || !ctx.auth.id) return null;
  const page = pageOf(ctx);
  if (!page) return null;
  const editor = mayEdit({ auth: ctx.auth, rule: ctx.rule }, page);
  return { page, join: page.join, editor, me: ctx.auth.id as string };
}

const isOpen = (page: Page, join: any) => !join.open || page.values?.[join.open] === true;

function most(page: Page, join: any, or: number | null): number | null {
  if (typeof join.limit === "number") return join.limit;
  if (typeof join.limit === "string") {
    const n = Number(page.values?.[join.limit]);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : or;
  }
  return or;
}

export function beforeCreate(ctx: any) {
  const s = signup(ctx);
  if (!s) return;
  const { page, join, editor, me } = s;
  const row = { ...ctx.record };
  if (editor) {
    // A time to be claimed is nobody's yet.
    if (!join.claim && row.by == null) row.by = me;
    return row;
  }
  if (join.claim) ctx.reject("take one of the times there are");
  row.by = me;
  if (!isOpen(page, join)) ctx.reject("sign-ups are closed");
  const field = join.self?.field;
  if (field) {
    const whom = String(row[field] ?? "");
    const via = String(join.self?.via ?? "").split(".");
    const mine =
      whom === me ||
      (via.length === 3 && /^[A-Za-z0-9]+$/.test(whom) && ctx.db.count(via[0], `${via[1]} = "${whom}" && ${via[2]} = "${me}"`) > 0);
    if (!mine) ctx.reject("you may sign up yourself, or somebody you answer for");
  }
  const limit = most(page, join, null);
  if (limit != null && ctx.db.count(ctx.collection) >= limit) ctx.reject("there are no places left", 409);
  return row;
}

export function beforeUpdate(ctx: any) {
  const s = signup(ctx);
  if (!s || s.editor) return;
  const { page, join, me } = s;
  const row = { ...ctx.record };
  if (join.self?.field) delete row[join.self.field];
  const has = "by" in row;
  const wanted = row.by;
  delete row.by;
  if (!join.claim) return row;
  const holder = String(ctx.previous?.by ?? "");
  if (holder && holder !== me) ctx.reject("somebody has taken it", 409);
  const who = has ? String(wanted ?? "") : null;
  if (who === me && !holder) {
    if (!isOpen(page, join)) ctx.reject("sign-ups are closed");
    if (ctx.db.count(ctx.collection, `by = "${me}"`) >= (most(page, join, 1) ?? 1)) ctx.reject("you have already taken one", 409);
    row.by = me;
  } else if (who === "" && holder === me) {
    // Given back: free for somebody else.
    row.by = null;
  } else if (who === me) {
  } else if (who !== null) {
    ctx.reject("you may take a time for yourself only");
  } else if (!holder) {
    // Answers on a free row are not theirs to write.
    ctx.reject("take the time first");
  }
  return row;
}
