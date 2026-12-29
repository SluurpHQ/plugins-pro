# Changelog

## 0.1.5

- Its types are complete: read with the repository's settings and the plugin's own declarations, not as `any`.

## 0.1.4

- Its types come with it, its server modules' too (`plugin:<name>/server/…`), and the declarations it was written with.

## 0.1.3

- The admin says nothing of providers or payees until they are known: no "No payment provider is installed" while the screen loads.

## 0.1.2

- The admin's Recent payments lists the payments made (paid, or paid and refunded): a checkout opened and never finished - pending, or failed once it expired - is left out.

## 0.1.1

- A provider's webhook word may carry `settledAs`: the provider's id the payment goes by from now on, when paying made a new one (Lemon Squeezy's order). Taken while the payment is pending, before the provider is asked; refunds follow it. `payments-lemonsqueezy` is the first to use it.
- Its docs (`docs/`): how to set it up and how to use it in an app, read in the admin's Help and by agents through the MCP.

## 0.1.0

- First release: payments as a plugin of their own, taken out of Sluurp's core. Payees, the ledger (`_payments`), payments settled by asking the provider, webhooks, refunds and Stripe Connect. Each provider is a plugin of its own: `payments-stripe`, `payments-mollie`, `payments-paddle`. Other plugins call it with `ctx.plugins.call("payments", …)`.
