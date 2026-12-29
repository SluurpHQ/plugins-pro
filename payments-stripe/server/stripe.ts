// Stripe for the payments plugin: Checkout for a payment, Connect for sellers, and its signed webhook calls.
import type { Checkout, Payee, Provider, Standing } from "plugin:payments/server/provider.ts";

/** Stripe's API, or a stand-in on this machine for tests (`STRIPE_API=http://127.0.0.1:…` in the app's env). */
function api(env: Record<string, string> = {}): string {
  const given = String(env.STRIPE_API ?? "").replace(/\/+$/, "");
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(given) ? given : "https://api.stripe.com";
}

async function asked(url: string, key: string, form?: Record<string, string>): Promise<any> {
  const r = await fetch(url, {
    method: form ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const said = await r.json();
  if (said?.error) throw new Error(said.error.message ?? "refused");
  return said;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** Whether a call is Stripe's: an HMAC of `t.body` with the webhook secret, made within five minutes of `now`. */
export async function signed(secret: string, header: string, body: string, now = Date.now() / 1000): Promise<boolean> {
  const parts = header.split(",").map((p) => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1] ?? "";
  if (!(Math.abs(now - Number(t)) <= 300)) return false;
  const want = await hmac(secret, `${t}.${body}`);
  return parts.some(([k, v]) => k === "v1" && v === want);
}

const stripe: Provider = {
  async open(p: Payee, c: Checkout, env) {
    const form: Record<string, string> = {
      mode: "payment",
      success_url: c.back,
      cancel_url: c.back,
      client_reference_id: c.id,
      "metadata[payment]": c.id,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": c.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(c.cents),
      "line_items[0][price_data][product_data][name]": c.what,
    };
    if (c.connect) {
      form["payment_intent_data[transfer_data][destination]"] = c.connect.account;
      form["payment_intent_data[application_fee_amount]"] = String(Math.max(0, c.connect.fee));
    }
    const r = await asked(`${api(env)}/v1/checkout/sessions`, p.key, form);
    return { providerId: String(r.id ?? ""), url: String(r.url ?? "") };
  },

  async standing(p: Payee, id: string, env): Promise<Standing> {
    const r = await asked(`${api(env)}/v1/checkout/sessions/${encodeURIComponent(id)}`, p.key);
    return r.payment_status === "paid" ? "paid" : r.status === "expired" ? "failed" : "pending";
  },

  async webhook(p: Payee, raw: string, headers: Record<string, string>) {
    if (!p.webhook_secret || !(await signed(p.webhook_secret, headers["stripe-signature"] ?? "", raw))) return null;
    const event = JSON.parse(raw);
    return { payment: event?.data?.object?.metadata?.payment ? String(event.data.object.metadata.payment) : undefined };
  },

  /** A seller's connected account (Express), made the first time with the payee's key, and the link that onboards it. */
  async connect(p: Payee, account: string, email: string, back: string, env) {
    if (!account) {
      const form: Record<string, string> = { type: "express", "capabilities[transfers][requested]": "true", "capabilities[card_payments][requested]": "true" };
      if (email) form.email = email;
      account = String((await asked(`${api(env)}/v1/accounts`, p.key, form)).id ?? "");
    }
    const r = await asked(`${api(env)}/v1/account_links`, p.key, { account, refresh_url: back, return_url: back, type: "account_onboarding" });
    return { account, url: String(r.url ?? "") };
  },

  /** Whether a connected account may be paid yet: its onboarding finished. */
  async connected(p: Payee, account: string, env) {
    const r = await asked(`${api(env)}/v1/accounts/${encodeURIComponent(account)}`, p.key);
    return !!r.charges_enabled && !!r.payouts_enabled;
  },
};

export default stripe;
