---
title: Invoicing in Belgium
description: Invoices paid by a Belgian structured communication, +++126/0001/42843+++, which Belgian banks print on a transfer and read back.
section: Plugins
order: 47
---

# Invoicing in Belgium

Invoices paid by a Belgian structured communication, `+++126/0001/42843+++`, which Belgian banks print on a transfer and read back.

The `billing-be` plugin gives Invoicing the payment reference Belgian banks know. A payer types it, or scans it from the invoice's QR code, and the bank statement brings it back, so each transfer is matched to its invoice. To add it:

```sh title="Terminal"
sluurp plugin add billing billing-be
```

## Use it

Installed, it is what invoices are paid by, unless Invoicing's settings choose another reference: `rf`, the international creditor reference, or `none`.

```ts title="setup.ts"
await sluurp.billing.setSettings({ reference: "be" }); // the same as leaving it unset, with this plugin installed
```

Each reference is ten digits and two check digits: the issuer's lead digit, the year's last two digits and the invoice's number in seven. Give each issuer its own lead digit, from 1 to 9, so two issuers' first invoices of a year never share a reference.

Matching a bank statement is then Invoicing's `match(lines)`, each line with the communication the bank read.
