// `ctx.plugins.call("payments", "get", { id })`: a payment as the ledger has it, `{ id, payee, account, amount_cents,
// purpose, ref, status, … }`, or null. Only the plugin it was for may read it.
import { get } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

export default (ctx: any) => {
  const row = get(ctx, String(ctx.body?.id ?? ""));
  return row && row.purpose === `plugin:${ctx.query?.from ?? ""}` ? row : null;
};
