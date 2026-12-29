// Paid online: what it paid for settled in billing's own ledger, once. A payment started here carries what it was
// for in its `ref`; one from before billing was a plugin says it in its `purpose`, `account` and `invoice`.
import { one, payments, q, settle } from "../server/core.ts";

export default (ctx: any) => {
  const paid = ctx.body.payload;
  // Already in the ledger: a webhook and the way back both say so; it pays once.
  if (one(payments(ctx), `id = ${q(paid.payment)}`)) return { settled: false };
  let ref: any = {};
  try {
    ref = JSON.parse(paid.ref || "{}");
  } catch {}
  const purpose = ref.purpose ?? paid.purpose;
  if (purpose !== "invoice" && purpose !== "wallet") return { settled: false };
  ctx.transaction(() =>
    settle(ctx, {
      issuer: ref.issuer ?? paid.payee, account: ref.account ?? paid.account, invoice: ref.invoice ?? paid.invoice ?? "", amount_cents: Number(paid.amount_cents),
      date: String(paid.date || ctx.now()).slice(0, 10), method: "online", reference: "", purpose, provider: paid.provider ?? "", provider_id: paid.provider_id ?? "", by: "",
    }, paid.payment),
  );
  return { settled: true };
};
