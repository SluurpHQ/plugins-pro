// Paid online (the webhook, or the way back): the purchase settled once, and its entitlement given.
import { one, purchases, q, settlePurchase } from "../server/core.ts";

export default (ctx: any) => {
  const paid = ctx.body.payload;
  const purchase = one(purchases(ctx), `id = ${q(paid.ref)} || payment = ${q(paid.payment)}`);
  if (!purchase) return { settled: false };
  settlePurchase(ctx, purchase);
  return { settled: true };
};
