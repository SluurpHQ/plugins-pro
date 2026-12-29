// A licence key back from the Licences plugin: kept with what was bought, for its owner to see, and emailed to the
// buyer, so they hold a copy of their own whatever happens to this server. Emailed once: a job run again (queues are
// at least once) finds the key already kept and sends nothing.
import { issuedLicences, one, products, purchases, q, revokeLicence, settings } from "../server/core.ts";
import { keyLetter } from "../server/letters.ts";

export default (ctx: any) => {
  const b = ctx.body.payload ?? {};
  const had = one(issuedLicences(ctx), `id = ${q(b.ref)}`);
  if (!had) return { kept: false };
  const key = String(b.key ?? "");
  const first = !had.key && key !== "";
  issuedLicences(ctx).update(had.id, { key, ref: String(b.id ?? "") });
  // (Its purchase given back while the licence was being issued: revoked as it comes, and not sent.)
  if (one(purchases(ctx), `id = ${q(had.purchase)}`)?.status === "refunded") return { kept: true, revoked: revokeLicence(ctx, had.purchase, "refunded") };
  return { kept: true, mailed: first ? mailKey(ctx, had, key) : false };
};

/** The key, by email, to the address it was bought with. False when mail isn't set up or there is no address. */
function mailKey(ctx: any, held: any, key: string): boolean {
  const to = String(held.email ?? "").trim();
  if (!to || !ctx.mailReady()) return false;
  let title = "your purchase";
  try {
    title = String(products(ctx).getOne(held.product)?.title || title);
  } catch {}
  const brand = settings(ctx).brand;
  const site = brand.site || ctx.link("/");
  const text = [
    `Thank you for buying ${title}.`,
    "",
    `Your licence key${held.name ? ` (licensed to ${held.name})` : ""}:`,
    "",
    key,
    "",
    "Paste it into the app to activate it. Keep this email: it is your own copy of the key.",
    `You can also find it again by signing in at ${site} with this email address.`,
    "",
    `Order: ${held.purchase}`,
  ].join("\n");
  try {
    const html = keyLetter({ ...brand, name: brand.name || title, site }, {
      title, key, licensee: String(held.name ?? ""), order: String(held.purchase ?? ""), account: brand.account || site,
    });
    return ctx.mail({ to, subject: `Your ${title} licence key`, text, html }) !== false;
  } catch (e) {
    console.warn(`licence key for ${held.purchase} not emailed: ${e}`);
    return false;
  }
}
