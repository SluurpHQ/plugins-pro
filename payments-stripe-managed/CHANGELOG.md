# Changelog

## 0.1.4

- Gone back from Stripe's checkout, the buyer comes back to the page asked for with `cancelled=1` added: it can say nothing was paid, rather than wait for a payment.

## 0.1.3

- Standalone: Stripe's webhook signature is checked here, so the Stripe plugin (payments-stripe) is no longer needed beside it.

## 0.1.2

- Refunds: a charge refunded in full (`charge.refunded`) or a chargeback lost (`charge.dispute.closed`, lost) marks its payment refunded, so what it bought is taken back (the Store revokes its licence). Add both events to the webhook destination.

## 0.1.1

- Prices include the tax by default (`tax_behavior` inclusive), as EU price rules expect; `STRIPE_TAX_BEHAVIOR=exclusive` adds it on top.

## 0.1.0

- First release: Stripe Managed Payments, Stripe as the merchant of record ("Sold through Link"). A Checkout session per payment with `managed_payments[enabled]`, the product's tax code (downloadable software by default, `STRIPE_TAX_CODE` for another) and API version 2025-03-31.basil; Stripe's signed webhook calls (`payments-stripe`'s check).
