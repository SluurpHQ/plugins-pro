// Paddle for the payments plugin: a merchant of record. A transaction priced for the payment, its checkout opened by
// Paddle.js on a page of this server's, its signed webhook calls, and refunds and chargebacks.
import type { Checkout, Payee, Provider, Standing } from "plugin:payments/server/provider.ts";

const api = (key: string) => (key.startsWith("pdl_sdbx_") ? "https://sandbox-api.paddle.com" : "https://api.paddle.com");

async function asked(url: string, key: string, json?: unknown): Promise<any> {
  const r = await fetch(url, {
    method: json === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${key}`, ...(json === undefined ? {} : { "Content-Type": "application/json" }) },
    body: json === undefined ? undefined : JSON.stringify(json),
    signal: AbortSignal.timeout(20_000),
  });
  const said = await r.json();
  if (said?.error) throw new Error(said.error.detail ?? "refused");
  return said;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** Whether a call is Paddle's: `ts=…;h1=…`, an HMAC of `ts:body` with the webhook secret, within five minutes of `now`. */
export async function signed(secret: string, header: string, body: string, now = Date.now() / 1000): Promise<boolean> {
  const parts = header.split(";").map((p) => p.split("="));
  const ts = parts.find(([k]) => k === "ts")?.[1] ?? "";
  if (!(Math.abs(now - Number(ts)) <= 300)) return false;
  const want = await hmac(secret, `${ts}:${body}`);
  return parts.some(([k, v]) => k === "h1" && v === want);
}

/** The transaction an `adjustment.*` event gives back in full, approved, and why; null for anything else. */
export function refund(event: any): { transaction: string; why: string } | null {
  if (!String(event?.event_type ?? "").startsWith("adjustment.")) return null;
  const a = event.data ?? {};
  const why = a.action === "refund" ? "refunded" : a.action === "chargeback" ? "charged back" : null;
  if (!why || a.status !== "approved" || (a.type ?? "full") !== "full" || !a.transaction_id) return null;
  return { transaction: String(a.transaction_id), why };
}

const paddle: Provider = {
  async open(p: Payee, c: Checkout) {
    const r = await asked(`${api(p.key)}/transactions`, p.key, {
      items: [{ quantity: 1, price: { description: c.what, unit_price: { amount: String(c.cents), currency_code: c.currency.toUpperCase() }, product: { name: c.what, tax_category: "standard" } } }],
      custom_data: { payment: c.id },
      checkout: { url: c.page },
    });
    return { providerId: String(r.data?.id ?? ""), url: String(r.data?.checkout?.url ?? "") };
  },

  async standing(p: Payee, id: string): Promise<Standing> {
    const r = await asked(`${api(p.key)}/transactions/${encodeURIComponent(id)}`, p.key);
    return ["paid", "completed"].includes(r.data?.status) ? "paid" : r.data?.status === "canceled" ? "failed" : "pending";
  },

  async webhook(p: Payee, raw: string, headers: Record<string, string>) {
    if (!p.webhook_secret || !(await signed(p.webhook_secret, headers["paddle-signature"] ?? "", raw))) return null;
    const event = JSON.parse(raw);
    const back = refund(event);
    if (back) return { refund: back };
    return { payment: event?.data?.custom_data?.payment ? String(event.data.custom_data.payment) : undefined };
  },

  /** Where Paddle sends the payer: Paddle.js opens the checkout over it, then goes back to the app's page. */
  page(p: Payee, back: string): string | null {
    if (!p.client_token) return null;
    const to = /^https?:\/\//.test(back) ? back : "/";
    const esc = (v: string) => JSON.stringify(v).replace(/</g, "\\u003c");
    const title = p.name.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font:15px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;color:#666">…
<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
<script>
const back = ${esc(to)};
${p.key.startsWith("pdl_sdbx_") ? 'Paddle.Environment.set("sandbox");' : ""}
Paddle.Initialize({ token: ${esc(p.client_token)}, eventCallback: (e) => {
  if (e.name === "checkout.completed") setTimeout(() => location.replace(back), 1500);
  if (e.name === "checkout.closed") location.replace(back);
} });
</script>`;
  },
};

export default paddle;
