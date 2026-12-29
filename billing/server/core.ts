// Billing: what a school — or anybody who bills people for things — charges, invoices, and is paid. Ported from
// Sluurp's src/billing.rs. Issuers bill (each its own bank account, numbers and online payments), items are a
// catalogue, accounts are who a charge is for (a pupil; their payers are a relation in the app's own data),
// charges are billed lines, subscriptions make charges in an invoice run, invoices gather them, payments settle
// them, and a wallet is money paid ahead. Every amount is whole cents.
import messages from "./messages.json";

export const SETTING = "billing";
export const UNITS = ["each", "day", "month", "year"];
/** The most one top-up or one charge line may be: a mistyped amount is caught before a family is billed ten
 * thousand euros. */
export const MOST = 1_000_000;

export const issuers = (ctx: any) => ctx.collection("_billing_issuers");
export const items = (ctx: any) => ctx.collection("_billing_items");
export const subscriptions = (ctx: any) => ctx.collection("_billing_subscriptions");
export const charges = (ctx: any) => ctx.collection("_billing_charges");
export const invoices = (ctx: any) => ctx.collection("_billing_invoices");
export const payments = (ctx: any) => ctx.collection("_billing_payments");
export const wallet = (ctx: any) => ctx.collection("_billing_wallet");

export const q = (s: unknown) => `"${String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
export const anyOf = (field: string, values: string[]) => (values.length ? `(${values.map((v) => `${field} = ${q(v)}`).join(" || ")})` : `id = ""`);
export const both = (...f: string[]) => f.filter(Boolean).map((x) => `(${x})`).join(" && ");

export function rows(c: any, filter: string, sort: string, most = Infinity): any[] {
  const out: any[] = [];
  for (let page = 1; out.length < most; page++) {
    const got = c.list({ filter, sort, page, perPage: 500, skipTotal: true }).items;
    out.push(...got);
    if (got.length < 500) break;
  }
  return out.slice(0, most);
}
export const one = (c: any, filter: string) => c.list({ filter, perPage: 1, skipTotal: true }).items[0];

/** A message in the reader's language. */
export function tr(lang: string, key: string, vars: Record<string, string> = {}): string {
  const by = (messages as Record<string, Record<string, string>>)[key] ?? {};
  return (by[lang] ?? by.en ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}
export const bad = (ctx: any, key: string, vars: Record<string, string> = {}) => new HttpError(400, tr(ctx.lang, key, vars));
export const missing = (ctx: any, what: string) => new HttpError(404, tr(ctx.lang, "billing.not-found", { what }));

/** Money as the reader writes it: `1,234.50 €`, `1 234,50 €`, `£1,234.50`. */
export function money(lang: string, currency: string, cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const whole = String(Math.floor(abs / 100));
  const part = String(abs % 100).padStart(2, "0");
  const group = lang === "en" ? "," : " ";
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  const n = `${sign}${grouped}${lang === "en" ? "." : ","}${part}`;
  switch (currency.toUpperCase()) {
    case "EUR": return `${n} €`;
    case "GBP": return `£${n}`;
    case "USD": return `$${n}`;
    case "RON": return `${n} lei`;
    default: return `${n} ${currency.toUpperCase()}`;
  }
}

/* ------------------------------------------------------------ settings */

export interface Settings {
  manage: string;
  accounts: { collection: string; filter: string };
  payers: { collection: string; account: string; payer: string };
  currency: string;
  reference: string;
  reminders: { after_days: number; every_days: number; max: number; hour: number; language: string; link: string };
}

export function settings(ctx: any): Settings {
  let s: any = {};
  try {
    s = JSON.parse(ctx.setting(SETTING) ?? "{}") ?? {};
  } catch {}
  return {
    manage: s.manage ?? "",
    accounts: { collection: "users", filter: "", ...(s.accounts ?? {}) },
    payers: { collection: "custodies", account: "child", payer: "custodian", ...(s.payers ?? {}) },
    currency: s.currency ?? "",
    reference: s.reference ?? "",
    reminders: { after_days: 0, every_days: 7, max: 3, hour: 8, language: "", link: "", ...(s.reminders ?? {}) },
  };
}

export const currencyOf = (s: Settings) => (s.currency.trim() ? s.currency.trim().toUpperCase() : "EUR");
export const moneyIn = (ctx: any, cents: number) => money(ctx.lang, currencyOf(settings(ctx)), cents);

/** Who may manage billing: the `manage` rule; unset, a superuser only. */
export function manager(ctx: any): boolean {
  if (ctx.auth.superuser) return true;
  if (!ctx.auth.id) return false;
  const rule = settings(ctx).manage.trim();
  return !!rule && !!ctx.rule(rule);
}

export function mustManage(ctx: any) {
  if (!manager(ctx)) throw new HttpError(403, tr(ctx.lang, "billing.manage-only"));
}

export function signedIn(ctx: any): string {
  const me = ctx.auth.id ?? (ctx.auth.superuser ? "superuser" : null);
  if (!me) throw new HttpError(401, tr(ctx.lang, "billing.sign-in"));
  return me;
}

/** The accounts somebody pays for, and their own; null for all of them (a manager). */
export function visible(ctx: any): Set<string> | null {
  if (manager(ctx)) return null;
  const me = signedIn(ctx);
  const p = settings(ctx).payers;
  const out = new Set<string>([me]);
  try {
    for (const r of rows(ctx.collection(p.collection), `${p.payer} = ${q(me)}`, "id", 500)) if (typeof r[p.account] === "string") out.add(r[p.account]);
  } catch {}
  return out;
}

export function maySee(ctx: any, account: string) {
  const seen = visible(ctx);
  if (seen && !seen.has(account)) throw new HttpError(403, tr(ctx.lang, "billing.not-yours"));
}

/** Who pays for an account: their ids. */
export function payersOf(ctx: any, account: string): string[] {
  const p = settings(ctx).payers;
  try {
    return rows(ctx.collection(p.collection), `${p.account} = ${q(account)}`, "id", 50).map((r) => r[p.payer]).filter((v) => typeof v === "string");
  } catch {
    return [];
  }
}

/** `?account=` narrowed to what the caller may see, as a filter on `field`. */
export function scope(ctx: any, account: string, field = "account"): string {
  if (account) {
    maySee(ctx, account);
    return `${field} = ${q(account)}`;
  }
  const seen = visible(ctx);
  return seen ? anyOf(field, [...seen]) : "";
}

/* --------------------------------------------------------------- dates */

export const today = (ctx: any) => String(ctx.now()).slice(0, 10);

/** A day as `YYYY-MM-DD`, or a 400 in the reader's language. */
export function day(ctx: any, s: unknown): string {
  const t = String(s ?? "").slice(0, 10);
  const d = new Date(`${t}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw bad(ctx, "billing.bad-date", { value: String(s) });
  return t;
}

export const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Days from `from` to `to`, both in, whose weekday (1 Monday … 7 Sunday) is in `weekdays` and that are not closed. */
export function countDays(from: string, to: string, weekdays: string, closed: Set<string>): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (weekdays.includes(String(wd)) && !closed.has(d)) out.push(d);
  }
  return out;
}

/** The first day of each month that begins within `from ..= to`, and the month `from` is in. */
export function months(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  for (;;) {
    const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
    if (first > to) return out;
    out.push(first);
    if (++m > 12) (m = 1), y++;
  }
}

/** When the school year a date is in began: the 1st of September. */
export const schoolYearStart = (d: string) => `${Number(d.slice(5, 7)) >= 9 ? d.slice(0, 4) : String(Number(d.slice(0, 4)) - 1).padStart(4, "0")}-09-01`;

/* ---------------------------------------------------------- references */

/** Big decimal strings modulo 97, a digit at a time. */
const mod97 = (digits: string) => [...digits].reduce((r, c) => (r * 10 + Number(c)) % 97, 0);

/** An international creditor reference (ISO 11649): `RF71 2600 0142 8`. */
export function creditorReference(lead: number, year: number, seq: number): string {
  const body = `${Math.min(9, Math.max(1, lead))}${String(((year % 100) + 100) % 100).padStart(2, "0")}${String(seq % 10_000_000).padStart(7, "0")}`;
  const all = `RF${String(98 - mod97(`${body}271500`)).padStart(2, "0")}${body}`;
  return all.match(/.{1,4}/g)!.join(" ");
}

/** The reference schemes the app's plugins add (`paymentReference`: Belgium's `+++…+++` from billing-be). */
export const schemes = (ctx: any): { file: string; meta: any }[] =>
  (ctx.exports.list("paymentReference") as { file: string; meta: any }[]).filter((s) => typeof s.meta?.name === "string");

/** How invoices are paid by reference: as set, else the first scheme a plugin adds, else the creditor reference. */
export function referenceKind(ctx: any): string {
  return settings(ctx).reference || schemes(ctx)[0]?.meta.name || "rf";
}

/** An invoice's payment reference, as the kind says to make it: `rf` (ISO 11649), `none`, or a plugin's scheme. */
export function referenceOf(ctx: any, kind: string, lead: number, year: number, seq: number): string {
  if (kind === "rf") return creditorReference(lead, year, seq);
  if (kind === "none") return "";
  const scheme = schemes(ctx).find((s) => s.meta.name === kind);
  if (!scheme) throw new HttpError(400, `no payment reference ${kind}: install the plugin that makes it (billing-be for Belgium)`);
  return String(ctx.exports.call(scheme.file, "paymentReference", "make", [lead, year, seq]));
}

/** The digits of a communication however it was typed. */
export const digits = (s: string) => String(s ?? "").replace(/\D/g, "");

/** An invoice's number as the issuer writes it: `{yy}/{seq}` is `21/639`, `D23F-{yyyy} {seq6}` is `D23F-2022 000798`.
 * Unset, `{yyyy}-{seq5}`. */
export function numberOf(format: string, year: number, seq: number): string {
  let out = (format.trim() || "{yyyy}-{seq5}").replaceAll("{yyyy}", String(year).padStart(4, "0")).replaceAll("{yy}", String(((year % 100) + 100) % 100).padStart(2, "0"));
  for (let w = 8; w >= 2; w--) out = out.replaceAll(`{seq${w}}`, String(seq).padStart(w, "0"));
  return out.replaceAll("{seq}", String(seq));
}

/** What a banking app reads off an invoice to fill in the transfer: the EPC QR ("GiroCode"), version 002. Euros
 * only, with an IBAN. A creditor reference goes in its slot; a Belgian one in the free text. */
export function epcPayload(name: string, iban: string, bic: string, currency: string, cents: number, reference: string): string | null {
  const account = iban.replace(/\s/g, "").toUpperCase();
  if (currency !== "EUR" || account.length < 15 || cents <= 0 || cents > 99_999_999_999) return null;
  const [ref, free] = reference.startsWith("RF") ? [reference.replace(/ /g, ""), ""] : ["", reference.trim()];
  return ["BCD", "002", "1", "SCT", bic.trim(), Array.from(name.trim()).slice(0, 70).join(""), account, `EUR${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`, "", ref, free].join("\n");
}

/* ------------------------------------------------------------- issuers */

/** What an issuer keeps and never sends back. */
export const SECRET = ["provider_key", "webhook_secret"];

export function issuerData(row: any): any {
  const data = typeof row.data === "string" ? JSON.parse(row.data) : { ...(row.data ?? {}) };
  data.id = row.id;
  return data;
}

export function issuer(ctx: any, id: string): any {
  const row = id ? one(issuers(ctx), `id = ${q(id)}`) : undefined;
  if (!row) throw missing(ctx, id);
  return issuerData(row);
}

export function publicIssuer(data: any) {
  const out = { ...data };
  for (const k of SECRET) delete out[k];
  return out;
}

export const leadOf = (iss: any) => (Number.isInteger(iss.lead) && iss.lead >= 1 && iss.lead <= 9 ? iss.lead : 1);

/* ------------------------------------------------------------- invoices */

export function status(inv: any, day: string): string {
  if (inv.cancelled) return "cancelled";
  if (Number(inv.paid_cents ?? 0) >= Number(inv.total_cents ?? 0)) return "paid";
  if (String(inv.due) < day) return "overdue";
  return "open";
}

export function invoiceJson(inv: any, day: string) {
  return {
    id: inv.id, issuer: inv.issuer, number: inv.number, seq: Number(inv.seq ?? 0), year: Number(inv.year ?? 0), account: inv.account, accounts: inv.accounts ?? "",
    date: inv.date, due: inv.due, period_from: inv.period_from ?? "", period_to: inv.period_to ?? "", title: inv.title ?? "",
    total_cents: Number(inv.total_cents ?? 0), previous_cents: Number(inv.previous_cents ?? 0), reference: inv.reference ?? "", paid_cents: Number(inv.paid_cents ?? 0),
    cancelled: inv.cancelled ? 1 : 0, reminders: Number(inv.reminders ?? 0), reminded: inv.reminded ?? "", created_at: inv.created_at, status: status(inv, day),
  };
}

/** What each account owes each issuer: invoiced and not cancelled, less paid; below zero is paid ahead. Summed in SQL. */
export function balances(ctx: any, issuerId?: string): Map<string, number> {
  const out = new Map<string, number>();
  const only = issuerId ? `issuer = ${q(issuerId)}` : "";
  for (const g of invoices(ctx).aggregate({ group: "issuer,account", op: "sum", field: "total_cents", filter: both("cancelled = false", only) }).groups as any[]) {
    const k = `${g.key[0]}|${g.key[1]}`;
    out.set(k, (out.get(k) ?? 0) + Number(g.value ?? 0));
  }
  for (const g of payments(ctx).aggregate({ group: "issuer,account", op: "sum", field: "amount_cents", filter: both(`purpose = "invoice"`, only) }).groups as any[]) {
    const k = `${g.key[0]}|${g.key[1]}`;
    out.set(k, (out.get(k) ?? 0) - Number(g.value ?? 0));
  }
  return out;
}

export function invoiceRow(ctx: any, id: string): any {
  const inv = id ? one(invoices(ctx), `id = ${q(id)}`) : undefined;
  if (!inv) throw missing(ctx, id);
  maySee(ctx, inv.account);
  return inv;
}

/* ------------------------------------------------------------- payments */

/** A payment written and what it pays settled with it: an invoice's paid amount, or a wallet's top-up. */
export function settle(ctx: any, p: { issuer: string; account: string; invoice: string; amount_cents: number; date: string; method: string; reference: string; purpose: string; provider?: string; provider_id?: string; by: string }, id?: string) {
  const made = payments(ctx).create({ ...(id ? { id } : {}), provider: "", provider_id: "", ...p });
  if (p.purpose === "wallet") {
    wallet(ctx).create({ id: `w${made.id}`, issuer: p.issuer, account: p.account, amount_cents: p.amount_cents, kind: "topup", label: "", item: "", date: p.date, reference: made.id, cancelled: false });
  } else if (p.invoice) {
    const inv = one(invoices(ctx), `id = ${q(p.invoice)}`);
    if (inv) invoices(ctx).update(inv.id, { paid_cents: Number(inv.paid_cents ?? 0) + p.amount_cents });
  }
  return made;
}

export function walletBalance(ctx: any, issuerId: string, account: string): number {
  const g = wallet(ctx).aggregate({ group: "account", op: "sum", field: "amount_cents", filter: `issuer = ${q(issuerId)} && account = ${q(account)} && cancelled = false` }).groups as any[];
  return Number(g[0]?.value ?? 0);
}
