---
title: Mollie
description: Mollie for Payments: each payment on Mollie's checkout, with cards, Bancontact, iDEAL and the other methods Mollie offers.
section: Plugins
order: 42
---

# Mollie

Mollie for Payments: each payment on Mollie's checkout, with cards, Bancontact, iDEAL and the other methods Mollie offers.

The `payments-mollie` plugin lets the Payments plugin take payments with Mollie, popular in Belgium and the Netherlands. To add it:

```sh title="Terminal"
sluurp plugin add payments payments-mollie
```

## Set up a payee

1. In Mollie, open **Developers**, then **API keys**, and copy a key. A test key (`test_…`) takes test payments.
2. In the admin, open **Payments**, add a payee with provider **Mollie**, and paste the key.

There is no webhook to set up in Mollie: each payment tells Mollie where to call. And there is no secret, because Mollie's webhook only names a payment, and Payments then asks Mollie how it went. A call from anybody else learns nothing and changes nothing.

Taking payments in your app is the same for every provider: see Payments.
