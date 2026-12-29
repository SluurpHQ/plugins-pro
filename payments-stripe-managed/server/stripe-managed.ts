// Stripe Managed Payments for the payments plugin: Stripe as the merchant of record ("Sold through Link"), which charges
// the sales tax and pays it where it is due. A Stripe Checkout session per payment with managed_payments on and the
// product's tax code; its webhook calls believed only signed as Stripe signs them. Digital products only, no Connect.
// Standalone: nothing of the Stripe plugin (payments-stripe) is needed beside it.
import type { Checkout, Payee, Provider, Standing } from "plugin:payments/server/provider.ts";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** Whether a call is Stripe's: an HMAC of `t.body` with the webhook secret (its `Stripe-Signature` header), made within
 *  five minutes of `now`. */
export async function signed(secret: string, header: string, body: string, now = Date.now() / 1000): Promise<boolean> {
  const parts = header.split(",").map((p) => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1] ?? "";
  if (!(Math.abs(now - Number(t)) <= 300)) return false;
  const want = await hmac(secret, `${t}.${body}`);
  return parts.some(([k, v]) => k === "v1" && v === want);
}

/** The API version Managed Payments needs at least (sent with every call: the account's own default may be older). */
export const VERSION = "2025-03-31.basil";
/** The product's tax code: downloadable software, personal use (eligible for Managed Payments); `STRIPE_TAX_CODE` in the
 *  app's env for another eligible one. */
const taxCode = (env: Record<string, string> = {}) => (/^txcd_\d{8}$/.test(String(env.STRIPE_TAX_CODE ?? "")) ? String(env.STRIPE_TAX_CODE) : "txcd_10202000");
/** Whether the price includes the tax (the default: what the buyer sees is what they pay, as EU price rules expect) or
 *  has it added on top (`STRIPE_TAX_BEHAVIOR=exclusive`). */
const taxBehavior = (env: Record<string, string> = {}) => (env.STRIPE_TAX_BEHAVIOR === "exclusive" ? "exclusive" : "inclusive");

/** Stripe's API, or a stand-in on this machine for tests (`STRIPE_API=http://127.0.0.1:…` in the app's env). */
function api(env: Record<string, string> = {}): string {
  const given = String(env.STRIPE_API ?? "").replace(/\/+$/, "");
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(given) ? given : "https://api.stripe.com";
}

async function asked(url: string, key: string, form?: Record<string, string>): Promise<any> {
  const r = await fetch(url, {
    method: form ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, "Stripe-Version": VERSION, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const said = await r.json();
  if (said?.error) throw new Error(said.error.message ?? "refused");
  return said;
}

/** The Checkout session's form: Managed Payments on, the price, its tax behaviour and the tax code inline (nothing it doesn't allow:
 *  no payment method types, tax settings, shipping or Connect). */
export function form(c: Checkout, env: Record<string, string> = {}): Record<string, string> {
  return {
    mode: "payment",
    success_url: c.back,
    cancel_url: `${c.back}${c.back.includes("?") ? "&" : "?"}cancelled=1`,   // (gone back from Stripe: the page told, nothing paid)
    client_reference_id: c.id,
    "metadata[payment]": c.id,
    "managed_payments[enabled]": "true",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": c.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(c.cents),
    "line_items[0][price_data][product_data][name]": c.what,
    "line_items[0][price_data][product_data][tax_code]": taxCode(env),
    "line_items[0][price_data][tax_behavior]": taxBehavior(env),
  };
}

const managed: Provider = {
  async open(p: Payee, c: Checkout, env) {
    if (c.connect) throw new Error("Managed Payments doesn't take payments for connected accounts");
    const r = await asked(`${api(env)}/v1/checkout/sessions`, p.key, form(c, env));
    return { providerId: String(r.id ?? ""), url: String(r.url ?? "") };
  },

  async standing(p: Payee, id: string, env): Promise<Standing> {
    const r = await asked(`${api(env)}/v1/checkout/sessions/${encodeURIComponent(id)}`, p.key);
    return r.payment_status === "paid" ? "paid" : r.status === "expired" ? "failed" : "pending";
  },

  async webhook(p: Payee, raw: string, headers: Record<string, string>, env = {}) {
    if (!p.webhook_secret || !(await signed(p.webhook_secret, headers["stripe-signature"] ?? "", raw))) return null;
    const event = JSON.parse(raw);
    const o = event?.data?.object ?? {};
    // Given back: refunded in full (when the refund is issued: no call comes when the money reaches the buyer), or a
    // chargeback lost. Stripe names the charge's payment intent; the payment goes by its Checkout session, asked for by it.
    const why = event?.type === "charge.refunded" && o.refunded === true ? "refunded" : event?.type === "charge.dispute.closed" && o.status === "lost" ? "charged back" : "";
    if (why) {
      if (!o.payment_intent) return {};
      const found = await asked(`${api(env)}/v1/checkout/sessions?payment_intent=${encodeURIComponent(String(o.payment_intent))}&limit=1`, p.key);
      const session = found?.data?.[0]?.id;
      return session ? { refund: { transaction: String(session), why } } : {};
    }
    return { payment: o.metadata?.payment ? String(o.metadata.payment) : undefined };
  },
};

export default managed;
