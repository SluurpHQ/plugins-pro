// Mail about a page, sent: each person who asked for it, as they asked (see server/mail.ts).
import { one } from "../server/core.ts";
import { send } from "../server/mail.ts";

export default (ctx: any) => {
  const { people, tidings } = ctx.body.payload;
  const page = one(ctx, String(tidings.page ?? ""));
  // What was done: mailed now, kept for the day's letter, or not (no mail asked for, or not theirs to read).
  return page ? send(ctx, people, tidings, page) : { gone: true };
};
