// Telling people of a page by mail: those who asked for it (`_pages_mail`), who may read the page, never the one
// who did it — at once, or in the day's letter (`_pages_mail_queue`, sent by jobs/digests.ts). Queued from the
// request (queues/mail.ts), so a slow relay is not the caller's wait.
import { mayRead, type Page } from "./core.ts";
import messages from "./messages.json";

type Words = Record<string, Record<string, string>>;

/** How somebody hears of pages by email: not at all, right away, or in one letter a day. */
export const MODES = ["off", "now", "daily"];

/** A message in a language, its `{name}`s filled in; English when the language has none. */
export function tr(lang: string, key: string, vars: Record<string, string> = {}): string {
  const by = (messages as Words)[key] ?? {};
  const text = by[lang] ?? by.en ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}

/** What a mail says: its one line (the day's letter lists it by), what is under it, and where to read it. */
export interface Tidings {
  page: string;
  /** The message key and its values, for the subject. */
  subject: { key: string; vars: Record<string, string> };
  /** Words under the subject, as written: a changelog, a note. */
  more?: string;
  /** How the subject leads into them: "." (a publish), ":" (a note). */
  lead?: "." | ":";
  /** The whole link to the page, made in the request (its host). */
  link: string;
}

/** A person's name as shown, from their record. */
export function nameOf(ctx: any, collection: string, id: string): string {
  try {
    const r = ctx.collection(collection).getOne(id);
    return String(r.name || r.username || String(r.email ?? "").split("@")[0] || "Somebody");
  } catch {
    return "Somebody";
  }
}

/** Queued: who is told is worked out when the mail goes. */
export function tell(ctx: any, people: string[], tidings: Tidings) {
  const others = [...new Set(people)].filter((p) => p && p !== ctx.auth.id);
  if (!others.length) return;
  ctx.queue("pages/mail").add({ people: others, tidings });
}

/** Somebody's address, from their record; "" when they have none. */
function addressOf(ctx: any, collection: string, id: string): string {
  try {
    return String(ctx.collection(collection).getOne(id).email ?? "").trim();
  } catch {
    return "";
  }
}

const preference = (ctx: any, person: string) =>
  ctx.collection("_pages_mail").list({ filter: `user = "${person.replace(/"/g, "")}"`, perPage: 1 }).items[0];

/** Run by the queue: each person who asked, as they asked, if they may read the page. Says how many were mailed
 *  now and kept for the day's letter; the rest asked for no mail, or may not read it. */
export function send(ctx: any, people: string[], tidings: Tidings, page: Page): { mailed: number; daily: number; not: number } {
  const out = { mailed: 0, daily: 0, not: people.length };
  if (!ctx.mailReady()) return out;
  for (const person of people) {
    const pref = preference(ctx, person);
    const mode = pref?.mode ?? "off";
    if (mode === "off") continue;
    const collection = String(pref.collection ?? "");
    const lang = String(pref.lang || "en");
    // Read as they would read it: a page they may not see is no news to them.
    const them = { ...ctx, auth: { id: person, collection, superuser: false }, rule: (r: string) => ctx.rule(r, { id: person, collection }) };
    if (!mayRead(them, page)) continue;
    const subject = tr(lang, tidings.subject.key, tidings.subject.vars);
    if (mode === "daily") {
      ctx.collection("_pages_mail_queue").create({ user: person, page: tidings.page, line: subject, link: tidings.link });
      out.daily++;
      out.not--;
      continue;
    }
    const to = addressOf(ctx, collection, person);
    if (!to) continue;
    const lead = tidings.lead ?? ".";
    const body = tidings.more ? `${subject}${lead}\n\n${tidings.more}` : `${subject}${lead}`;
    ctx.mail({ to, subject, text: `${body}\n\n${tr(lang, "pages.mail-open")}\n${tidings.link}\n\n${tr(lang, "pages.mail-footer")}\n` });
    out.mailed++;
    out.not--;
  }
  return out;
}

/** The day's letter: to each who asked for one, what is waiting, a line and a link each. Says what was done. */
export function digests(ctx: any): string {
  if (!ctx.mailReady()) return "mail is not set up";
  const waiting = ctx.collection("_pages_mail_queue");
  const rows: any[] = [];
  for (let page = 1; ; page++) {
    const got = waiting.list({ sort: "user,created_at", page, perPage: 500 });
    rows.push(...got.items);
    if (rows.length >= got.totalItems || !got.items.length) break;
  }
  const by = new Map<string, any[]>();
  for (const r of rows) by.set(r.user, [...(by.get(r.user) ?? []), r]);
  let sent = 0;
  for (const [person, items] of by) {
    const pref = preference(ctx, person);
    // Changed their mind since: nothing is sent.
    if (pref?.mode !== "daily") continue;
    const lang = String(pref.lang || "en");
    const to = addressOf(ctx, String(pref.collection ?? ""), person);
    if (!to) continue;
    const lines = items.map((i) => `- ${i.line}\n  ${i.link}\n`).join("");
    const text = `${tr(lang, "pages.mail-digest-intro")}\n\n${lines}\n${tr(lang, "pages.mail-footer")}\n`;
    if (ctx.mail({ to, subject: tr(lang, "pages.mail-digest", { n: String(items.length) }), text })) sent++;
  }
  for (const r of rows) waiting.delete(r.id);
  return `${sent} page digests sent`;
}
