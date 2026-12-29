// A licence asked for by another plugin (a sale in the Store): issued, and its key sent back to `reply`.
import { issueNew, product } from "../server/core.ts";

export default async (ctx: any) => {
  const b = ctx.body.payload ?? {};
  const issued = await issueNew(ctx, product(ctx, String(b.product ?? "")), b);
  // (`issued` as the admin lists a licence: its id is the licence's own, the `ref` it is revoked by)
  if (b.reply) ctx.queue(String(b.reply)).add({ ref: b.ref, key: issued.key, id: issued.id });
  return { issued: issued.id };
};
