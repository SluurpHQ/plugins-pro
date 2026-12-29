// Lemon Squeezy for the payments plugin: a merchant of record. A checkout priced for the payment (on the store's one
// product), its hosted checkout page, its signed webhook calls, and refunds. Paying makes an order with an id of its
// own: the webhook hands it over (Word.settledAs) and the payment is asked about by it from then on.
import type { Checkout, Payee, Provider, Standing, Word } from "plugin:payments/server/provider.ts";

/** Lemon Squeezy's API, or a stand-in on this machine for tests (`LEMONSQUEEZY_API=http://127.0.0.1:…` in the app's env). */
function api(env: Record<string, string> = {}): string {
  const given = String(env.LEMONSQUEEZY_API ?? "").replace(/\/+$/, "");
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(given) ? given : "https://api.lemonsqueezy.com";
}

async function asked(url: string, key: string, json?: unknown): Promise<any> {
  const r = await fetch(url, {
    method: json === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/vnd.api+json", ...(json === undefined ? {} : { "Content-Type": "application/vnd.api+json" }) },
    body: json === undefined ? undefined : JSON.stringify(json),
    signal: AbortSignal.timeout(20_000),
  });
  const said = await r.json().catch(() => ({}));
  if (!r.ok || said?.errors) throw new Error(said?.errors?.[0]?.detail ?? said?.errors?.[0]?.title ?? `refused (${r.status})`);
  return said;
}

/** The store and the product variant checkouts are made on, found once per key: the account's first store, and its
 *  first product's first variant (the product a merchant of record taxes the sale as). */
const found = new Map<string, { store: string; variant: string; currency: string }>();
async function shop(key: string, env: Record<string, string>) {
  const known = found.get(key);
  if (known) return known;
  const store = (await asked(`${api(env)}/v1/stores`, key)).data?.[0];
  if (!store) throw new Error("no store on this Lemon Squeezy account");
  const product = (await asked(`${api(env)}/v1/products?filter[store_id]=${encodeURIComponent(store.id)}`, key)).data?.[0];
  if (!product) throw new Error("the store has no product: make one (its price is set per payment)");
  const variant = (await asked(`${api(env)}/v1/variants?filter[product_id]=${encodeURIComponent(product.id)}`, key)).data?.[0];
  if (!variant) throw new Error("the store's product has no variant");
  const got = { store: String(store.id), variant: String(variant.id), currency: String(store.attributes?.currency ?? "").toUpperCase() };
  found.set(key, got);
  return got;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** Whether a call is Lemon Squeezy's: `X-Signature`, an HMAC (SHA-256, hex) of the body with the signing secret. */
export async function signed(secret: string, header: string, body: string): Promise<boolean> {
  const want = await hmac(secret, body);
  const got = String(header).trim().toLowerCase();
  if (got.length !== want.length) return false;
  let diff = 0;   // (in constant time)
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

/** What an event says: an order made (paid, under its own id), or one refunded in full. */
export function word(event: any): Word {
  const name = String(event?.meta?.event_name ?? "");
  const order = event?.data?.type === "orders" ? event.data : null;
  const payment = event?.meta?.custom_data?.payment ? String(event.meta.custom_data.payment) : undefined;
  if (name === "order_created" && order?.id) return { payment, settledAs: String(order.id) };
  if (name === "order_refunded" && order?.id && order.attributes?.status === "refunded") return { refund: { transaction: String(order.id), why: "refunded" } };
  return { payment };
}

const lemonsqueezy: Provider = {
  async open(p: Payee, c: Checkout, env) {
    const s = await shop(p.key, env);
    if (s.currency && s.currency !== c.currency.toUpperCase()) throw new Error(`the Lemon Squeezy store sells in ${s.currency}, these payments are in ${c.currency.toUpperCase()}`);
    const r = await asked(`${api(env)}/v1/checkouts`, p.key, {
      data: {
        type: "checkouts",
        attributes: {
          custom_price: c.cents,
          product_options: { name: c.what, redirect_url: c.back, enabled_variants: [Number(s.variant)] },
          checkout_data: { custom: { payment: c.id } },
        },
        relationships: { store: { data: { type: "stores", id: s.store } }, variant: { data: { type: "variants", id: s.variant } } },
      },
    });
    return { providerId: String(r.data?.id ?? ""), url: String(r.data?.attributes?.url ?? "") };
  },

  /** By the order (its id is a number); still the checkout's id (no order yet, the webhook not come): pending. */
  async standing(p: Payee, id: string, env): Promise<Standing> {
    if (!/^\d+$/.test(id)) return "pending";
    const status = (await asked(`${api(env)}/v1/orders/${encodeURIComponent(id)}`, p.key)).data?.attributes?.status;
    return ["paid", "refunded", "partial_refund"].includes(status) ? "paid" : status === "failed" ? "failed" : "pending";
  },

  async webhook(p: Payee, raw: string, headers: Record<string, string>) {
    if (!p.webhook_secret || !(await signed(p.webhook_secret, headers["x-signature"] ?? "", raw))) return null;
    return word(JSON.parse(raw));
  },
};

export default lemonsqueezy;
