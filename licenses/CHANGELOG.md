# Changelog

## 0.1.5

- Seats added by the key itself (`key`), for keys kept without their licence id.

## 0.1.4

- Seats added to a key, or taken back: `POST /api/licenses/seats` (a manager's) and the queue `licenses/seats` (the
  Store's "more computers" add-on). The same key is active on that many more computers from its next activation;
  never fewer than one.

## 0.1.3

- Its types are complete: read with the repository's settings and the plugin's own declarations, not as `any`.

## 0.1.2

- Its types come with it, its server modules' too (`plugin:<name>/server/…`), and the declarations it was written with.

## 0.1.1

- The Licences screen opens with a search from its address (`#/licenses/<email>`): the Store's Owners link there.
- A search that finds nothing says so, rather than that there are no licences yet.

## 0.1.0

- First release: products with their own key prefix, licences signed with your key, activation bound to one server, revocation, and a ledger of what was issued.
