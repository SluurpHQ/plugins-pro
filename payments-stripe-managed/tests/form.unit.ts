// The Checkout session's form, run by `bun test ./tests/form.unit.ts` (Bun alone): where the buyer comes back to.
import { expect, test } from "bun:test";

const { form } = await import("../server/stripe-managed.ts");
const checkout = (back: string) => ({ id: "pay1", cents: 4900, currency: "EUR", what: "App", back }) as any;

test("paid, the buyer comes back to the page asked for; gone back from Stripe, the same page marked cancelled", () => {
  const f = form(checkout("https://shop.example/buy/done"));
  expect(f.success_url).toBe("https://shop.example/buy/done");
  expect(f.cancel_url).toBe("https://shop.example/buy/done?cancelled=1");
  expect(form(checkout("https://shop.example/buy/done?product=app")).cancel_url).toBe("https://shop.example/buy/done?product=app&cancelled=1");
});
