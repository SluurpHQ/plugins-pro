// A page's live room (`page:<id>`): who is on it, and its boards' changes as they happen. Whoever may read it.
import { mayRead, one } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

export default (ctx: any) => {
  const id = String(ctx.body?.topic ?? "").slice("page:".length);
  const page = one(ctx, id);
  if (!page || !mayRead(ctx, page)) return { status: 404, body: { message: `page ${id} not found` } };
  return true;
};
