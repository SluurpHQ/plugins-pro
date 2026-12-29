// The Commerce API, at /api/commerce.
import { holdLicence, issuedLicences, codes, codeState, CODE_HOLD_MS, newCode, normalCode, usableCode,
  bad, editionsOf, free, sale, entitlements, feeOf, files, grant, keepKey, keyId, manager, missing, mustManage, one, ownerOf, owns, product, products,
  prove, purchases, q, readKey, releases, reviews, rows, sellers, settings, settlePurchase, shown, SETTING, tr, withEmails, keyFor,
} from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PRODUCT_FIELDS = ["title", "pitch", "description", "kind", "category", "price_cents", "currency", "seller", "parent", "editions", "included_with", "delivery", "icon", "cover", "media", "featured", "active", "data"];

/** The owner a call is for: its signed key (`token` in the body or the query), else whoever is signed in. */
const ownerFor = (ctx: any) => ownerOf(ctx, str(ctx.body?.token ?? ctx.query?.token) || undefined);
/** The owner when there is one; none for somebody browsing signed out. */
async function maybeOwner(ctx: any): Promise<string | undefined> {
  try {
    return (await ownerFor(ctx)).owner;
  } catch {
    return undefined;
  }
}

/** A product's page: everything about it, and whether the caller owns it. */
async function view(ctx: any) {
  const p = product(ctx, str(ctx.params.id));
  if (!p.active && !manager(ctx)) throw missing(ctx);
  const out = shown(ctx, p, await maybeOwner(ctx), true);
  if (manager(ctx)) out.raw = p;
  return out;
}

export default router()
  .get("/", (ctx: any) => {
    const s = settings(ctx);
    const manage = manager(ctx);
    return { manage, currency: s.currency, fee_percent: s.fee_percent, discount_percent: s.discount_percent, settings: manage ? s : null };
  })
  .put("/", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const fee = Number(b.fee_percent ?? 0);
    if (!(fee >= 0 && fee <= 50)) throw bad(ctx, "commerce.fee-range");
    if (str(b.manage).trim() && ctx.ruleError(b.manage)) throw bad(ctx, "commerce.manage-rule", { error: ctx.ruleError(b.manage) });
    const discount = Number(b.discount_percent ?? 0);
    if (!(discount >= 0 && discount <= 90)) throw bad(ctx, "commerce.discount-range");
    ctx.setSetting(SETTING, JSON.stringify({ ...b, fee_percent: fee, discount_percent: discount }));
    return settings(ctx);
  })

  // ---------------------------------------------------------------- the catalogue
  .get("/products", async (ctx: any) => {
    const owner = await maybeOwner(ctx);
    const all = manager(ctx) && ctx.query.all ? "" : "active = true";
    const parts = [all, ctx.query.kind ? `kind = ${q(ctx.query.kind)}` : "", ctx.query.category ? `category = ${q(ctx.query.category)}` : "", ctx.query.parent ? `parent = ${q(ctx.query.parent)}` : `parent = ""`];
    const text = str(ctx.query.q).trim();
    if (text) parts.push(`(title ~ ${q(text)} || pitch ~ ${q(text)} || slug ~ ${q(text)})`);
    const filter = parts.filter(Boolean).map((p) => `(${p})`).join(" && ");
    // (the admin's list also says which licence each product issues, if any)
    return { items: rows(products(ctx), filter, "-featured,title", 500).map((p) => ({ ...shown(ctx, p, owner), ...(all === "" ? { licence: p.data?.licence?.product ?? "" } : {}) })) };
  })
  .get("/products/:id", (ctx: any) => view(ctx))
  /** The same, for an owner proven by a key, which travels in the body rather than in an address. */
  .post("/products/:id/view", (ctx: any) => view(ctx))
  .put("/products/:id", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const was = ctx.params.id === "new" ? null : product(ctx, str(ctx.params.id));
    const data: any = {};
    for (const k of PRODUCT_FIELDS) if (k in b) data[k] = b[k];
    // The licence it sells: a product of the Licences plugin, kept in its data.
    if ("licence" in b) data.data = { ...(was?.data ?? {}), ...(data.data ?? {}), licence: str(b.licence).trim() ? { product: str(b.licence).trim() } : null };
    // More seats (an add-on of the product it adds to): each purchase adds this many to the buyer's key of that product.
    if ("seats" in b) data.data = { ...(was?.data ?? {}), ...(data.data ?? {}), seats: Math.max(0, Math.floor(Number(b.seats) || 0)) };
    if (!was || "slug" in b) {
      const slug = str(b.slug).trim();
      if (!SLUG.test(slug)) throw bad(ctx, "commerce.slug");
      const taken = one(products(ctx), `slug = ${q(slug)}`);
      if (taken && taken.id !== was?.id) throw bad(ctx, "commerce.slug-taken", { slug });
      data.slug = slug;
    }
    if ("price_cents" in data && !(Number(data.price_cents) >= 0)) throw bad(ctx, "commerce.price");
    if (!was && !str(data.title).trim()) throw bad(ctx, "commerce.title");
    return was ? products(ctx).update(was.id, data) : products(ctx).create({ active: true, ...data });
  })
  .delete("/products/:id", (ctx: any) => {
    mustManage(ctx);
    const p = product(ctx, str(ctx.params.id));
    // Owners keep what they bought: the product is taken off sale, not deleted, once anybody owns it.
    if (one(entitlements(ctx), `product = ${q(p.id)}`)) return products(ctx).update(p.id, { active: false });
    products(ctx).delete(p.id);
    return { deleted: true };
  })

  // ---------------------------------------------------------------- sellers
  .get("/sellers", (ctx: any) => {
    mustManage(ctx);
    return { items: rows(sellers(ctx), "", "name") };
  })
  .put("/sellers/:id", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const data: any = {};
    for (const k of ["name", "email", "handle", "user", "platform", "verified"]) if (k in b) data[k] = b[k];
    if (ctx.params.id === "new") {
      if (!str(data.name).trim()) throw bad(ctx, "commerce.seller-name");
      return sellers(ctx).create({ ready: false, ...data });
    }
    return sellers(ctx).update(str(ctx.params.id), data);
  })
  /** Stripe's onboarding for a seller: a connected account made the first time, and the link to finish it. */
  .post("/sellers/:id/onboard", (ctx: any) => {
    mustManage(ctx);
    const s = one(sellers(ctx), `id = ${q(ctx.params.id)}`);
    if (!s) throw missing(ctx);
    const { payee } = settings(ctx);
    if (!payee) throw bad(ctx, "commerce.no-payee");
    const made = ctx.plugins.call("payments", "connect", { payee, account: s.account ?? "", email: s.email ?? "", back: str(ctx.body?.back) });
    sellers(ctx).update(s.id, { account: made.account });
    return { url: made.url, account: made.account };
  })
  .post("/sellers/:id/check", (ctx: any) => {
    mustManage(ctx);
    const s = one(sellers(ctx), `id = ${q(ctx.params.id)}`);
    if (!s?.account) throw missing(ctx);
    const ready = !!ctx.plugins.call("payments", "connect", { payee: settings(ctx).payee, account: s.account, check: true });
    return sellers(ctx).update(s.id, { ready });
  })

  // ---------------------------------------------------------------- buying
  /** Buy a product (an edition of it): free ones are given at once; others go to Stripe Checkout. */
  .post("/checkout", async (ctx: any) => {
    const b = ctx.body ?? {};
    const who = await ownerFor(ctx);
    const p = product(ctx, str(b.product));
    if (!p.active) throw missing(ctx);
    const edition = editionsOf(p).find((e) => e.id === str(b.edition ?? ""));
    if (!edition) throw bad(ctx, "commerce.edition");
    const seats = Number(p.data?.seats) > 0;   // more seats: bought again and again (each adds to the same key)
    if (!seats && owns(ctx, p, who, edition.id)) return { owned: true };
    if (p.parent) {
      const parent = one(products(ctx), `id = ${q(p.parent)}`);
      if (parent && !owns(ctx, parent, who)) throw bad(ctx, "commerce.addon-needs", { product: parent.title });
      // (owning it without a key of it - included with another licence - leaves nothing to add seats to: buy it instead)
      if (parent && seats && !keyFor(ctx, parent, who.owner)) throw bad(ctx, "commerce.seats-no-key", { product: parent.title });
    }
    let cents = sale(ctx, edition.price_cents);
    // A discount code (one use, up to 100 % off): tried a limited number of times an hour from one address
    const code = normalCode(b.code);
    const c = code ? (() => {
      if (!ctx.limit(`store-code:${str(ctx.request?.ip)}`, 30, 3600)) throw new HttpError(429, tr(ctx.lang, "commerce.code-tries"));
      return usableCode(ctx, code, p, who.owner);
    })() : null;
    if (c) {
      cents = Math.round((cents * (100 - Number(c.percent))) / 100);
      if (cents < 50) cents = 0;   // (under what a card payment can be: it's free)
    }
    if (cents <= 0 && !c) {
      grant(ctx, p, who.owner, "free", edition.id);
      return { owned: true };
    }
    const s = settings(ctx);
    if (!s.payee) throw bad(ctx, "commerce.no-payee");
    const seller = p.seller ? one(sellers(ctx), `id = ${q(p.seller)}`) : null;
    if (seller && !seller.platform && !(seller.account && seller.ready)) throw bad(ctx, "commerce.seller-not-ready");
    const fee = feeOf(ctx, cents, seller);
    const purchase = purchases(ctx).create({
      product: p.id, edition: edition.id, owner: who.owner, buyer: ctx.auth.id ?? "", seller: seller?.id ?? "",
      amount_cents: cents, fee_cents: fee, currency: p.currency || s.currency, status: "pending", code: c?.code ?? "",
    });
    holdLicence(ctx, p, purchase, str(ctx.body?.licensee || ctx.auth.name || "").slice(0, 120), str(ctx.auth.email ?? ""));
    if (c) codes(ctx).update(c.id, { purchase: purchase.id, held_at: new Date().toISOString() });
    // All of it off: nothing to pay, so settled here (its licence issued, its code used) without the payment provider
    if (cents <= 0) {
      settlePurchase(ctx, purchase);
      return { free: true, purchase: purchase.id };
    }
    const what = (edition.id ? `${p.title} (${edition.name})` : p.title) + (c ? ` (code ${c.code}, ${c.percent}% off)` : "");
    let started: any;
    try {
      started = ctx.plugins.call("payments", "start", {
        payee: s.payee, cents, what, back: str(b.back), ref: purchase.id, payer: who.owner,
        ...(seller && !seller.platform ? { destination: seller.account, fee_cents: fee } : {}),
      });
    } catch (e) {
      // The provider refused to open it: nothing to pay, and its code free again
      purchases(ctx).update(purchase.id, { status: "failed" });
      if (c) codes(ctx).update(c.id, { purchase: "", held_at: "" });
      throw e;
    }
    purchases(ctx).update(purchase.id, { payment: started.id });
    return { url: started.url, purchase: purchase.id };
  })
  /** Back from the payment page: asked of the provider, settled if paid. */
  .post("/checkout/:id/confirm", (ctx: any) => {
    const purchase = one(purchases(ctx), `id = ${q(ctx.params.id)} || payment = ${q(ctx.params.id)}`);
    if (!purchase) throw missing(ctx);
    if (purchase.status === "paid") return { status: "paid" };
    const status = purchase.payment ? ctx.plugins.call("payments", "confirm", { id: purchase.payment }) : "pending";
    if (status === "paid") settlePurchase(ctx, purchase);
    else if (status === "failed") {
      purchases(ctx).update(purchase.id, { status: "failed" });
      const c = purchase.code ? one(codes(ctx), `code = ${q(purchase.code)} && purchase = ${q(purchase.id)}`) : null;
      if (c && !c.used_at) codes(ctx).update(c.id, { purchase: "", held_at: "" });   // (its code free again)
    }
    return { status };
  })

  // ---------------------------------------------------------------- ownership
  /** Whether the caller (or the key they carry) owns a product: `{ owned, how }`. */
  .post("/owns", async (ctx: any) => {
    const who = await ownerFor(ctx);
    const got = owns(ctx, product(ctx, str(ctx.body?.product)), who, str(ctx.body?.edition ?? ""));
    return { owned: !!got, how: got?.how ?? null };
  })
  /** What the caller owns: bought, given, and included with what they hold. */
  .post("/library", async (ctx: any) => {
    const who = await ownerFor(ctx);
    const mine = rows(entitlements(ctx), `owner = ${q(who.owner)} && revoked = false`, "-created_at", 2000);
    const byProduct = new Map(mine.map((e) => [e.product, e]));
    const included = rows(products(ctx), `included_with = ${q(who.token)} && active = true`, "title", 500);
    const items: any[] = [];
    for (const p of included) items.push({ ...shown(ctx, p, who.owner), how: "included", since: null });
    // (each ownership's key from the purchase it now comes from: bought again after a refund, the new key, not the old one)
    const keys = new Map(rows(issuedLicences(ctx), `owner = ${q(who.owner)} && key != ""`, "-created_at", 2000).map((l) => [l.purchase, l.key]));
    for (const e of mine) {
      const p = one(products(ctx), `id = ${q(e.product)}`);
      if (p && !included.some((i) => i.id === p.id)) items.push({ ...shown(ctx, p, who.owner), how: e.source || "purchase", edition: e.edition, since: e.created_at, key: keys.get(e.purchase) ?? "" });
    }
    void byProduct;
    return { owner: who.owner, items };
  })
  .get("/entitlements", (ctx: any) => {
    mustManage(ctx);
    const parts = [ctx.query.owner ? `owner = ${q(ctx.query.owner)}` : "", ctx.query.product ? `product = ${q(product(ctx, str(ctx.query.product)).id)}` : ""];
    const filter = parts.filter(Boolean).join(" && ");
    const names = new Map(rows(products(ctx), "", "title").map((p) => [p.id, p.title]));
    return { items: withEmails(ctx, rows(entitlements(ctx), filter, "-created_at", 2000)).map((e) => ({ ...e, title: names.get(e.product) ?? e.product })) };
  })
  .post("/entitlements", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const owner = str(b.owner).trim();
    if (!/^[a-z][a-z0-9-]*:.+/.test(owner)) throw bad(ctx, "commerce.owner");
    return grant(ctx, product(ctx, str(b.product)), owner, "grant", str(b.edition ?? ""), "", str(b.note ?? ""));
  })
  .delete("/entitlements/:id", (ctx: any) => {
    mustManage(ctx);
    return entitlements(ctx).update(str(ctx.params.id), { revoked: true });
  })
  // ---------------------------------------------------------------- discount codes
  /** Every code, newest first: its product, how much off, who it's for, and whether (when, by whom) it was used. */
  .get("/codes", (ctx: any) => {
    mustManage(ctx);
    const names = new Map(rows(products(ctx), "", "title").map((p) => [p.id, p.title]));
    return { items: rows(codes(ctx), "", "-created_at", 2000).map((c) => ({ ...c, title: c.product ? names.get(c.product) ?? c.product : "", state: codeState(ctx, c) })) };
  })
  /** New codes: `count` of them (1 to 100), each `percent` off (1 to 100), for one product (its address) or any. */
  .post("/codes", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const percent = Math.round(Number(b.percent)), count = Math.round(Number(b.count ?? 1));
    if (!(percent >= 1 && percent <= 100 && count >= 1 && count <= 100)) throw bad(ctx, "commerce.code-make");
    const p = str(b.product) ? product(ctx, str(b.product)) : null;
    const name = str(b.name).trim().slice(0, 120);
    const made: any[] = [];
    while (made.length < count) {
      const code = newCode(p);
      if (one(codes(ctx), `code = ${q(code)}`)) continue;
      made.push(codes(ctx).create({ code, product: p?.id ?? "", percent, name, purchase: "", held_at: "", used_at: "", used_by: "", voided: false }));
    }
    return { items: made.map((c) => ({ ...c, title: p?.title ?? "", state: "unused" })) };
  })
  /** A code no longer usable (one not used yet). */
  .post("/codes/:id/void", (ctx: any) => {
    mustManage(ctx);
    const c = one(codes(ctx), `id = ${q(ctx.params.id)}`);
    if (!c) throw missing(ctx);
    return c.used_at ? c : codes(ctx).update(c.id, { voided: true });
  })

  .get("/sales", (ctx: any) => {
    mustManage(ctx);
    const names = new Map(rows(products(ctx), "", "title").map((p) => [p.id, p.title]));
    const items = rows(purchases(ctx), ctx.query.status ? `status = ${q(ctx.query.status)}` : "", "-created_at", 2000).map((p) => ({ ...p, title: names.get(p.product) ?? p.product }));
    const paid = items.filter((p) => p.status === "paid");
    return { items, total_cents: paid.reduce((n, p) => n + Number(p.amount_cents), 0), fees_cents: paid.reduce((n, p) => n + Number(p.fee_cents ?? 0), 0) };
  })

  // ---------------------------------------------------------------- reviews
  .put("/reviews/:product", async (ctx: any) => {
    const who = await ownerFor(ctx);
    const p = product(ctx, str(ctx.params.product));
    if (!owns(ctx, p, who)) throw new HttpError(403, tr(ctx.lang, "commerce.review-owners"));
    const rating = Math.round(Number(ctx.body?.rating));
    if (!(rating >= 1 && rating <= 5)) throw bad(ctx, "commerce.rating");
    const text = str(ctx.body?.text).slice(0, 4000);
    const name = str(ctx.body?.name || who.details.licensee || ctx.auth.email?.split("@")[0] || "").slice(0, 80);
    const was = one(reviews(ctx), `product = ${q(p.id)} && owner = ${q(who.owner)}`);
    return was ? reviews(ctx).update(was.id, { rating, text, name }) : reviews(ctx).create({ product: p.id, owner: who.owner, rating, text, name });
  })

  // ---------------------------------------------------------------- delivery: release keys and files
  /** A seller registers a release's key (a sealed plugin, an encrypted file), proven by its signed key or as a manager. */
  .post("/releases", async (ctx: any) => {
    const b = ctx.body ?? {};
    let seller: any = null;
    if (b.token) {
      const who = await prove(ctx, str(b.token));
      if (!who?.seller) throw new HttpError(403, tr(ctx.lang, "commerce.bad-token"));
      seller = one(sellers(ctx), `handle = ${q(who.seller)}`) ??
        sellers(ctx).create({ name: str(who.details.name || who.seller), email: str(who.details.email), handle: who.seller, ready: false });
    } else mustManage(ctx);
    const slug = str(b.product).trim();
    if (!SLUG.test(slug)) throw bad(ctx, "commerce.slug");
    let p = one(products(ctx), `slug = ${q(slug)}`);
    // A name belongs to the seller who first released it.
    if (p && seller && p.seller !== seller.id) throw new HttpError(403, tr(ctx.lang, "commerce.not-yours", { slug }));
    const listing = b.listing ?? {};
    const fields: any = {};
    for (const k of ["title", "pitch", "description", "kind", "category", "icon", "cover", "price_cents", "currency", "editions"]) if (k in listing) fields[k] = listing[k];
    if (Array.isArray(listing.includes)) fields.data = { ...(p?.data ?? {}), includes: listing.includes.map(String) };
    // Included with a licence only for the platform's own products.
    if ("included_with" in listing && (!seller || seller.platform)) fields.included_with = str(listing.included_with);
    p = p ? products(ctx).update(p.id, fields) : products(ctx).create({ slug, title: slug, active: true, delivery: "key", seller: seller?.id ?? "", ...fields });
    const key = str(b.key);
    if (!/^[A-Za-z0-9+/]{43}=$/.test(key)) throw bad(ctx, "commerce.key");
    const id = await keyId(key);
    if (b.key_id && b.key_id !== id) throw bad(ctx, "commerce.key");
    const version = str(b.version).trim();
    if (!version) throw bad(ctx, "commerce.version");
    const was = one(releases(ctx), `product = ${q(p.id)} && version = ${q(version)}`);
    if (was && was.key_id !== id) throw new HttpError(409, tr(ctx.lang, "commerce.released", { version }));
    if (!was) releases(ctx).create({ product: p.id, version, key_id: id, key: await keepKey(ctx, key), notes: str(b.notes), size: Number(b.size ?? 0) });
    return { product: p.slug, version, key_id: id };
  })
  /** A release's key, for an owner: their signed key (a licence) or their account. */
  .post("/key", async (ctx: any) => {
    const b = ctx.body ?? {};
    let who;
    try {
      who = await ownerFor(ctx);
    } catch {
      return { error: tr(ctx.lang, "commerce.key-who") };
    }
    const p = one(products(ctx), `slug = ${q(str(b.product))}`);
    const release = p && one(releases(ctx), `product = ${q(p.id)} && version = ${q(str(b.version))}`);
    if (!release) return { error: tr(ctx.lang, "commerce.no-release", { product: str(b.product), version: str(b.version) }) };
    if (!free(p) && !owns(ctx, p, who)) return { error: tr(ctx.lang, "commerce.not-owned", { product: p.title }) };
    return { key: await readKey(ctx, release.key), key_id: release.key_id };
  })
  /** A product's file uploaded (the request's body), by a manager. */
  .put("/files/:product/:name", (ctx: any) => {
    mustManage(ctx);
    const p = product(ctx, str(ctx.params.product));
    const name = str(ctx.params.name);
    if (!/^[\w.-]{1,120}$/.test(name)) throw bad(ctx, "commerce.file-name");
    const version = str(ctx.query.version);
    const kept = ctx.blobs.keep(`${p.id}/${version}/${name}`);
    const was = one(files(ctx), `product = ${q(p.id)} && version = ${q(version)} && name = ${q(name)}`);
    const data = { product: p.id, version, name, size: kept.size, sealed: ctx.query.sealed === "1" };
    return was ? files(ctx).update(was.id, data) : files(ctx).create(data);
  })
  .post("/files/:product", async (ctx: any) => {
    const who = await ownerFor(ctx);
    const p = product(ctx, str(ctx.params.product));
    if (!manager(ctx) && !owns(ctx, p, who)) throw new HttpError(403, tr(ctx.lang, "commerce.not-owned", { product: p.title }));
    return { items: rows(files(ctx), `product = ${q(p.id)}`, "-created_at").map((f) => ({ id: f.id, name: f.name, version: f.version, size: f.size, sealed: f.sealed })) };
  })
  /** A file, to its owners only. */
  .post("/files/:product/:id/download", async (ctx: any) => {
    const who = await ownerFor(ctx);
    const p = product(ctx, str(ctx.params.product));
    if (!manager(ctx) && !owns(ctx, p, who)) throw new HttpError(403, tr(ctx.lang, "commerce.not-owned", { product: p.title }));
    const f = one(files(ctx), `id = ${q(ctx.params.id)} && product = ${q(p.id)}`);
    if (!f) throw missing(ctx);
    return ctx.blobs.answer(`${p.id}/${f.version}/${f.name}`);
  });
