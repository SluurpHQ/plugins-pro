// Lemon Squeezy, run by `sluurp test --public payments-lemonsqueezy`: with the payments plugin beside it. Its webhook calls
// are believed only signed with the payee's signing secret, as Lemon Squeezy signs them (X-Signature: an HMAC of the body).
import { expect, test } from "sluurp/test";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
}

test("Lemon Squeezy is offered once installed", async ({ admin }) => {
  const offered = (await (await admin.get("/api/payments/providers")).json()).items;
  expect(offered.map((p: any) => p.id)).toEqual(["lemonsqueezy"]);
  expect(offered[0].label).toBe("Lemon Squeezy");
});

test("a webhook call is believed only signed with the payee's secret", async ({ admin, request }) => {
  const saved = await admin.put("/api/payments/payees", { data: { payees: [{ id: "shop", name: "Shop", provider: "lemonsqueezy", key: "test-key", webhook_secret: "signing-secret" }] } });
  expect(saved.status).toBe(200);
  // an order made for a payment nobody made: believed, and harmless
  const body = JSON.stringify({ meta: { event_name: "order_created", custom_data: { payment: "nobody" } }, data: { type: "orders", id: "4242", attributes: { status: "paid" } } });
  const call = (signature: string, raw = body) => request.post("/api/payments/webhook/lemonsqueezy/shop", { data: new Blob([raw], { type: "application/json" }), headers: { "x-signature": signature } });

  expect((await call(await sign("another", body))).status).toBe(403);
  expect((await call("")).status).toBe(403);
  const ok = await call(await sign("signing-secret", body));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ received: true });

  // a full refund of an order this app never had: believed, nothing to give back
  const refund = JSON.stringify({ meta: { event_name: "order_refunded" }, data: { type: "orders", id: "4242", attributes: { status: "refunded" } } });
  expect((await call(await sign("signing-secret", refund), refund)).status).toBe(200);
});
