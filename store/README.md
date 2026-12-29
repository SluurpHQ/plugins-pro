# Store

Sell digital goods from a Sluurp app: e-books, courses, templates, downloads, access to content, or plugins.

## What it gives an app

- **Products**, each with a price, a kind and a category, artwork (`icon`, `cover`), optional **editions** (Standard
  and Pro, each its own price) and **add-ons** (products whose `parent` is another).
- **Sellers**, each paid through Stripe Connect. The Store screen makes a seller's connected account and opens
  Stripe's onboarding. A sale by a seller goes to their account, less the platform fee.
- **Purchases** through Stripe Checkout, with the app's Stripe payee (Payments in the admin). A purchase is settled
  by Stripe's webhook or by the buyer's way back, and only once Stripe says it is paid.
- **Entitlements**: who owns what. Bought, given by a manager, taken free, or included with a signed key the app
  trusts. A manager can take one back.
- **Reviews**: 1 to 5 stars and a few words, one per owner and product, which they can change.
- **Delivery** to owners only: content the app unlocks, files to download, and release keys (an encrypted file's,
  or a sealed plugin's).

## Owners

Somebody signed in owns as `user:<id>`. An app can also trust signed keys as proof of who owns, such as a licence:
the store's settings list each kind of key, the public keys it is signed with, and which of its details name the
owner. A product can be included with a kind of key, so that everybody holding a valid one owns it.

```json
{ "name": "licence", "prefix": "SLUURP-PLUS-", "keys": ["<base64 Ed25519 public key>"], "id": ["of", "id"],
  "where": { "kind": "!noncommercial" } }
```

## Unlocking content

From a server function, ask whether the caller owns a product:

```ts
const { owned } = await fetch("/api/commerce/owns", { method: "POST", body: JSON.stringify({ product: "course-1" }) }).then((r) => r.json());
```

## The API

All under `/api/commerce`: `products`, `products/:id`, `checkout`, `checkout/:id/confirm`, `owns`, `library`,
`reviews/:product`, `files/:product`, `releases`, `key`, and for managers `sellers`, `sales`, `entitlements` and
the settings at `/`.

## Settings

- The platform fee, in percent (0 to 50; 0 unless set), kept of each sale by another seller.
- The payee whose Stripe account takes payments.
- `COMMERCE_SECRET` (the app's environment) encrypts release keys at rest.
