// The store's emails as HTML, beside their text: the licence key, in the brand of the store's settings (name, logo,
// accent, site). Built for mail programs, not browsers: tables and inline styles, no web fonts, no scripts, images
// only by URL, and the text version always sent too.
import type { Brand } from "./core.ts";

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/** A letter's frame: the brand on top, a card, and a footer. `body` is HTML already escaped where it needs to be. */
export function frame(brand: Brand, preview: string, body: string): string {
  const accent = /^#[0-9a-f]{6}$/i.test(brand.accent) ? brand.accent : "#4f46e5";
  const logo = brand.logo
    ? `<img src="${esc(brand.logo)}" width="40" height="40" alt="" style="display:block;border:0;border-radius:10px">`
    : "";
  const name = esc(brand.name || "");
  const site = brand.site ? `<a href="${esc(brand.site)}" style="color:#8d8a99;text-decoration:underline">${esc(brand.site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light"><title>${name}</title></head>
<body style="margin:0;padding:0;background:#0f0e14;color:#e9e7f0;font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0f0e14">
<tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
    <tr><td style="padding:0 4px 20px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        ${logo ? `<td style="padding-right:12px">${logo}</td>` : ""}
        <td style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:-0.2px">${name}</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#17161f;border:1px solid #2a2834;border-radius:16px;padding:32px 28px">
      ${body.replace(/ACCENT/g, accent)}
    </td></tr>
    <tr><td style="padding:20px 4px 0;font-size:12px;line-height:18px;color:#6f6c7a">${site}</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** A button that works in every mail program: a table cell with a link in it. */
export function button(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px"><tr>
  <td style="background:ACCENT;border-radius:10px"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:700;color:#1a1408;text-decoration:none">${esc(label)}</a></td>
</tr></table>`;
}

/** The licence key letter. */
export function keyLetter(brand: Brand, o: { title: string; key: string; licensee: string; order: string; account: string }): string {
  const p = "margin:0 0 14px;font-size:15px;line-height:23px;color:#c3c0cf";
  return frame(
    brand,
    `Your ${o.title} licence key is inside. Keep this email.`,
    `<h1 style="margin:0 0 12px;font-size:24px;line-height:30px;font-weight:700;color:#ffffff">Your licence key</h1>
<p style="${p}">Thank you for buying ${esc(o.title)}.${o.licensee ? ` It is licensed to <strong style="color:#ffffff">${esc(o.licensee)}</strong>.` : ""}</p>
<div style="margin:20px 0;padding:16px;background:#0f0e14;border:1px solid #2a2834;border-left:3px solid ACCENT;border-radius:10px;font-family:${MONO};font-size:13px;line-height:20px;color:#ffffff;word-break:break-all">${esc(o.key)}</div>
<p style="${p}">Copy it, then paste it into the app to activate it. Keep this email: it is your own copy of the key.</p>
${button(o.account, "Open my account")}
<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:#6f6c7a">Order ${esc(o.order)}. You can also find your key by signing in with this email address.</p>`,
  );
}

/** The letter when a purchase is given back: why (a refund, or a payment disputed with the bank), and that its key no
 *  longer works. */
export function revokedLetter(brand: Brand, o: { title: string; key: string; reason: string; order: string; site: string }): string {
  const p = "margin:0 0 14px;font-size:15px;line-height:23px;color:#c3c0cf";
  return frame(
    brand,
    `Your ${o.title} licence key no longer works.`,
    `<h1 style="margin:0 0 12px;font-size:24px;line-height:30px;font-weight:700;color:#ffffff">Your licence key has been deactivated</h1>
<p style="${p}">${esc(o.reason)}, so your licence key (<span style="font-family:${MONO};color:#ffffff">${esc(o.key)}</span>) no longer works. ${esc(o.title)} will return to its unlicensed state on your computer.</p>
<p style="${p}">If this wasn't you, or you'd like to buy again, visit us.</p>
${button(o.site, "Visit " + o.site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}
<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:#6f6c7a">Order ${esc(o.order)}.</p>`,
  );
}
