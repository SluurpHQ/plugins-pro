// Mollie for the payments plugin: a payment on Mollie's checkout, and its webhook, which only names a payment.
import type { Checkout, Payee, Provider, Standing } from "plugin:payments/server/provider.ts";

async function asked(url: string, key: string, json?: unknown): Promise<any> {
  const r = await fetch(url, {
    method: json === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${key}`, ...(json === undefined ? {} : { "Content-Type": "application/json" }) },
    body: json === undefined ? undefined : JSON.stringify(json),
    signal: AbortSignal.timeout(20_000),
  });
  const said = await r.json();
  if (typeof said?.status === "number") throw new Error(said.detail ?? "refused");
  return said;
}

const mollie: Provider = {
  async open(p: Payee, c: Checkout) {
    const body: any = {
      amount: { currency: c.currency, value: `${Math.trunc(c.cents / 100)}.${String(c.cents % 100).padStart(2, "0")}` },
      description: c.what,
      redirectUrl: c.back,
      metadata: { payment: c.id },
    };
    if (c.webhook) body.webhookUrl = c.webhook;
    const r = await asked("https://api.mollie.com/v2/payments", p.key, body);
    return { providerId: String(r.id ?? ""), url: String(r._links?.checkout?.href ?? "") };
  },

  async standing(p: Payee, id: string): Promise<Standing> {
    const r = await asked(`https://api.mollie.com/v2/payments/${encodeURIComponent(id)}`, p.key);
    return r.status === "paid" ? "paid" : ["failed", "canceled", "expired"].includes(r.status) ? "failed" : "pending";
  },

  // Mollie sends a payment's id and nothing else. What it says is then asked of Mollie, so a forged call changes nothing.
  async webhook(_p: Payee, raw: string) {
    const id = new URLSearchParams(raw).get("id") ?? "";
    return id ? { providerId: id } : {};
  },
};

export default mollie;
