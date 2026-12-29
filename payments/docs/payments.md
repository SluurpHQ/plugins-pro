---
title: Payments
description: Payments online through Stripe, Mollie, Paddle or Lemon Squeezy, each on the provider's own checkout page, settled by asking the provider.
section: Plugins
order: 40
---

# Payments

Payments online through Stripe, Mollie, Paddle or Lemon Squeezy, each on the provider's own checkout page, settled by asking the provider.

The `payments` plugin takes money online for anything your app sells. Each provider is a plugin of its own: install only the ones you use. To take payments with Stripe:

```sh title="Terminal"
sluurp plugin add payments payments-stripe
```

Features include:

- The provider's own checkout page, so nothing about a card reaches your server
- Payments settled by asking the provider, never on a call's word alone, and webhooks checked by their signatures
- Refunds and chargebacks followed, where the provider reports them (Paddle and Lemon Squeezy)
- Other plugins (Invoicing, the Store) taking payments through it

## Set up a payee

A payee is who the money goes to: a name, a provider and its keys. Open **Payments** in the admin and add one; each installed provider asks for what it needs. Keys are kept on the server and never shown again.

Point the provider's webhook at the address the admin shows, `/api/payments/webhook/<provider>/<payee>`.

On the same screen, set who may pay, as a rule. By default, anybody signed in may.

## Take a payment in the browser

```ts title="app.ts"
import "plugin:payments";

const { url } = await sluurp.payments.pay({
  payee: "shop",
  amount_cents: 1200,
  description: "Concert ticket",
  ref: `ticket:${ticket.id}`,
  back: location.href,
});
location.href = url;
```

The payer goes to the provider's page, and comes back to `back` with `?paid=<id>` in the address. Then ask how it went:

```ts title="app.ts"
const paid = new URLSearchParams(location.search).get("paid");
if (paid) (await sluurp.payments.get(paid)).status; // "paid"
```

`get(id)` asks the provider and settles the payment if it was paid. `list({ ref: "ticket:*" })` gives the person's own payments, or everybody's to a superuser; a trailing `*` matches the start of a `ref`.

## Take a payment from a plugin

```ts title="functions/api.ts"
const { id, url } = ctx.plugins.call("payments", "start", { payee: "shop", cents: 1200, what: "Concert ticket", back, ref: ticket.id });
```

Once it is paid, your plugin's `queues/paid.ts` is given the payment, and `queues/refunded.ts` if it is given back.

The whole guide is on [sluurp.org](https://sluurp.org/docs/payments).
