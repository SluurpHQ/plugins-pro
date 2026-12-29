// Licences: products (each with its own key prefix), licences issued for them, activations binding a licence to
// one server, and revocations. Everything is signed with the server's own Ed25519 key, kept encrypted in its
// environment (LICENSES_SIGNING_KEY). The code holds no key: reading it tells nobody how to sign.
//
// A key is `PREFIX + base64url(details as compact JSON) + "." + base64url(signature over those bytes)`.
// Sluurp's own licences are this, with SLUURP-PLUS- and SLUURP-ACTIVATE-.
import messages from "./messages.json";

export const ENV_KEY = "LICENSES_SIGNING_KEY";
export const products = (ctx: any) => ctx.collection("_licenses_products");
export const licences = (ctx: any) => ctx.collection("_licenses");

export const q = (s: unknown) => `"${String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
export const one = (c: any, filter: string) => c.list({ filter, perPage: 1, skipTotal: true }).items[0];
export function rows(c: any, filter: string, sort: string, most = 20000): any[] {
  const out: any[] = [];
  for (let page = 1; out.length < most; page++) {
    const got = c.list({ filter, sort, page, perPage: 500, skipTotal: true }).items;
    out.push(...got);
    if (got.length < 500) break;
  }
  return out.slice(0, most);
}

export function tr(lang: string, key: string, vars: Record<string, string> = {}): string {
  const by = (messages as Record<string, Record<string, string>>)[key] ?? {};
  return (by[lang] ?? by.en ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}
export const bad = (ctx: any, key: string, vars: Record<string, string> = {}) => new HttpError(400, tr(ctx.lang, key, vars));
export const missing = (ctx: any) => new HttpError(404, tr(ctx.lang, "licenses.not-found"));

/** Only superusers manage licences. */
export function mustManage(ctx: any) {
  if (!ctx.auth.superuser) throw new HttpError(403, tr(ctx.lang, "licenses.manage"));
}

const enc = new TextEncoder();
export const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

/** The signing key, from the environment: `d.x`, the private and public halves, base64url. */
async function signer(ctx: any): Promise<{ key: CryptoKey; publicKey: string }> {
  const value = String(ctx.env[ENV_KEY] ?? "").trim();
  const [d, x] = value.split(".");
  if (!d || !x) throw bad(ctx, "licenses.no-key");
  const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d, x }, "Ed25519", false, ["sign"]);
  return { key, publicKey: x };
}

/** The public half of the signing key, base64url (and as the 32 bytes Sluurp's SIGNING_KEYS lists). */
export function publicKey(ctx: any): string {
  return String(ctx.env[ENV_KEY] ?? "").trim().split(".")[1] ?? "";
}

/** Details signed into a key with a prefix. */
export async function sign(ctx: any, prefix: string, details: Record<string, unknown>): Promise<string> {
  const body = enc.encode(JSON.stringify(details));
  const { key } = await signer(ctx);
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, body));
  return `${prefix}${b64u(body)}.${b64u(sig)}`;
}

/** A key's details, when it is signed by this server's key with this prefix; null otherwise. */
export async function verify(ctx: any, prefix: string, token: string): Promise<Record<string, unknown> | null> {
  if (!token.startsWith(prefix)) return null;
  const [body, sig] = token.slice(prefix.length).split(".");
  if (!body || !sig) return null;
  const x = publicKey(ctx);
  if (!x) return null;
  const key = await crypto.subtle.importKey("raw", unb64u(x), "Ed25519", false, ["verify"]);
  const bytes = unb64u(body);
  if (!(await crypto.subtle.verify("Ed25519", key, unb64u(sig), bytes))) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** A licence issued: signed, kept in the ledger, and its key answered. */
export async function issueOne(ctx: any, p: any, details: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const key = await sign(ctx, p.prefix, details);
  const row = licences(ctx).create({
    product: p.slug, ref: text(details.id), kind: text(details.kind), licensee: text(details.licensee), email: text(details.email),
    details, key, revoked: "", revoked_why: "", of: "", bound: "", host: "", ...extra,
  });
  return shown(row);
}

/** A licence as bought: the product's defaults, then the fields asked for; `origin`, where it came from (kept beside
 *  it, not signed into it). */
export function issueNew(ctx: any, p: any, b: any) {
  const details = {
    id: crypto.randomUUID(),
    licensee: text(b.licensee).trim(),
    email: text(b.email).trim(),
    issued: now(),
    ...(p.defaults ?? {}),
    ...(b.fields && typeof b.fields === "object" ? b.fields : {}),
  };
  return issueOne(ctx, p, details, { origin: text(b.origin).slice(0, 200) });
}

export const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

/** A licence no longer honoured: revoked with every activation made from it (so the revoked list carries them all);
 *  how many were revoked now. Again, nothing changes. */
const ALONG = "with its licence";
export function revokeAll(ctx: any, l: any, why: string): number {
  const made = l.details?.id ? rows(licences(ctx), `of = ${q(l.details.id)}`, "created_at") : [];
  let revoked = 0;
  const at = now();
  for (const r of [l, ...made])
    if (!r.revoked) {
      // (its activations marked as revoked with it: un-revoking the licence brings back these, not ones moved away before)
      licences(ctx).update(r.id, { revoked: at, revoked_why: r === l ? why : ALONG + (why ? `: ${why}` : "") });
      revoked++;
    }
  return revoked;
}

/** A revoked licence honoured again. A key: with the activations revoked along with it (the same moment), as many as
 *  its seats leave room for, oldest first. An activation: only while its key holds and has a seat free. */
export function unrevoke(ctx: any, l: any): number {
  if (!l.revoked) return 0;
  const seats = (key: any) => Math.max(1, Math.floor(Number(key?.details?.seats) || 1));
  if (l.of) {
    const key = one(licences(ctx), `ref = ${q(l.of)}`);
    if (key?.revoked) throw bad(ctx, "licenses.key-revoked");
    const live = rows(licences(ctx), `of = ${q(l.of)} && revoked = ""`, "created_at").length;
    if (key && live >= seats(key)) throw bad(ctx, "licenses.seats-full", { seats: String(seats(key)) });
    licences(ctx).update(l.id, { revoked: "", revoked_why: "" });
    return 1;
  }
  const along = l.details?.id ? rows(licences(ctx), `of = ${q(l.details.id)}`, "created_at").filter((a) => a.revoked === l.revoked && String(a.revoked_why ?? "").startsWith(ALONG)) : [];
  let room = seats(l) - rows(licences(ctx), `of = ${q(l.details?.id ?? "")} && revoked = ""`, "created_at").length;
  licences(ctx).update(l.id, { revoked: "", revoked_why: "" });
  let back = 1;
  for (const a of along)
    if (room-- > 0) {
      licences(ctx).update(a.id, { revoked: "", revoked_why: "" });
      back++;
    }
  return back;
}

/** Seats added to a key (more computers bought: the Store's add-on), or taken back (< 0, that purchase refunded): the
 *  same key, active on that many more computers from its next activation. Never under one. Its activations keep their
 *  places; fewer seats only move the oldest at the next activation, as ever. */
export function addSeats(ctx: any, id: string, add: number, key = ""): any {
  // by its licence id, or by the key itself (a key an older Store kept without its id)
  const l = id ? one(licences(ctx), `ref = ${q(id)}`) : key ? one(licences(ctx), `key = ${q(key)}`) : null;
  if (!l || l.of) throw missing(ctx);
  const seats = Math.max(1, Math.floor(Number(l.details?.seats) || 1) + Math.trunc(Number(add) || 0));
  return licences(ctx).update(l.id, { details: { ...(l.details ?? {}), seats } });
}

/** A product by slug or id. */
export function product(ctx: any, slugOrId: string): any {
  const p = one(products(ctx), `slug = ${q(slugOrId)} || id = ${q(slugOrId)}`);
  if (!p) throw missing(ctx);
  return p;
}

/** A licence as the admin lists it. */
export const shown = (l: any) => ({
  id: l.ref, product: l.product, kind: l.kind, licensee: l.licensee, email: l.email, of: l.of, bound: l.bound, host: l.host,
  details: l.details, key: l.key, revoked: l.revoked, revoked_why: l.revoked_why, created: l.created_at, origin: l.origin ?? "",
});
