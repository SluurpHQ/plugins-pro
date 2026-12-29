// The Licences API, at /api/licenses.
import { addSeats, issueNew, issueOne, bad, licences, missing, mustManage, now, one, product, products, publicKey, q, revokeAll, rows, shown, sign, unb64u, unrevoke } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

const str = (v: unknown) => (v == null ? "" : String(v));
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PREFIX = /^[A-Z0-9][A-Z0-9-]{0,62}-$/;

/** An activation request: the licence it is for, where it is to work, and the host that asked. */
function request(ctx: any, text: string) {
  const all = rows(products(ctx), `activation_prefix != ""`, "slug");
  const p = all.find((x) => text.startsWith(x.activation_prefix));
  if (!p) throw bad(ctx, "licenses.request");
  try {
    const r = JSON.parse(new TextDecoder().decode(unb64u(text.slice(p.activation_prefix.length))));
    if (!r.license || !r.bound) throw new Error();
    return { product: p, license: str(r.license), key: str(r.key), bound: str(r.bound).slice(0, 128), host: str(r.host).slice(0, 64) };
  } catch {
    throw bad(ctx, "licenses.request");
  }
}


export default router()
  // What this server signs with (public), and, for its managers, its products.
  .get("/", (ctx: any) => {
    const manage = !!ctx.auth.superuser;
    return { manage, publicKey: publicKey(ctx), products: manage ? rows(products(ctx), "", "slug") : [] };
  })

  // ---------------------------------------------------------------- products
  .put("/products/:slug", (ctx: any) => {
    mustManage(ctx);
    const slug = str(ctx.params.slug);
    if (!SLUG.test(slug)) throw bad(ctx, "licenses.slug");
    const b = ctx.body ?? {};
    const prefix = str(b.prefix).trim();
    const activation = str(b.activation_prefix).trim();
    if (!PREFIX.test(prefix) || (activation && !PREFIX.test(activation))) throw bad(ctx, "licenses.prefix");
    const data = { slug, name: str(b.name).trim() || slug, prefix, activation_prefix: activation, defaults: b.defaults && typeof b.defaults === "object" ? b.defaults : {}, active: b.active !== false };
    const had = one(products(ctx), `slug = ${q(slug)}`);
    return had ? products(ctx).update(had.id, data) : products(ctx).create(data);
  })

  // ---------------------------------------------------------------- licences
  .get("/licences", (ctx: any) => {
    mustManage(ctx);
    const filters = [ctx.query.product ? `product = ${q(ctx.query.product)}` : ""];
    const words = str(ctx.query.q).trim();
    if (words) filters.push(`(licensee ~ ${q(words)} || email ~ ${q(words)} || ref = ${q(words)} || bound ~ ${q(words)})`);
    const got = licences(ctx).list({ filter: filters.filter(Boolean).join(" && "), sort: "-created_at", page: Number(ctx.query.page) || 1, perPage: 100 });
    return { items: got.items.map(shown), total: got.totalItems };
  })
  // A licence as bought: for nobody's server yet, until it is activated (when its product is).
  .post("/issue", async (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    return issueNew(ctx, product(ctx, str(b.product)), { ...b, origin: str(b.origin) || "Issued in the admin" });
  })
  // An activation: the licence bound to the server that asked. Only whoever holds the licence's key may ask (the
  // request carries it: the licence's id alone is in every activation made from it, so it proves nothing), or a manager.
  .post("/activate", async (ctx: any) => {
    const r = request(ctx, str(ctx.body?.request).trim());
    const bought = one(licences(ctx), `ref = ${q(r.license)} && product = ${q(r.product.slug)}`);
    if (!bought || bought.of) throw missing(ctx);
    if (bought.revoked) throw bad(ctx, "licenses.revoked");
    if (!ctx.auth.superuser && r.key !== bought.key) throw bad(ctx, "licenses.key-needed");
    const live = rows(licences(ctx), `of = ${q(bought.details.id)} && revoked = ""`, "created_at");
    const same = live.find((a) => a.bound === r.bound);
    if (same) return shown(same);
    // Seats: a licence may be active on this many machines at once (`seats` in its details,
    // from the product's defaults; 1 when absent). A further one moves the oldest seat.
    const seats = Math.max(1, Math.floor(Number(bought.details?.seats) || 1));
    const moving = live.slice(0, Math.max(0, live.length - seats + 1));
    if (moving.length) {
      const oldest = moving[0];
      if (!ctx.body?.move) return { moving: true, from: oldest.host || oldest.bound, seats };
    }
    for (const old of moving) licences(ctx).update(old.id, { revoked: now(), revoked_why: `moved to ${r.bound}` });
    const details = { ...bought.details, id: crypto.randomUUID(), of: bought.details.id, bound: r.bound, issued: now() };
    return issueOne(ctx, r.product, details, { of: bought.details.id, bound: r.bound, host: r.host });
  })
  .post("/revoke", (ctx: any) => {
    mustManage(ctx);
    const id = str(ctx.body?.id);
    const l = one(licences(ctx), `ref = ${q(id)}`);
    if (!l) throw missing(ctx);
    revokeAll(ctx, l, str(ctx.body?.why));   // (with its activations: a key revoked here stops working everywhere)
    return shown(one(licences(ctx), `id = ${q(l.id)}`));
  })
  // Seats added to a key, or taken back (add < 0): a manager's (the Store's add-on comes through queues/seats).
  .post("/seats", (ctx: any) => {
    mustManage(ctx);
    const l = addSeats(ctx, str(ctx.body?.id), Number(ctx.body?.add), str(ctx.body?.key));
    return shown(one(licences(ctx), `id = ${q(l.id)}`));
  })
  // A revoked licence honoured again (a key with the computers revoked along with it, as seats allow).
  .post("/unrevoke", (ctx: any) => {
    mustManage(ctx);
    const l = one(licences(ctx), `ref = ${q(str(ctx.body?.id))}`);
    if (!l) throw missing(ctx);
    unrevoke(ctx, l);
    return shown(one(licences(ctx), `id = ${q(l.id)}`));
  })
  // What is no longer honoured, for a product: public, so the software can be told (as Sluurp's REVOKED list).
  .get("/revoked", (ctx: any) => {
    const p = product(ctx, str(ctx.query.product));
    const ids = rows(licences(ctx), `product = ${q(p.slug)} && revoked != ""`, "ref").map((l) => l.ref);
    return { product: p.slug, ids };
  })

  // ---------------------------------------------------------------- moving in
  // A ledger written by the old licences.py (one JSON entry a line), kept as it was: each key as it was signed,
  // each revocation. Products are made from the keys' prefixes when they are not here yet.
  .post("/import", (ctx: any) => {
    mustManage(ctx);
    const lines = str(ctx.body?.ledger).split(/\r?\n/).filter((l) => l.trim());
    const byPrefix = (key: string, activation = "") => {
      const prefix = key.slice(0, key.indexOf("-", key.indexOf("-") + 1) + 1);
      const slug = prefix.replace(/-$/, "").toLowerCase();
      return one(products(ctx), `prefix = ${q(prefix)}`) ?? products(ctx).create({ slug, name: slug, prefix, activation_prefix: activation, defaults: {}, active: true });
    };
    let added = 0;
    let revoked = 0;
    for (const line of lines) {
      const e = JSON.parse(line);
      if (e.type === "revoke") {
        const l = one(licences(ctx), `ref = ${q(e.id)}`);
        if (l && !l.revoked) {
          licences(ctx).update(l.id, { revoked: now(), revoked_why: str(e.why) });
          revoked++;
        }
        continue;
      }
      if (!e.key || !e.details) continue;
      if (one(licences(ctx), `key = ${q(e.key)}`)) continue;
      const p = byPrefix(e.key, e.type === "issue" || e.type === "activate" ? "SLUURP-ACTIVATE-" : "");
      licences(ctx).create({
        product: p.slug, ref: str(e.details.id), kind: str(e.details.kind), licensee: str(e.details.licensee ?? e.details.name), email: str(e.details.email),
        details: e.details, key: e.key, revoked: "", revoked_why: "", of: str(e.details.of), bound: str(e.details.bound), host: str(e.host),
      });
      added++;
    }
    return { added, revoked };
  });
