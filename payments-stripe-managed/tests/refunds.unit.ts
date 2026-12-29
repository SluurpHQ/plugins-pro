// The webhook's refunds, run by `bun test ./tests/refunds.unit.ts` (Bun alone, no Sluurp: the provider is a plain object,
// Stripe a stand-in on this machine). A charge refunded in full, or a chargeback lost, names its Checkout session.
import { afterAll, expect, test } from "bun:test";

const { default: managed, signed } = await import("../server/stripe-managed.ts");
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign(secret: string, body: string, at = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `t=${at},v1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${at}.${body}`)))}`;
}

const stripe = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch(req) {
    const u = new URL(req.url);
    if (req.method === "GET" && u.pathname === "/v1/checkout/sessions")
      return Response.json({ data: u.searchParams.get("payment_intent") === "pi_1" ? [{ id: "cs_1" }] : [] });
    if (req.method === "GET" && u.pathname === "/v1/checkout/sessions/cs_expired") return Response.json({ id: "cs_expired", status: "expired", payment_status: "unpaid" });
    if (req.method === "GET" && u.pathname === "/v1/checkout/sessions/cs_open") return Response.json({ id: "cs_open", status: "open", payment_status: "unpaid" });
    return Response.json({ error: { message: "not here" } }, { status: 404 });
  },
});
afterAll(() => stripe.stop(true));

const payee: any = { id: "shop", name: "Shop", provider: "stripe-managed", key: "rk_test_x", webhook_secret: "whsec_test" };
const env = { STRIPE_API: `http://127.0.0.1:${stripe.port}` };
const call = async (event: object, secret = "whsec_test") => {
  const body = JSON.stringify(event);
  return managed.webhook(payee, body, { "stripe-signature": await sign(secret, body) }, env);
};

test("unsigned, wrongly signed or stale calls are not believed", async () => {
  expect(await call({ type: "charge.refunded", data: { object: { payment_intent: "pi_1", refunded: true } } }, "whsec_other")).toBeNull();
  expect(await managed.webhook(payee, "{}", { "stripe-signature": "forged" }, env)).toBeNull();
  expect(await signed("whsec_test", await sign("whsec_test", "{}", Math.floor(Date.now() / 1000) - 3600), "{}")).toBe(false);
  expect(await signed("whsec_test", await sign("whsec_test", "{}"), "{}")).toBe(true);
});

test("a charge refunded in full names its session", async () => {
  expect(await call({ type: "charge.refunded", data: { object: { payment_intent: "pi_1", refunded: true } } })).toEqual({ refund: { transaction: "cs_1", why: "refunded" } });
});

test("a chargeback lost names its session; one won does not", async () => {
  expect(await call({ type: "charge.dispute.closed", data: { object: { payment_intent: "pi_1", status: "lost" } } })).toEqual({ refund: { transaction: "cs_1", why: "charged back" } });
  expect(await call({ type: "charge.dispute.closed", data: { object: { payment_intent: "pi_1", status: "won", metadata: {} } } })).toEqual({ payment: undefined });
});

test("a partial refund, or a charge of no session of ours, gives nothing back", async () => {
  expect((await call({ type: "charge.refunded", data: { object: { payment_intent: "pi_1", refunded: false, metadata: {} } } })).refund).toBeUndefined();
  expect(await call({ type: "charge.refunded", data: { object: { payment_intent: "pi_other", refunded: true } } })).toEqual({});
});

test("a completed checkout still names its payment", async () => {
  expect(await call({ type: "checkout.session.completed", data: { object: { metadata: { payment: "p1" } } } })).toEqual({ payment: "p1" });
});

test("an expired checkout names its payment, and the session's standing is then failed", async () => {
  expect(await call({ type: "checkout.session.expired", data: { object: { metadata: { payment: "p2" } } } })).toEqual({ payment: "p2" });
  expect(await managed.standing(payee, "cs_expired", env)).toBe("failed");
  expect(await managed.standing(payee, "cs_open", env)).toBe("pending");
});
