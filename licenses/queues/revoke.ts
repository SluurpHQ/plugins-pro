// A licence no longer honoured, asked by another plugin (a purchase refunded in the Store): revoked, with every
// activation made from it, so the product's revoked list carries them all. Again, nothing changes.
import { licences, one, q, revokeAll } from "../server/core.ts";

export default (ctx: any) => {
  const b = ctx.body.payload ?? {};
  const bought = one(licences(ctx), `ref = ${q(String(b.id ?? ""))}`);
  if (!bought) return { revoked: 0 };
  return { revoked: revokeAll(ctx, bought, String(b.why ?? "")) };
};
