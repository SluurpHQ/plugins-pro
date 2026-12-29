// Paddle, run by `sluurp test --public payments-paddle`: with the payments plugin beside it. Its webhook calls are
// believed only signed with the payee's secret and fresh, as Paddle signs them; its checkout opens on a page of ours.
import { expect, test } from "sluurp/test";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `ts=${at};h1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${at}:${body}`)))}`;
}

const payee = { id: "shop", name: "Shop <Ltd>", provider: "paddle", key: "pdl_sdbx_apikey_x", webhook_secret: "pdl_ntfset_x" };

test("Paddle is offered once installed, asking for a client token", async ({ admin }) => {
  const offered = (await (await admin.get("/api/payments/providers")).json()).items;
  expect(offered.map((p: any) => p.id)).toEqual(["paddle"]);
  expect(offered[0].label).toBe("Paddle");
  expect(offered[0].client_token).toBe(true);
});

test("a webhook call is believed only signed, and only fresh", async ({ admin, request }) => {
  expect((await admin.put("/api/payments/payees", { data: { payees: [payee] } })).status).toBe(200);
  const body = JSON.stringify({ event_type: "transaction.completed", data: { id: "txn_1", custom_data: { payment: "nobody" } } });
  const call = (signature: string, raw = body) => request.post("/api/payments/webhook/paddle/shop", { data: new Blob([raw], { type: "application/json" }), headers: { "paddle-signature": signature } });

  expect((await call(await sign("another", body))).status).toBe(403);
  expect((await call(await sign(payee.webhook_secret, body, Math.floor(Date.now() / 1000) - 3600))).status).toBe(403);
  expect((await call("")).status).toBe(403);
  const ok = await call(await sign(payee.webhook_secret, body));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ received: true });

  // a refund and a chargeback of a transaction this app never had: believed, nothing to give back
  for (const action of ["refund", "chargeback"]) {
    const back = JSON.stringify({ event_type: "adjustment.updated", data: { action, status: "approved", type: "full", transaction_id: "txn_1" } });
    expect((await call(await sign(payee.webhook_secret, back), back)).status).toBe(200);
  }
});

test("the checkout opens on a page of ours, with nothing in it that runs but Paddle's", async ({ admin, request }) => {
  expect((await admin.put("/api/payments/payees", { data: { payees: [payee] } })).status).toBe(200);
  expect((await request.get("/api/payments/page/shop?back=https://example.com/")).status).toBe(404);

  const token = "test_</script><script>alert(1)</script>";
  expect((await admin.put("/api/payments/payees", { data: { payees: [{ ...payee, client_token: token }] } })).status).toBe(200);
  const r = await request.get(`/api/payments/page/shop?back=${encodeURIComponent("https://example.com/done")}`);
  expect(r.status).toBe(200);
  const html = await r.text();
  expect(html).toContain("<title>Shop &lt;Ltd></title>");
  expect(html).toContain('const back = "https://example.com/done"');
  expect(html).toContain('Paddle.Environment.set("sandbox")');
  expect(html).not.toContain("</script><script>alert(1)");
  expect(html).toContain("\\u003c/script>");

  const elsewhere = await (await request.get(`/api/payments/page/shop?back=${encodeURIComponent("javascript:alert(1)")}`)).text();
  expect(elsewhere).toContain('const back = "/"');
});
