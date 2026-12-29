// Who billing takes payments for: each issuer with its own provider and keys (asked by Sluurp's payments, run as
// the system); and the money billing bills in.
import { currencyOf, issuerData, issuers, rows, settings } from "./server/core.ts";

export const rule = "";
export const runAs = "system";

export default (ctx: any) => ({
  payees: rows(issuers(ctx), "", "created_at").map((r) => {
    const d = issuerData(r);
    return { id: d.id, name: String(d.name ?? ""), provider: String(d.provider ?? ""), key: String(d.provider_key ?? ""), webhook_secret: String(d.webhook_secret ?? ""), client_token: String(d.client_token ?? "") };
  }),
  currency: currencyOf(settings(ctx)),
});
