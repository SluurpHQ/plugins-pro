// Commerce: products sold by sellers, bought through Stripe Checkout (core payments, Stripe Connect for sellers),
// owned as entitlements, reviewed by their owners, and delivered to owners only: content an app unlocks, files,
// and release keys. Every amount is whole cents.
//
// Who owns something is an owner string: `user:<id>` for somebody signed in, or `<token>:<id>` for an owner proven
// by a signed key the app trusts (a licence, a ticket): see `tokens` in the settings.
import messages from "./messages.json";

export const SETTING = "store";

export const products = (ctx: any) => ctx.collection("_store_products");
export const sellers = (ctx: any) => ctx.collection("_store_sellers");
export const purchases = (ctx: any) => ctx.collection("_store_purchases");
export const entitlements = (ctx: any) => ctx.collection("_store_entitlements");
export const reviews = (ctx: any) => ctx.collection("_store_reviews");
export const releases = (ctx: any) => ctx.collection("_store_releases");
export const files = (ctx: any) => ctx.collection("_store_files");

export const q = (s: unknown) => `"${String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
export const one = (c: any, filter: string) => c.list({ filter, perPage: 1, skipTotal: true }).items[0];
export function rows(c: any, filter: string, sort: string, most = 5000): any[] {
  const out: any[] = [];
  for (let page = 1; out.length < most; page++) {
    const got = c.list({ filter, sort, page, perPage: 500, skipTotal: true }).items;
    out.push(...got);
    if (got.length < 500) break;
  }
  return out.slice(0, most);
}

/** A message in the reader's language. */
export function tr(lang: string, key: string, vars: Record<string, string> = {}): string {
  const by = (messages as Record<string, Record<string, string>>)[key] ?? {};
  return (by[lang] ?? by.en ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}
export const bad = (ctx: any, key: string, vars: Record<string, string> = {}) => new HttpError(400, tr(ctx.lang, key, vars));
export const missing = (ctx: any) => new HttpError(404, tr(ctx.lang, "commerce.not-found"));

/* ------------------------------------------------------------ settings */

/** A signed key the app trusts as proof of who owns: `<prefix><base64url details>.<base64url Ed25519 signature>`. */
export interface Token {
  /** The owner's kind: `licence` makes owners `licence:<id>`. */
  name: string;
  prefix: string;
  /** Public keys (base64, 32 bytes) it may be signed with. */
  keys: string[];
  /** The details' fields that name the owner, the first present wins (`["of", "id"]`). */
  id?: string[];
  /** Details it must have (`{ "kind": "publisher" }`); `!value` for a value it must not have. */
  where?: Record<string, string>;
  /** The details' field naming the seller this key acts for (a publisher's key), when it is a seller's key. */
  seller?: string;
  /** Ids no longer honoured. */
  revoked?: string[];
  /** Not signed: a secret the owner holds (a server's install id), proving only that it is the same owner again.
   * Kept as its SHA-256, never as it is. */
  plain?: boolean;
}

/** How the store's emails look: its name and logo on top, its colour on buttons, its site in the footer. */
export interface Brand {
  name: string;
  /** An image URL (PNG or JPEG: mail programs don't show SVG), shown 40 px square. */
  logo: string;
  /** `#rrggbb`. */
  accent: string;
  /** The site's address, shown in the footer. */
  site: string;
  /** Where a buyer finds what they bought (the button in the key letter); the site when empty. */
  account: string;
}

export interface Settings {
  /** Who manages products, sellers and sales: a rule; empty, superusers only. */
  manage: string;
  /** The core payments payee whose Stripe account takes payments (and pays sellers through Connect). */
  payee: string;
  /** What the platform keeps of each sale by another seller, in percent (0 to 50). */
  fee_percent: number;
  /** A sale on everything, in percent (0 to 90): an early adopter price. Shown on the registry's `discount` too. */
  discount_percent: number;
  currency: string;
  tokens: Token[];
  brand: Brand;
}

export function settings(ctx: any): Settings {
  let s: any = {};
  try {
    s = JSON.parse(ctx.setting(SETTING) ?? "{}") ?? {};
  } catch {}
  return {
    manage: String(s.manage ?? ""),
    payee: String(s.payee ?? ""),
    fee_percent: Math.min(50, Math.max(0, Number(s.fee_percent ?? 0) || 0)),
    discount_percent: Math.min(90, Math.max(0, Number(s.discount_percent ?? 0) || 0)),
    currency: String(s.currency || "usd").toLowerCase(),
    tokens: Array.isArray(s.tokens) ? s.tokens : [],
    brand: {
      name: String(s.brand?.name ?? ""),
      logo: String(s.brand?.logo ?? ""),
      accent: String(s.brand?.accent ?? ""),
      site: String(s.brand?.site ?? ""),
      account: String(s.brand?.account ?? ""),
    },
  };
}

export function manager(ctx: any): boolean {
  if (ctx.auth.superuser) return true;
  if (!ctx.auth.id) return false;
  const rule = settings(ctx).manage.trim();
  return !!rule && !!ctx.rule(rule);
}

export function mustManage(ctx: any) {
  if (!manager(ctx)) throw new HttpError(403, tr(ctx.lang, "commerce.manage-only"));
}

/* ------------------------------------------------------------ owners */

const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

export interface Proven {
  owner: string;
  token: string;
  details: Record<string, any>;
  seller?: string;
}

/** A signed key checked against the tokens the app trusts: who it proves, or null. */
export async function prove(ctx: any, key: string): Promise<Proven | null> {
  const text = String(key ?? "").trim();
  for (const t of settings(ctx).tokens) {
    if (!t.prefix || !text.startsWith(t.prefix)) continue;
    if (t.plain) {
      const secret = text.slice(t.prefix.length);
      if (secret.length < 16) return null;
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
      return { owner: `${t.name}:${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}`, token: t.name, details: {} };
    }
    const [body, signature] = text.slice(t.prefix.length).split(".");
    if (!body || !signature) return null;
    let details: any, sig: Uint8Array;
    try {
      details = fromB64url(body);
      sig = fromB64url(signature);
    } catch {
      return null;
    }
    let signed = false;
    for (const k of t.keys ?? []) {
      try {
        const pub = await crypto.subtle.importKey("raw", fromB64(k), { name: "Ed25519" }, false, ["verify"]);
        if (await crypto.subtle.verify({ name: "Ed25519" }, pub, sig, details)) signed = true;
      } catch {}
      if (signed) break;
    }
    if (!signed) return null;
    let parsed: Record<string, any>;
    try {
      parsed = JSON.parse(new TextDecoder().decode(details));
    } catch {
      return null;
    }
    for (const [field, want] of Object.entries(t.where ?? {})) {
      const has = parsed[field];
      if (want.startsWith("!") ? has === want.slice(1) : has !== want) return null;
    }
    const id = (t.id ?? ["id"]).map((f) => parsed[f]).find((v) => typeof v === "string" && v);
    if (!id || (t.revoked ?? []).includes(id) || (t.revoked ?? []).includes(parsed.id)) return null;
    return { owner: `${t.name}:${id}`, token: t.name, details: parsed, seller: t.seller ? String(parsed[t.seller] ?? "") || undefined : undefined };
  }
  return null;
}

/** The owner a request is for: a signed key it carries (`token`), else the person signed in. */
export async function ownerOf(ctx: any, token?: string): Promise<Proven> {
  if (token) {
    const p = await prove(ctx, token);
    if (!p) throw new HttpError(403, tr(ctx.lang, "commerce.bad-token"));
    return p;
  }
  if (ctx.auth.id) return { owner: `user:${ctx.auth.id}`, token: "user", details: {} };
  throw new HttpError(401, tr(ctx.lang, "commerce.sign-in"));
}

/* ------------------------------------------------------------ products */

export function product(ctx: any, idOrSlug: string): any {
  const p = idOrSlug ? one(products(ctx), `slug = ${q(idOrSlug)} || id = ${q(idOrSlug)}`) : undefined;
  if (!p) throw missing(ctx);
  return p;
}

export interface Edition {
  id: string;
  name: string;
  price_cents: number;
  pitch?: string;
}

/** A price after the store's sale, in whole cents. */
export function sale(ctx: any, cents: number): number {
  return Math.round((cents * (100 - settings(ctx).discount_percent)) / 100);
}

/** A product's editions: its own list, else one, the product itself. */
export function editionsOf(p: any): Edition[] {
  const list = Array.isArray(p.editions) ? p.editions : [];
  if (list.length) return list.map((e: any) => ({ id: String(e.id), name: String(e.name ?? e.id), price_cents: Number(e.price_cents ?? 0), pitch: e.pitch }));
  return [{ id: "", name: "Standard", price_cents: Number(p.price_cents ?? 0) }];
}

/** Whether an owner owns a product (an edition of it, when one is named); how, or null. */
/** Free in every edition: its release keys go to anyone, licensed or not (a sealed free plugin's). */
export const free = (p: any) => editionsOf(p).every((e) => e.price_cents === 0);

export function owns(ctx: any, p: any, who: Proven | string, edition = ""): { how: string; edition: string } | null {
  const owner = typeof who === "string" ? who : who.owner;
  const kind = owner.split(":")[0];
  // Included with what the owner proves they hold (every business licence, say).
  if (p.included_with && p.included_with === kind) return { how: "included", edition: edition || "" };
  const filter = `owner = ${q(owner)} && product = ${q(p.id)} && revoked = false`;
  const got = rows(entitlements(ctx), filter, "-created_at", 50);
  const match = got.find((e) => !edition || e.edition === edition || !e.edition);
  return match ? { how: match.source || "purchase", edition: match.edition || "" } : null;
}

/** Ownership given: by a purchase, a grant, or a free product taken. */
export function grant(ctx: any, p: any, owner: string, source: string, edition = "", purchase = "", note = ""): any {
  const was = one(entitlements(ctx), `owner = ${q(owner)} && product = ${q(p.id)} && edition = ${q(edition)}`);
  if (was) return was.revoked ? entitlements(ctx).update(was.id, { revoked: false, source, purchase, note }) : was;
  return entitlements(ctx).create({ product: p.id, edition, owner, source, purchase, revoked: false, note });
}

/** A product as a buyer sees it: price, editions, add-ons, rating, and whether they own it. */
export function shown(ctx: any, p: any, owner?: string, whole = false): any {
  const rated = rows(reviews(ctx), `product = ${q(p.id)}`, "-updated_at", whole ? 200 : 2000);
  const average = rated.length ? rated.reduce((n, r) => n + Number(r.rating), 0) / rated.length : 0;
  const seller = p.seller ? one(sellers(ctx), `id = ${q(p.seller)}`) : null;
  const out: any = {
    id: p.id, slug: p.slug, title: p.title, pitch: p.pitch ?? "", kind: p.kind ?? "", category: p.category ?? "",
    price_cents: sale(ctx, Number(p.price_cents ?? 0)), was_cents: Number(p.price_cents ?? 0), discount_percent: settings(ctx).discount_percent,
    currency: p.currency || settings(ctx).currency, included_with: p.included_with ?? "",
    icon: p.icon ?? "", cover: p.cover ?? "", featured: !!p.featured, parent: p.parent ?? "", delivery: p.delivery ?? "",
    editions: editionsOf(p).map((e) => ({ ...e, price_cents: sale(ctx, e.price_cents), was_cents: e.price_cents })), created: p.created_at, updated: p.updated_at,
    seller: seller ? { name: seller.name, handle: seller.handle ?? "", verified: !!seller.verified || !!seller.platform } : null,
    rating: { count: rated.length, average: Math.round(average * 10) / 10 },
  };
  if (owner) out.owned = owns(ctx, p, owner);
  if (whole) {
    out.description = p.description ?? "";
    out.licence = p.data?.licence?.product ?? "";
    out.media = Array.isArray(p.media) ? p.media : [];
    out.addons = rows(products(ctx), `parent = ${q(p.id)} && active = true`, "title").map((a) => shown(ctx, a, owner));
    out.reviews = rated.slice(0, 50).map((r) => ({ name: r.name || "", rating: r.rating, text: r.text ?? "", date: r.updated_at, mine: !!owner && r.owner === owner }));
    out.releases = rows(releases(ctx), `product = ${q(p.id)}`, "-created_at", 50).map((r) => ({ version: r.version, notes: r.notes ?? "", date: r.created_at, size: Number(r.size ?? 0) }));
  }
  return out;
}

/** What the platform keeps of a sale: its fee, for sellers other than itself. */
export function feeOf(ctx: any, cents: number, seller: any): number {
  if (!seller || seller.platform) return 0;
  return Math.round((cents * settings(ctx).fee_percent) / 100);
}

/* ------------------------------------------------------------ release keys */

/** The key that keeps release keys at rest: COMMERCE_SECRET (any passphrase), if the app sets one. */
async function atRest(ctx: any): Promise<CryptoKey | null> {
  const secret = String(ctx.env.COMMERCE_SECRET ?? "");
  if (!secret) return null;
  const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function keepKey(ctx: any, key: string): Promise<string> {
  const k = await atRest(ctx);
  if (!k) return key;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(key)));
  return `enc:${toB64(iv)}:${toB64(sealed)}`;
}

export async function readKey(ctx: any, kept: string): Promise<string> {
  if (!kept.startsWith("enc:")) return kept;
  const k = await atRest(ctx);
  if (!k) throw new HttpError(500, tr(ctx.lang, "commerce.no-secret"));
  const [, iv, body] = kept.split(":");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, k, fromB64(body)));
}

export async function keyId(key: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", fromB64(key)));
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A purchase settled once paid: marked paid and its entitlement given. */
export const issuedLicences = (ctx: any) => ctx.collection("_store_licences");

/** At checkout, for a product that sells a licence (`data.licence: {product, fields}`): who it will be for. */
/** Each ownership with its owner's email, for the admin: a signed-in owner's from their account (the app's own users,
 *  or Sluurp's), else the one its licence was issued to; "" when there is none (an owner proven by a key). */
export function withEmails(ctx: any, owned: any[]): any[] {
  const byPurchase = new Map(rows(issuedLicences(ctx), `email != ""`, "-created_at").map((l) => [l.purchase, String(l.email)]));
  const accounts = new Map<string, string>();
  const account = (id: string) => {
    if (!accounts.has(id)) {
      let email = "";
      for (const name of ["users", "_users"]) {
        try { email = String(one(ctx.collection(name), `id = ${q(id)}`)?.email ?? ""); } catch { /* not this app's */ }
        if (email) break;
      }
      accounts.set(id, email);
    }
    return accounts.get(id)!;
  };
  return owned.map((e) => {
    const id = /^user:(.+)$/.exec(String(e.owner ?? ""))?.[1];
    return { ...e, email: (id && account(id)) || byPurchase.get(e.purchase) || "" };
  });
}

export function holdLicence(ctx: any, p: any, purchase: any, name: string, email: string) {
  if (p.data?.licence?.product) issuedLicences(ctx).create({ purchase: purchase.id, owner: purchase.owner, product: p.id, name, email, key: "", ref: "" });
}

/** A purchase given back: the licence issued for it revoked through the Licences plugin (its id; "" when none has been
 * issued yet — it is revoked as it comes, see queues/licensed.ts). */
export function revokeLicence(ctx: any, purchase: string, why: string): string {
  const held = one(issuedLicences(ctx), `purchase = ${q(purchase)}`);
  const ref = String(held?.ref || licenceId(held?.key));
  if (!ref) return "";
  ctx.queue("licenses/revoke").add({ id: ref, why: `purchase ${purchase} ${why}` });
  return ref;
}

/** The licence's id, read from its key (PREFIX-<base64url details>.<signature>): for a licence kept before its id was
 *  (Licences 0.1.0 sent it back empty). */
export function licenceId(key: unknown): string {
  const body = /^[A-Z0-9]+-([A-Za-z0-9_-]+)\./.exec(String(key ?? ""))?.[1];
  if (!body) return "";
  try {
    return String(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))))?.id ?? "");
  } catch {
    return "";
  }
}

/* ------------------------------------------------------------ discount codes */

/** One-use discount codes (up to 100 % off), made in the admin, each for one product or any, with an optional name
 *  (who it is for). Held by the checkout that uses it, so nobody else takes it meanwhile; used once that checkout is
 *  paid (or at once, when it takes everything off). */
export const codes = (ctx: any) => ctx.collection("_store_codes");
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 32: no 0/O, 1/I (read off a message), each byte maps evenly
/** As long as a checkout page stays open at the payment provider (Stripe's: a day): a held code isn't free before. */
export const CODE_HOLD_MS = 25 * 60 * 60 * 1000;
export const normalCode = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, "");

/** A new code: the product's name, then 8 random letters in two groups (MOJO-7KQ2-M9XA; ANY- for any product). */
export function newCode(p: any | null): string {
  const r = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
  const head = p ? String(p.slug).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9) || "CODE" : "ANY";
  return `${head}-${r.slice(0, 4)}-${r.slice(4)}`;
}

/** A code this owner may use now on this product, or a refusal they can read. */
export function usableCode(ctx: any, text: string, p: any, owner: string): any {
  const c = one(codes(ctx), `code = ${q(normalCode(text))}`);
  if (!c || c.voided) throw bad(ctx, "commerce.code-bad");
  if (c.used_at) throw bad(ctx, "commerce.code-used");
  if (c.product && c.product !== p.id) throw bad(ctx, "commerce.code-other");
  if (c.purchase && Date.now() - Date.parse(c.held_at || "") < CODE_HOLD_MS) {
    const held = one(purchases(ctx), `id = ${q(c.purchase)}`);
    if (held && held.status === "pending" && held.owner !== owner) throw bad(ctx, "commerce.code-busy");
  }
  return c;
}

/** A code's state for the admin: unused, held by an open checkout, used, or void. */
export function codeState(ctx: any, c: any): string {
  if (c.voided) return "void";
  if (c.used_at) return "used";
  if (c.purchase && Date.now() - Date.parse(c.held_at || "") < CODE_HOLD_MS && one(purchases(ctx), `id = ${q(c.purchase)}`)?.status === "pending") return "held";
  return "unused";
}

const money = (cents: unknown, currency: unknown) => {
  const code = String(currency || "eur").toUpperCase();
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: code }).format(Number(cents) / 100);
  } catch {
    return `${(Number(cents) / 100).toFixed(2)} ${code}`;
  }
};

/** Where a purchase's licence came from, for the admin: paid, paid with a code, or a code that took it all off. */
export function originOf(ctx: any, purchase: any): string {
  const paid = Number(purchase.amount_cents) > 0 ? `Paid ${money(purchase.amount_cents, purchase.currency)}` : "";
  const c = purchase.code ? one(codes(ctx), `code = ${q(purchase.code)}`) : null;
  if (!c) return paid || "Free";
  const code = `code ${c.code} (${c.percent}% off${c.name ? `, ${c.name}` : ""})`;
  return paid ? `${paid} with ${code}` : `Free with ${code}`;
}

/** The key an owner holds of a product: their latest licence of it issued here (its licence id in `ref`; keys issued
 *  by an older Store kept only the key), or null. */
export function keyFor(ctx: any, p: any, owner: string): any {
  return rows(issuedLicences(ctx), `owner = ${q(owner)} && product = ${q(p.id)} && (ref != "" || key != "")`, "-created_at", 1)[0] ?? null;
}

/** More seats (an add-on with `data.seats`): added to the buyer's key of the product it adds to, through the Licences
 *  plugin - or taken back (a negative count: that purchase refunded). False when they hold no key of it. */
export function moreSeats(ctx: any, addon: any, purchase: any, add: number): boolean {
  const parent = addon?.parent ? one(products(ctx), `id = ${q(addon.parent)}`) : null;
  const held = parent ? keyFor(ctx, parent, purchase.owner) : null;
  if (!held || !add) return false;
  ctx.queue("licenses/seats").add({ ref: held.ref ?? "", key: held.ref ? "" : held.key, add });
  return true;
}

/** Once paid: the licence asked of the Licences plugin, once. */
function askLicence(ctx: any, p: any, entitlement: any, purchase: any) {
  const held = one(issuedLicences(ctx), `purchase = ${q(purchase.id)}`);
  if (!held || held.entitlement) return;
  issuedLicences(ctx).update(held.id, { entitlement: entitlement.id });
  ctx.queue("licenses/issue").add({
    product: p.data.licence.product, fields: p.data.licence.fields ?? {}, licensee: held.name, email: held.email,
    reply: "store/licensed", ref: held.id, origin: originOf(ctx, purchase),
  });
}

export function settlePurchase(ctx: any, purchase: any) {
  if (purchase.status === "paid") return purchase;
  return ctx.transaction(() => {
    const p = one(products(ctx), `id = ${q(purchase.product)}`);
    const given = p && grant(ctx, p, purchase.owner, "purchase", purchase.edition ?? "", purchase.id);
    if (given) askLicence(ctx, p, given, purchase);
    if (Number(p?.data?.seats) > 0) moreSeats(ctx, p, purchase, Number(p.data.seats));   // (more computers on the same key)
    // What it needs comes with it (Hawkeye brings studio).
    for (const slug of Array.isArray(p?.data?.includes) ? p.data.includes : []) {
      const needed = one(products(ctx), `slug = ${q(slug)}`);
      if (needed) grant(ctx, needed, purchase.owner, "included", "", purchase.id);
    }
    // Its code used, by this purchase (whoever held it last: a code is used once, by the checkout that paid)
    const c = purchase.code ? one(codes(ctx), `code = ${q(purchase.code)}`) : null;
    if (c && !c.used_at) {
      const by = one(issuedLicences(ctx), `purchase = ${q(purchase.id)}`)?.email || purchase.owner;
      codes(ctx).update(c.id, { used_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), used_by: String(by), purchase: purchase.id });
    }
    return purchases(ctx).update(purchase.id, { status: "paid" });
  });
}
