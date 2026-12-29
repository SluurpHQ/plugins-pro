// `sluurp.payments` once an app imports `plugin:payments`: payees, and paying one for something of the app's.
//
//     import "plugin:payments";
//     const { url } = await sluurp.payments.pay({ payee: "shop", amount_cents: 1200, description: "Concert ticket", ref: `ticket:${id}`, back: location.href });
//     location.href = url;
//     // …and back here:
//     const paid = new URLSearchParams(location.search).get("paid");
//     if (paid) (await sluurp.payments.get(paid)).status; // "paid"
import { Sluurp } from "@sluurp/client";

Sluurp.extend("payments", function (this: any) {
  const client = this;
  return {
    /** Who may be paid, and in what money. */
    payees: () => client.send("/payments/payees"),
    /** A superuser's: the app's own payees, and who may pay (a rule). */
    setPayees: (body: unknown) => client.send("/payments/payees", { method: "PUT", body }),
    /** The payment providers installed, and what a payee of each needs. */
    providers: () => client.send("/payments/providers"),
    /** Start paying: the provider's page to send the payer to. */
    pay: (body: unknown) => client.send("/payments", { method: "POST", body }),
    /** One payment, settled with the provider if it was still pending. */
    get: (id: string) => client.send(`/payments/${encodeURIComponent(id)}`),
    /** The caller's payments (everybody's, for a superuser), by `ref`: `ticket:*` for a prefix. */
    list: (query: Record<string, string> = {}) => client.send("/payments", { query }),
  };
});
