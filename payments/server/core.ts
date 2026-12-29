// Payments online, for anything an app sells, through provider plugins (`payments-stripe`, `payments-mollie`,
// `payments-paddle`).
//
// One flow for every payment, whoever asks for it:
//
// 1. Start. A pending row in `_payments`, and the provider's hosted page to send the payer to. Nothing about a card
//    ever reaches the server.
// 2. Settle. Coming back to the app (`?paid=<id>` on the page it named), or the provider's webhook, has the server
//    ask the provider how it went: a call claiming "paid" is never believed on its own word.
// 3. Record. A paid payment is `paid` for good; the plugin it was for is told (its `queues/paid`), and an app reads
//    its own back by its `ref`.
//
// Payees are who the money goes to: the app's own, in this plugin's setting, and those other plugins keep (their
// `payees.ts`: billing's issuers). Keys are the superuser's to set and never leave the server.
import messages from "./messages.json";
import type { Payee, Provider, Standing } from "./provider.ts";

export type { Payee } from "./provider.ts";
export const SETTING = "payments";

export interface Settings {
  payees: Payee[];
  /** Who may start a payment: a rule. Empty, anybody signed in. */
  create: string;
  /** ISO 4217. Unset, a plugin's (billing's), else euros. */
  currency: string;
}

export const payments = (ctx: any) => ctx.collection("_payments");
const q = (s: unknown) => `"${String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const one = (ctx: any, filter: string) => payments(ctx).list({ filter, perPage: 1, skipTotal: true }).items[0];

export function tr(lang: string, key: string, vars: Record<string, string> = {}): string {
  const by = (messages as Record<string, Record<string, string>>)[key] ?? {};
  return (by[lang] ?? by.en ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}
const bad = (ctx: any, key: string, vars: Record<string, string> = {}) => new HttpError(400, tr(ctx.lang, key, vars));
const notFound = (ctx: any, id: string) => new HttpError(404, tr(ctx.lang, "payments.not-found", { id }));

const payeeOf = (p: any): Payee => ({
  id: String(p?.id ?? ""),
  name: String(p?.name ?? ""),
  provider: String(p?.provider ?? ""),
  key: String(p?.key ?? ""),
  webhook_secret: String(p?.webhook_secret ?? ""),
  client_token: String(p?.client_token ?? ""),
});

export function settings(ctx: any): Settings {
  let s: any = {};
  try {
    s = JSON.parse(ctx.setting(SETTING) ?? "{}") ?? {};
  } catch {}
  return { payees: Array.isArray(s.payees) ? s.payees.map(payeeOf) : [], create: String(s.create ?? ""), currency: String(s.currency ?? "") };
}

export const online = (p: Payee) => !!p.provider && !!p.key;

/** What anybody may see of a payee. */
export const shownPayee = (p: Payee) => ({
  id: p.id,
  name: p.name,
  provider: p.provider,
  online: online(p),
  has_key: !!p.key,
  has_webhook_secret: !!p.webhook_secret,
  has_client_token: !!p.client_token,
});

/** The payees other plugins keep (`payees.ts`), each with its plugin, and the first currency one says. */
export function pluginPayees(ctx: any): { payees: (Payee & { plugin: string })[]; currency: string } {
  const out: (Payee & { plugin: string })[] = [];
  let currency = "";
  for (const { plugin, answer } of ctx.plugins.ask("payees") ?? []) {
    for (const p of answer?.payees ?? []) out.push({ ...payeeOf(p), plugin });
    if (!currency && String(answer?.currency ?? "").trim()) currency = String(answer.currency).trim();
  }
  return { payees: out, currency };
}

/** A payee by id: the app's own, or a plugin's. */
export function payee(ctx: any, id: string): Payee {
  const own = settings(ctx).payees.find((p) => p.id === id);
  if (own) return own;
  const theirs = pluginPayees(ctx).payees.find((p) => p.id === id);
  if (theirs) return theirs;
  throw new HttpError(404, tr(ctx.lang, "payments.no-payee", { id }));
}

/** The money payments are made in: the setting's, else a plugin's (billing's), else euros. */
export function currency(ctx: any): string {
  const own = settings(ctx).currency.trim();
  return (own || pluginPayees(ctx).currency || "EUR").toUpperCase();
}

/* ------------------------------------------------------------ providers */

/** The provider plugins installed, and what a payee of each needs (their `payment-provider.ts`), for the admin. */
export function providers(ctx: any): Record<string, unknown>[] {
  return (ctx.plugins.ask("payment-provider") ?? []).map(({ plugin, answer }: any) => ({ ...answer, id: plugin.replace(/^payments-/, ""), plugin }));
}

/** A payee's provider: its plugin's main module, `payments-<provider>`. */
export async function provider(ctx: any, name: string): Promise<Provider> {
  if (!/^[a-z0-9-]{1,40}$/.test(name)) throw bad(ctx, "payments.provider");
  try {
    return (await import(`plugin:payments-${name}`)).default as Provider;
  } catch (e) {
    console.warn(`payments-${name} could not be loaded: ${e}`);
    throw new HttpError(400, tr(ctx.lang, "payments.no-provider", { provider: name }));
  }
}

const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const envOf = (ctx: any): Record<string, string> => ctx.env ?? {};

/** Where the provider may call back: this server's origin as the page named it, unless no provider can reach it. */
export function webhookFor(back: string, name: string, payeeId: string): string | null {
  let url: URL;
  try {
    url = new URL(back);
  } catch {
    return null;
  }
  if (url.hostname.includes("localhost") || url.hostname.startsWith("127.")) return null;
  return `${url.origin}/api/payments/webhook/${name}/${payeeId}`;
}

/** The page to come back to, with `paid=<id>` in its query, before any `#route`. */
export function backTo(back: string, id: string): string {
  const at = back.indexOf("#");
  const [page, hash] = at < 0 ? [back, ""] : [back.slice(0, at), back.slice(at)];
  return `${page}${page.includes("?") ? "&" : "?"}paid=${id}${hash}`;
}

/* ------------------------------------------------------------ paying */

export interface Start {
  payee: string;
  cents: number;
  what: string;
  back: string;
  /** Who pays: a user's id, `superuser`, or the buyer a plugin proved (a licence, a server). */
  payer: string;
  /** What it is for: `app`, or `plugin:<name>`, told when it is paid. */
  purpose: string;
  account?: string;
  invoice?: string;
  ref?: string;
  /** Stripe Connect: the seller's account (`acct_…`) and the platform's fee. */
  destination?: string;
  fee_cents?: number;
}

/** Open a payment and record it pending: `{ id, url }`. */
export async function start(ctx: any, s: Start): Promise<{ id: string; url: string }> {
  if (!/^https?:\/\//.test(s.back)) throw bad(ctx, "payments.back-page");
  const p = payee(ctx, s.payee);
  if (!online(p)) throw bad(ctx, "payments.not-online", { name: p.name });
  const by = await provider(ctx, p.provider);
  const money = currency(ctx);
  const row = payments(ctx).create({
    payee: p.id, account: s.account ?? "", invoice: s.invoice ?? "", amount_cents: s.cents, currency: money,
    date: String(ctx.now()).slice(0, 10), method: "online", description: s.what, purpose: s.purpose,
    provider: p.provider, provider_id: "", status: "pending", by: s.payer, ref: s.ref ?? "",
  });
  const back = backTo(s.back, row.id);
  let opened;
  try {
    opened = await by.open(
      p,
      {
        id: row.id, cents: s.cents, currency: money, what: s.what, back,
        webhook: webhookFor(back, p.provider, p.id),
        page: `${new URL(back).origin}/api/payments/page/${encodeURIComponent(p.id)}?back=${encodeURIComponent(back)}`,
        connect: s.destination?.startsWith("acct_") ? { account: s.destination, fee: Number(s.fee_cents ?? 0) } : null,
      },
      envOf(ctx),
    );
  } catch (e: any) {
    payments(ctx).delete(row.id);
    throw bad(ctx, "payments.provider-error", { provider: label(p.provider), error: String(e?.message ?? e) });
  }
  if (!opened.url) {
    payments(ctx).delete(row.id);
    throw bad(ctx, "payments.no-pay-page", { provider: label(p.provider) });
  }
  payments(ctx).update(row.id, { provider_id: opened.providerId });
  return { id: row.id, url: opened.url };
}

/** What the plugin a payment was for is told, by its `queues/<what>`, once: `paid` or `refunded`. */
function tell(ctx: any, row: any, what: "paid" | "refunded", extra: Record<string, unknown> = {}) {
  const plugin = String(row.purpose ?? "").startsWith("plugin:") ? String(row.purpose).slice("plugin:".length) : "";
  if (!plugin) return;
  const told = {
    payment: row.id, ref: row.ref, purpose: row.purpose, amount_cents: row.amount_cents, payee: row.payee, account: row.account,
    invoice: row.invoice, date: row.date, provider: row.provider, provider_id: row.provider_id, ...extra,
  };
  try {
    ctx.queue(`${plugin}/${what}`).add(told, { key: what === "paid" ? row.id : `${row.id}:refunded` });
  } catch (e) {
    console.warn(`payment ${row.id} ${what}, but ${plugin} was not told: ${e}`);
  }
}

/** Ask the provider how a payment went, and settle it if it was paid: its status after. */
export async function confirm(ctx: any, id: string): Promise<string> {
  const row = one(ctx, `id = ${q(id)}`);
  if (!row) throw notFound(ctx, id);
  if (row.status !== "pending" || !row.provider || !row.provider_id) return row.status;
  const p = payee(ctx, row.payee);
  let state: Standing;
  try {
    state = await (await provider(ctx, row.provider)).standing(p, row.provider_id, envOf(ctx));
  } catch (e: any) {
    throw bad(ctx, "payments.provider-error", { provider: label(row.provider), error: String(e?.message ?? e) });
  }
  // Settled once: a second word of the same payment changes nothing.
  if (one(ctx, `id = ${q(id)}`)?.status !== "pending") return one(ctx, `id = ${q(id)}`)?.status ?? state;
  if (state === "paid") {
    payments(ctx).update(id, { status: "paid" });
    tell(ctx, row, "paid");
  } else if (state === "failed") payments(ctx).update(id, { status: "failed" });
  return state;
}

/** A payment given back (refunded, or charged back): marked `refunded`, and its plugin told, once. */
export function refunded(ctx: any, name: string, providerId: string, why: string): boolean {
  const row = one(ctx, `provider = ${q(name)} && provider_id = ${q(providerId)}`);
  if (!row || row.status === "refunded") return false;
  payments(ctx).update(row.id, { status: "refunded" });
  tell(ctx, row, "refunded", { why });
  return true;
}

/** A provider's webhook call, checked by the provider (its signature, or asked back of it), and settled. */
export async function webhook(ctx: any, name: string, payeeId: string, raw: string, headers: Record<string, string>) {
  const p = payee(ctx, payeeId);
  const word = await (await provider(ctx, name)).webhook(p, raw, headers, envOf(ctx));
  if (!word) throw new HttpError(403, tr(ctx.lang, "payments.not-signed"));
  if (word.refund) refunded(ctx, name, word.refund.transaction, word.refund.why);
  const id = word.payment ?? (word.providerId ? one(ctx, `provider = ${q(name)} && provider_id = ${q(word.providerId)}`)?.id : undefined);
  const row = id ? one(ctx, `id = ${q(id)}`) : null;
  // Paid under a new id of the provider's (a signed call said so): the payment goes by it from now on - asked by it
  // below, and refunds name it. Only a pending payment of this provider's takes one.
  if (row && word.settledAs && row.provider === name && row.status === "pending") payments(ctx).update(row.id, { provider_id: word.settledAs });
  if (row) await confirm(ctx, row.id);
  return { received: true };
}

/** A provider's own page for a payee (Paddle's checkout), as HTML; null when it has none. */
export async function page(ctx: any, payeeId: string, back: string): Promise<string | null> {
  const p = payee(ctx, payeeId);
  if (!online(p)) return null;
  return (await provider(ctx, p.provider)).page?.(p, back) ?? null;
}

/** Stripe Connect, for a marketplace: a seller's account onboarded, and whether it may be paid yet. */
export async function connect(ctx: any, payeeId: string, account: string, email: string, back: string) {
  const p = payee(ctx, payeeId);
  const by = await provider(ctx, p.provider);
  if (!by.connect) throw new HttpError(400, tr(ctx.lang, "payments.no-connect", { provider: label(p.provider) }));
  try {
    return await by.connect(p, account, email, back, envOf(ctx));
  } catch (e: any) {
    throw new HttpError(400, String(e?.message ?? e));
  }
}

export async function connected(ctx: any, payeeId: string, account: string): Promise<boolean> {
  const p = payee(ctx, payeeId);
  const by = await provider(ctx, p.provider);
  if (!by.connected) return false;
  try {
    return await by.connected(p, account, envOf(ctx));
  } catch (e: any) {
    throw new HttpError(400, String(e?.message ?? e));
  }
}

/** A payment as its payer or a superuser sees it. */
export const shown = (p: any) => ({
  id: p.id, payee: p.payee, amount_cents: p.amount_cents, currency: p.currency, description: p.description, ref: p.ref,
  purpose: p.purpose, provider: p.provider, status: p.status, date: p.date, by: p.by, created_at: p.created_at,
});

/** A payment as the ledger has it, for the plugin it was for. */
export const get = (ctx: any, id: string) => one(ctx, `id = ${q(id)}`) ?? null;

/** Who pays, as a payment records it: whoever is signed in. */
export function payer(ctx: any): string {
  const me = ctx.auth.id || (ctx.auth.superuser ? "superuser" : "");
  if (!me) throw new HttpError(401, tr(ctx.lang, "payments.sign-in"));
  return me;
}
