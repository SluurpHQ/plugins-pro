# Changelog

## 0.2.3

- Its types are complete: read with the repository's settings and the plugin's own declarations, not as `any`.

## 0.2.2

- Its types come with it, its server modules' too (`plugin:<name>/server/…`), and the declarations it was written with.

## 0.2.1

- Its docs (`docs/`): how to set it up and how to use it in an app, read in the admin's Help and by agents through the MCP.

## 0.2.0

- Invoicing: online payments go through the Payments plugin, which comes with it (`ctx.plugins.call("payments", …)`). Its issuers are offered to Payments by `payees.ts`. A provider's call at `/api/billing/webhook/<provider>/<issuer>` is handed to Payments. Sold on its own, $49 once per server.

## 0.1.2

- Its browser part extends `@sluurp/client`, the package apps install.

## 0.1.1

- Changelogs in plain sentences
- Icons drawn by each plugin in its plugin.json (svg:), the Marketplace drawing them or a puzzle piece; Hawkeye's admin as…

## 0.1.0

- First release. Billing with issuers, a catalogue, subscriptions and charges, and invoice runs with payment references and QR codes. Payments are matched from bank statements or paid online. It also handles wallets, reminders and tax certificates.
