# Changelog

## 0.2.11

- More seats reach keys an older Store kept without their licence id: the key itself is sent (`licenses/seats` finds it).

## 0.2.10

- More seats: a product saved with `seats` (an add-on, its `parent` the product it adds to) adds that many computers to
  the buyer's key of that product, through the Licences plugin (`licenses/seats`): the same key, bought again and
  again. Only an owner holding a key of it may buy one (owning it through another licence: told to buy the product
  instead). Refunded, the seats come off the key again.

## 0.2.9

- Taking a product back asks about a short owner name (`install:5c09d582…`), not its whole id.

## 0.2.8

- Its types are complete: read with the repository's settings and the plugin's own declarations, not as `any`.

## 0.2.7

- Its types come with it, its server modules' too (`plugin:<name>/server/…`), and the declarations it was written with.

## 0.2.6

- The Owners tab is always there. An owner of a product that sells a licence links to their licences on the Licences screen, when the Licences plugin is installed.

## 0.2.5

- A platform seller's sheet says which payee its sales are paid to (the store's, in Settings) and offers no Stripe payouts to set up: the platform takes its own money.

## 0.2.4

- The admin lists products, sellers, sales, owners and codes as tables, with what matters least left out on a phone.
- A product's picture is drawn as the Marketplace draws it: a plugin's own icon is no longer loaded as an image address.

## 0.2.3

- A version released again with another key is refused again (409): two helpers shared one name, so every release key read as the same.
- A free product is owned once taken (it is in the taker's library), and only its owners review it. Its release keys still go to anyone.

## 0.2.2

- The admin leaves out the Owners tab when every product issues a licence (the Licences screen lists each one); "Give a product" is then on the Products tab. The admin's product list says which licence each product issues.

## 0.2.1

- The admin's Owners shows each owner's email: a signed-in owner's from their account, else the one their licence was issued to.

## 0.2.0

- Payments and Stripe Connect through the Payments plugin (`ctx.plugins.call("payments", …)`), which comes with it.

## 0.1.0

- First release: products with editions and add-ons, sellers paid through Stripe Connect with a platform fee, purchases through Stripe Checkout, entitlements (bought, given, free, included with a signed key), reviews, release keys and files delivered to owners only, and the Store screen in the admin. A product can sell a licence of the Licences plugin: each sale issues one, and the buyer finds its key in their library.
