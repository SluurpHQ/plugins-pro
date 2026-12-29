// Given back (refunded, or charged back, with the payment provider): the purchase marked so, what it granted taken
// back, the licence issued for it revoked through the Licences plugin, and the buyer told why their key no longer works
// (once: a job run again finds the purchase refunded already and changes nothing).
import { entitlements, issuedLicences, moreSeats, one, products, purchases, q, revokeLicence, rows, settings } from "../server/core.ts";
import { revokedLetter } from "../server/letters.ts";

export default (ctx: any) => {
  const r = ctx.body.payload ?? {};
  const purchase = one(purchases(ctx), `id = ${q(r.ref)} || payment = ${q(r.payment)}`);
  if (!purchase) return { refunded: false };
  const why = String(r.why || "refunded");
  const first = purchase.status !== "refunded";
  if (first)
    ctx.transaction(() => {
      for (const e of rows(entitlements(ctx), `purchase = ${q(purchase.id)} && revoked = false`, "created_at")) entitlements(ctx).update(e.id, { revoked: true, note: why });
      purchases(ctx).update(purchase.id, { status: "refunded" });
    });
  // More seats given back: taken off the key they were added to (once, with the purchase)
  if (first) { const p = one(products(ctx), `id = ${q(purchase.product)}`); if (Number(p?.data?.seats) > 0) moreSeats(ctx, p, purchase, -Number(p.data.seats)); }
  const licence = revokeLicence(ctx, purchase.id, why);
  return { refunded: true, licence, mailed: first && licence ? mailRevoked(ctx, purchase.id, why) : false };
};

/** The buyer told, by email, that their key no longer works and why. False when mail isn't set up or there is no address. */
function mailRevoked(ctx: any, purchase: string, why: string): boolean {
  const held = one(issuedLicences(ctx), `purchase = ${q(purchase)}`);
  const to = String(held?.email ?? "").trim();
  if (!to || !ctx.mailReady()) return false;
  let title = "your purchase";
  try {
    title = String(products(ctx).getOne(held.product)?.title || title);
  } catch {}
  const brand = settings(ctx).brand;
  const site = brand.site || ctx.link("/");
  const key = String(held.key ?? "");
  const shown = key ? `${key.slice(0, key.indexOf("-") + 1)}…${key.slice(-4)}` : "";
  const reason = /charge|dispute/i.test(why) ? `Because the payment for ${title} was disputed with your bank` : `Your refund for ${title} has been processed`;
  const text = [
    `${reason}, so your licence key (${shown}) no longer works. ${title} will return to its unlicensed state on your computer.`,
    "",
    `If this wasn't you, or you'd like to buy again, visit ${site}.`,
    "",
    `Order: ${purchase}`,
  ].join("\n");
  try {
    const html = revokedLetter({ ...brand, name: brand.name || title, site }, { title, key: shown, reason, order: purchase, site });
    return ctx.mail({ to, subject: `Your ${title} licence key has been deactivated`, text, html }) !== false;
  } catch (e) {
    console.warn(`revoked key for ${purchase}: not emailed: ${e}`);
    return false;
  }
}
