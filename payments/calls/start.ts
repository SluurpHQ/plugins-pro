// `ctx.plugins.call("payments", "start", { payee, cents, what, back, ref, payer?, account?, invoice?, destination?,
// fee_cents? })`: a payment for the calling plugin, `{ id, url }`. Once paid, its `queues/paid` is told.
import { payer, start } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));

export default (ctx: any) => {
  const from = str(ctx.query?.from);
  if (!from) throw new HttpError(403, "payments are started for a plugin; an app pays through POST /api/payments");
  const b = ctx.body ?? {};
  // Who pays: whoever is signed in, else the buyer the plugin proved (a licence, a server).
  const me = ctx.auth.id || (ctx.auth.superuser ? "superuser" : "") || str(b.payer) || payer(ctx);
  return start(ctx, {
    payee: str(b.payee), cents: Number(b.cents ?? 0), what: str(b.what), back: str(b.back), payer: me, purpose: `plugin:${from}`,
    account: str(b.account || me), invoice: str(b.invoice), ref: str(b.ref), destination: str(b.destination), fee_cents: Number(b.fee_cents ?? 0),
  });
};
