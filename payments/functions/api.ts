// The Payments API, at /api/payments: payees, paying, a payment settled, and the providers' webhooks.
import { confirm, currency, page, payer, payments, pluginPayees, providers, settings, shown, shownPayee, start, tr, webhook, SETTING } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));
const q = (s: unknown) => `"${str(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const mustBeSuperuser = (ctx: any) => {
  if (!ctx.auth.superuser) throw new HttpError(403, "only a superuser changes who is paid");
};

export default router()
  /** Who may be paid: each payee's public face, a plugin's marked with its plugin; and in what money. */
  .get("/payees", (ctx: any) => {
    const s = settings(ctx);
    const items: any[] = s.payees.map(shownPayee);
    for (const p of pluginPayees(ctx).payees) items.push({ ...shownPayee(p), plugin: p.plugin });
    return { items, currency: currency(ctx), create: ctx.auth.superuser ? s.create : null };
  })
  /** The app's own payees, and who may pay. A key or secret left empty is the one kept. */
  .put("/payees", (ctx: any) => {
    mustBeSuperuser(ctx);
    const b = ctx.body ?? {};
    const before = settings(ctx);
    const installed = new Set(providers(ctx).map((x: any) => String(x.id)));
    const out: any[] = [];
    for (const raw of Array.isArray(b.payees) ? b.payees : []) {
      const p = { id: str(raw.id), name: str(raw.name).trim(), provider: str(raw.provider), key: str(raw.key), webhook_secret: str(raw.webhook_secret), client_token: str(raw.client_token) };
      if (!p.name) throw new HttpError(400, tr(ctx.lang, "payments.payee-name"));
      if (p.provider && !installed.has(p.provider)) throw new HttpError(400, tr(ctx.lang, "payments.no-provider", { provider: p.provider }));
      if (!p.id) p.id = ctx.newId();
      const old = before.payees.find((o) => o.id === p.id);
      if (old) {
        p.key ||= old.key;
        p.webhook_secret ||= old.webhook_secret;
        p.client_token ||= old.client_token;
      }
      out.push(p);
    }
    const create = str(b.create);
    if (create.trim() && ctx.ruleError(create)) throw new HttpError(400, `create: ${ctx.ruleError(create)}`);
    ctx.setSetting(SETTING, JSON.stringify({ payees: out, create, currency: str(b.currency ?? before.currency) }));
    return { items: out.map(shownPayee) };
  })

  /** Pay one of the app's own payees for something of the app's: the provider's page to send the payer to. */
  .post("/", async (ctx: any) => {
    const me = payer(ctx);
    const s = settings(ctx);
    if (!ctx.auth.superuser && s.create.trim() && !ctx.rule(s.create)) throw new HttpError(403, tr(ctx.lang, "payments.not-allowed"));
    const b = ctx.body ?? {};
    // Only the app's own payees: an invoice is paid through billing, which knows what is owed.
    const p = s.payees.find((x) => x.id === str(b.payee));
    if (!p) throw new HttpError(404, tr(ctx.lang, "payments.no-payee", { id: str(b.payee) }));
    const cents = Number(b.amount_cents);
    if (!(Number.isInteger(cents) && cents >= 50 && cents <= 1_000_000)) throw new HttpError(400, tr(ctx.lang, "payments.amount-range"));
    const what = str(b.description).trim();
    if (!what || [...what].length > 200 || str(b.ref).length > 200) throw new HttpError(400, tr(ctx.lang, "payments.what-for"));
    return start(ctx, { payee: p.id, cents, what, back: str(b.back), payer: me, purpose: "app", account: ctx.auth.id ?? "", ref: str(b.ref) });
  })
  /** The caller's own payments (everybody's, for a superuser), newest first, by `ref` (`ticket:*` for a prefix). */
  .get("/", (ctx: any) => {
    const me = payer(ctx);
    const parts = ctx.auth.superuser ? [] : [`by = ${q(me)}`];
    const ref = str(ctx.query.ref);
    if (ref) parts.push(ref.endsWith("*") ? `ref ^= ${q(ref.slice(0, -1))}` : `ref = ${q(ref)}`);
    if (ctx.query.status) parts.push(`status = ${q(ctx.query.status)}`);
    const items = payments(ctx).list({ filter: parts.join(" && "), sort: "-created_at", perPage: 500, skipTotal: true }).items;
    return { items: items.map(shown) };
  })

  /** The payment providers installed (`payments-<name>` plugins), and what a payee of each needs. */
  .get("/providers", (ctx: any) => ({ items: providers(ctx) }))
  /** A provider's own page for a payee, where its checkout opens (Paddle's). */
  .get("/page/:payee", async (ctx: any) => {
    const html = await page(ctx, str(ctx.params.payee), str(ctx.query.back));
    if (html === null) throw new HttpError(404, tr(ctx.lang, "payments.no-payee", { id: str(ctx.params.payee) }));
    return { status: 200, body: html, headers: { "content-type": "text/html; charset=utf-8" } };
  })
  /** A provider's call about a payment: Stripe's and Paddle's signed, Mollie's asked back of Mollie. */
  .post("/webhook/:provider/:payee", (ctx: any) => webhook(ctx, str(ctx.params.provider), str(ctx.params.payee), str(ctx.rawBody), ctx.request.headers ?? {}))

  /** One payment, settled with the provider if still pending: its payer's, or a superuser's. */
  .get("/:id", async (ctx: any) => {
    const me = payer(ctx);
    const row = payments(ctx).list({ filter: `id = ${q(ctx.params.id)}`, perPage: 1, skipTotal: true }).items[0];
    if (!row || (!ctx.auth.superuser && row.by !== me)) throw new HttpError(404, tr(ctx.lang, "payments.not-found", { id: str(ctx.params.id) }));
    await confirm(ctx, row.id);
    return shown(payments(ctx).list({ filter: `id = ${q(row.id)}`, perPage: 1, skipTotal: true }).items[0]);
  });
