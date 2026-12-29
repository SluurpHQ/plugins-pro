// Payment reminders: counted and dated on the invoice, and emailed to its payers when mail is set up.
import { addDays, currencyOf, invoices, issuer, money, payersOf, rows, settings, today, tr } from "./core.ts";

/** `2026-09-28` as `28/09/2026`: how a date reads in a letter. */
const letterDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

/** The reminder for one invoice, in `lang`. */
export function reminderLetter(lang: string, v: { issuer: string; number: string; due: string; amount: string; iban: string; reference: string; link: string }) {
  const vars = { ...v, due: letterDate(v.due) };
  const t = (key: string) => tr(lang, key, vars);
  let body = t("billing.reminder-body");
  if (v.iban) body += `\n\n${t(v.reference ? "billing.reminder-pay-ref" : "billing.reminder-pay")}`;
  if (v.link) body += `\n\n${t("billing.reminder-link")}`;
  body += `\n\n${t("billing.reminder-paid")}\n\n${v.issuer}\n`;
  return { subject: t("billing.reminder-subject"), text: body };
}

/** Count and date a reminder on the invoice, and email each of its payers who has an address: how many. */
export function sendReminder(ctx: any, inv: any): number {
  invoices(ctx).update(inv.id, { reminders: Number(inv.reminders ?? 0) + 1, reminded: today(ctx) });
  if (!ctx.mailReady()) return 0;
  const s = settings(ctx);
  const iss = issuer(ctx, inv.issuer);
  const owed = Number(inv.total_cents) + Number(inv.previous_cents ?? 0) - Number(inv.paid_cents ?? 0);
  const link = s.reminders.link.trim() ? ctx.link(s.reminders.link.replace("{id}", inv.id)) : "";
  const fallback = s.reminders.language.trim() || ctx.lang || "en";
  let sent = 0;
  for (const payer of payersOf(ctx, inv.account)) {
    let person: any;
    try {
      person = ctx.collection(s.accounts.collection).getOne(payer);
    } catch {
      continue;
    }
    const to = String(person?.email ?? "");
    if (!to.includes("@")) continue;
    const lang = ["en", "fr", "ro", "de"].includes(person.language) ? person.language : fallback;
    const letter = reminderLetter(lang, {
      issuer: String(iss.name ?? ""), number: String(inv.number), due: String(inv.due), amount: money(lang, currencyOf(s), owed),
      iban: String(iss.iban ?? ""), reference: String(inv.reference ?? ""), link,
    });
    try {
      ctx.mail({ to, ...letter });
      sent++;
    } catch (e) {
      console.warn(`billing reminder for ${inv.id} not sent to ${to}: ${e}`);
    }
  }
  return sent;
}

/** Which unpaid invoices are due a reminder today, as the settings say. */
export function dueForReminder(r: ReturnType<typeof settings>["reminders"], inv: any, day: string): boolean {
  if (r.after_days <= 0 || Number(inv.reminders ?? 0) >= Math.max(1, r.max)) return false;
  const next = inv.reminded ? addDays(inv.reminded, Math.max(1, r.every_days)) : addDays(inv.due, r.after_days);
  return next <= day;
}

/** Every unpaid invoice due a reminder gets it. What was done, in a line for the jobs page. */
export function sendDueReminders(ctx: any): string {
  const s = settings(ctx);
  if (s.reminders.after_days <= 0) return "reminders are off";
  const day = today(ctx);
  let [count, letters] = [0, 0];
  for (const inv of rows(invoices(ctx), `cancelled = false && paid_cents < total_cents && due < "${day}"`, "due")) {
    if (!dueForReminder(s.reminders, inv, day)) continue;
    letters += sendReminder(ctx, inv);
    count++;
  }
  return `${count} invoices reminded, ${letters} emails sent`;
}
