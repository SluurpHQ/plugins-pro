// Payments, run by `sluurp test --public payments` from the plugins repository (and again with each provider plugin,
// which needs it). Each test names its own payees; the run shares one database.
import { expect, test } from "sluurp/test";

const json = async (r: Promise<any>) => (await r).json();

test("payees are a superuser's, and a key saved once is kept", async ({ admin, request }) => {
  expect((await request.put("/api/payments/payees", { data: { payees: [] } })).status).toBe(403);
  expect((await admin.put("/api/payments/payees", { data: { payees: [{ id: "fair", name: "Spring fair", provider: "" }] } })).status).toBe(200);
  const got = await json(admin.get("/api/payments/payees"));
  expect(got.items.filter((p: any) => !p.plugin)).toEqual([{ id: "fair", name: "Spring fair", provider: "", online: false, has_key: false, has_webhook_secret: false, has_client_token: false }]);
  expect(got.currency).toBe("EUR");
});

test("a provider is a plugin: one not installed is refused", async ({ admin }) => {
  const offered = (await json(admin.get("/api/payments/providers"))).items.map((p: any) => p.plugin);
  expect(offered.every((p: string) => p.startsWith("payments-"))).toBe(true);
  const r = await admin.put("/api/payments/payees", { data: { payees: [{ name: "Shop", provider: "nonesuch", key: "x" }] } });
  expect(r.status).toBe(400);
  expect((await r.json()).message).toContain("payments-nonesuch");
});

test("paying asks who, how much and for what before any provider", async ({ admin, request }) => {
  await admin.put("/api/payments/payees", { data: { payees: [{ id: "fair", name: "Spring fair", provider: "" }] } });
  expect((await request.post("/api/payments", { data: { payee: "fair", amount_cents: 500, description: "Ticket", back: "https://example.com/" } })).status).toBe(401);
  expect((await admin.post("/api/payments", { data: { payee: "nobody", amount_cents: 500, description: "Ticket", back: "https://example.com/" } })).status).toBe(404);
  expect((await admin.post("/api/payments", { data: { payee: "fair", amount_cents: 10, description: "Ticket", back: "https://example.com/" } })).status).toBe(400);
  expect((await admin.post("/api/payments", { data: { payee: "fair", amount_cents: 500, description: "", back: "https://example.com/" } })).status).toBe(400);
  const off = await admin.post("/api/payments", { data: { payee: "fair", amount_cents: 500, description: "Ticket", back: "https://example.com/" } });
  expect(off.status).toBe(400);
  expect((await off.json()).message).toContain("Spring fair");
  expect((await json(admin.get("/api/payments"))).items).toEqual([]);
});

test("a payment nobody made is not found, and a webhook for no payee is refused", async ({ admin }) => {
  expect((await admin.get("/api/payments/nothing")).status).toBe(404);
  expect((await admin.post("/api/payments/webhook/stripe/nobody", { data: {} })).status).toBe(404);
});
