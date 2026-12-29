// Stripe, run by `sluurp test --public payments-stripe`: with the payments plugin beside it. Its webhook calls are
// believed only signed with the payee's secret, as Stripe signs them.
import { expect, test } from "sluurp/test";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `t=${at},v1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${at}.${body}`)))}`;
}

test("Stripe is offered once installed", async ({ admin }) => {
  const offered = (await (await admin.get("/api/payments/providers")).json()).items;
  const stripe = offered.find((p: any) => p.id === "stripe");
  expect(stripe?.label).toBe("Stripe");
});

test("a webhook call is believed only signed, and only fresh", async ({ admin, request }) => {
  const saved = await admin.put("/api/payments/payees", { data: { payees: [{ id: "shop", name: "Shop", provider: "stripe", key: "rk_test_x", webhook_secret: "whsec_test" }] } });
  expect(saved.status).toBe(200);
  const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { metadata: {} } } });
  // A Blob goes as it is: the bytes signed are the bytes sent.
  const call = (signature: string) => request.post("/api/payments/webhook/stripe/shop", { data: new Blob([body], { type: "application/json" }), headers: { "stripe-signature": signature } });

  expect((await call(await sign("another", body))).status).toBe(403);
  expect((await call(await sign("whsec_test", body, Math.floor(Date.now() / 1000) - 3600))).status).toBe(403);
  const ok = await call(await sign("whsec_test", body));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ received: true });
});
