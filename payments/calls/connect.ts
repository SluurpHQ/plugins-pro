// `ctx.plugins.call("payments", "connect", { payee, account?, email, back })`: a seller's connected account made (or
// given) and its onboarding link, `{ account, url }`; with `{ payee, account, check: true }`, whether it may be paid yet.
import { connect, connected } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));

export default (ctx: any) => {
  if (!ctx.query?.from) throw new HttpError(403, "sellers are onboarded for a plugin");
  const b = ctx.body ?? {};
  if (b.check) return connected(ctx, str(b.payee), str(b.account));
  return connect(ctx, str(b.payee), str(b.account), str(b.email), str(b.back));
};
