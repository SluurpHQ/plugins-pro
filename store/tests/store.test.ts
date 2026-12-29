// Store, run by `sluurp test --public store` from the plugins repository: an app with only this plugin. Each
// test makes its own products; the run shares one database.
import { expect, test, type Api } from "sluurp/test";

let made = 0;
const fresh = (base: string) => `${base}-${Date.now().toString(36)}${made++}`;
const json = async (r: Promise<any>) => (await r).json();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const b64url = (b: ArrayBuffer | Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A signing key the store trusts for licences and publisher licences, as sluurp.org's is. */
async function trusted(admin: Api) {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = b64(await crypto.subtle.exportKey("raw", pair.publicKey));
  const sign = async (prefix: string, details: object) => {
    const body = new TextEncoder().encode(JSON.stringify(details));
    return `${prefix}${b64url(body)}.${b64url(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, body))}`;
  };
  const tokens = [
    { name: "licence", prefix: "SLUURP-PLUS-", keys: [pub], id: ["of", "id"], where: { kind: "!noncommercial" } },
    { name: "publisher", prefix: "SLUURP-PUBLISHER-", keys: [pub], where: { kind: "publisher" }, seller: "publisher" },
    { name: "install", prefix: "SLUURP-INSTALL-", plain: true },
  ];
  expect((await admin.put("/api/commerce", { data: { fee_percent: 10, tokens } })).status).toBe(200);
  return sign;
}

const KEY = () => b64(crypto.getRandomValues(new Uint8Array(32)));

test("a free product is owned once taken, and only an owner reviews it", async ({ admin }) => {
  const slug = fresh("ebook");
  expect((await admin.put("/api/commerce/products/new", { data: { slug, title: "Free e-book", price_cents: 0 } })).status).toBe(200);
  const page = await json(admin.get(`/api/commerce/products/${slug}`));
  expect(page.title).toBe("Free e-book");
  expect(page.rating.count).toBe(0);
  const sign = await trusted(admin);
  const licence = await sign("SLUURP-PLUS-", { id: fresh("lic"), kind: "business" });
  expect((await admin.put(`/api/commerce/reviews/${slug}`, { data: { token: licence, rating: 5 } })).status).toBe(403);
  expect(await json(admin.post("/api/commerce/checkout", { data: { token: licence, product: slug } }))).toEqual({ owned: true });
  expect((await json(admin.post("/api/commerce/owns", { data: { token: licence, product: slug } }))).owned).toBe(true);
  expect((await admin.put(`/api/commerce/reviews/${slug}`, { data: { token: licence, rating: 4, text: "Clear." } })).status).toBe(200);
  // One review per owner: written again, it is changed.
  await admin.put(`/api/commerce/reviews/${slug}`, { data: { token: licence, rating: 5, text: "Very clear." } });
  const after = await json(admin.post(`/api/commerce/products/${slug}/view`, { data: { token: licence } }));
  expect(after.reviews.length).toBe(1);
  expect(after.reviews[0].rating).toBe(5);
  expect(after.reviews[0].mine).toBe(true);
});

test("more seats (an add-on): bought again and again, only by an owner holding a key of what it adds to", async ({ admin }) => {
  const slug = fresh("app");
  expect((await admin.put("/api/commerce/products/new", { data: { slug, title: "App", price_cents: 0 } })).status).toBe(200);
  const app = await json(admin.get(`/api/commerce/products/${slug}`));
  const more = fresh("app-seats");
  const made = await admin.put("/api/commerce/products/new", { data: { slug: more, title: "3 more computers", price_cents: 4900, parent: app.id, seats: 3 } });
  expect(made.status).toBe(200);
  expect((await made.json()).data?.seats).toBe(3);
  const sign = await trusted(admin);
  const stranger = await sign("SLUURP-PLUS-", { id: fresh("lic"), kind: "business" });
  const buy = (token: string) => admin.post("/api/commerce/checkout", { data: { token, product: more } });
  expect(JSON.stringify(await (await buy(stranger)).json())).toContain("App");   // (not an owner: "needs App first")
  // an owner of App with no key of it (taken free here: nothing issued) - told so, never "owned"
  const owner = await sign("SLUURP-PLUS-", { id: fresh("lic"), kind: "business" });
  expect(await json(admin.post("/api/commerce/checkout", { data: { token: owner, product: slug } }))).toEqual({ owned: true });
  const noKey = await buy(owner);
  expect(noKey.status).toBe(400);
  const said = JSON.stringify(await noKey.json());
  expect(said).not.toContain("owned"); expect(said.toLowerCase()).toContain("key");
});

test("keys go to owners only: included with a licence, or bought, never to a forged or noncommercial licence", async ({ admin }) => {
  const sign = await trusted(admin);
  // SluurpHQ's: included with a licence, and sold alone.
  await admin.put("/api/commerce/sellers/new", { data: { name: "Sluurp", handle: "sluurp", platform: true } });
  const platform = await sign("SLUURP-PUBLISHER-", { id: fresh("pub"), kind: "publisher", publisher: "sluurp" });
  const included = fresh("hawk");
  const key = KEY();
  const released = await admin.post("/api/commerce/releases", { data: { token: platform, product: included, version: "1.0.0", key, listing: { included_with: "licence", price_cents: 4900, includes: [] } } });
  expect(released.status).toBe(200);

  const licence = await sign("SLUURP-PLUS-", { id: fresh("lic"), kind: "business" });
  const got = await json(admin.post("/api/commerce/key", { data: { token: licence, product: included, version: "1.0.0" } }));
  expect(got.key).toBe(key);

  const free = await sign("SLUURP-PLUS-", { id: fresh("lic"), kind: "noncommercial" });
  expect((await json(admin.post("/api/commerce/key", { data: { token: free, product: included, version: "1.0.0" } }))).key).toBeUndefined();
  const forged = licence.slice(0, -4) + "AAAA";
  expect((await json(admin.post("/api/commerce/key", { data: { token: forged, product: included, version: "1.0.0" } }))).key).toBeUndefined();

  // A server without a licence: only once it is given (or buys) the product, and only that server.
  const server = `SLUURP-INSTALL-${fresh("install-id-0000")}`;
  expect((await json(admin.post("/api/commerce/key", { data: { token: server, product: included, version: "1.0.0" } }))).error).toContain("hasn't been bought");
  const owner = (await json(admin.post("/api/commerce/library", { data: { token: server } }))).owner as string;
  expect(/^install:[0-9a-f]{64}$/.test(owner)).toBe(true);
  expect(owner).not.toContain(server.slice(15));
  expect((await admin.post("/api/commerce/entitlements", { data: { owner, product: included } })).status).toBe(200);
  expect((await json(admin.post("/api/commerce/key", { data: { token: server, product: included, version: "1.0.0" } }))).key).toBe(key);
});

test("a name belongs to the seller who first released it, and only the platform includes with a licence", async ({ admin }) => {
  const sign = await trusted(admin);
  const name = fresh("charts");
  const acme = await sign("SLUURP-PUBLISHER-", { id: fresh("pub"), kind: "publisher", publisher: fresh("acme") });
  const other = await sign("SLUURP-PUBLISHER-", { id: fresh("pub"), kind: "publisher", publisher: fresh("other") });
  expect((await admin.post("/api/commerce/releases", { data: { token: acme, product: name, version: "1.0.0", key: KEY(), listing: { price_cents: 1900, included_with: "licence" } } })).status).toBe(200);
  expect((await admin.post("/api/commerce/releases", { data: { token: other, product: name, version: "1.0.1", key: KEY() } })).status).toBe(403);
  const page = await json(admin.get(`/api/commerce/products/${name}`));
  expect(page.price_cents).toBe(1900);
  expect(page.included_with).toBe("");
  // A version released again with another key is refused: a key never changes under buyers.
  expect((await admin.post("/api/commerce/releases", { data: { token: acme, product: name, version: "1.0.0", key: KEY() } })).status).toBe(409);
});
