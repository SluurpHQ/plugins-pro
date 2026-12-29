// `ctx.plugins.call("payments", "webhook", { provider, payee, raw, headers })`: a provider's call that reached another
// plugin's address (billing's older `/api/billing/webhook/…`), checked and settled as at `/api/payments/webhook/…`.
import { webhook } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));

export default (ctx: any) => {
  const b = ctx.body ?? {};
  return webhook(ctx, str(b.provider), str(b.payee), str(b.raw), b.headers ?? {});
};
