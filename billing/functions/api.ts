// The Billing API, as /api/billing has it: Sluurp forwards its addresses here.
import {
  addDays, anyOf, bad, balances, both, charges, countDays, currencyOf, day, digits, epcPayload, invoiceJson, invoiceRow, invoices, issuer, issuerData, issuers, items,
  leadOf, manager, maySee, missing, months, MOST, moneyIn, mustManage, numberOf, one, payersOf, payments, publicIssuer, q, referenceKind, referenceOf, rows, schemes, schoolYearStart, scope,
  SECRET, settings, settle, signedIn, status, subscriptions, today, tr, UNITS, visible, wallet, walletBalance,
} from "../server/core.ts";
import { sendReminder } from "../server/reminders.ts";

export const rule = "";
export const runAs = "system";

const amount = (quantity: number, unit: number) => Math.round(quantity * unit);
const num = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);
const str = (v: unknown) => (v == null ? "" : String(v));

/** Issuers as everybody sees them; whether each takes payments online; for a manager, whether it has a key. */
function issuerList(ctx: any, manage: boolean) {
  return rows(issuers(ctx), "", "created_at").map((r) => {
    const d = issuerData(r);
    const hasKey = typeof d.provider_key === "string" && !!d.provider_key;
    const out: any = publicIssuer(d);
    out.online = hasKey && !!d.provider;
    if (manage) out.has_key = hasKey;
    return out;
  });
}

function item(ctx: any, id: string) {
  const it = id ? one(items(ctx), `id = ${q(id)}`) : undefined;
  if (!it) throw missing(ctx, id);
  return it;
}

const itemJson = (it: any) => ({ ...it, deductible: it.deductible ? 1 : 0, reservable: it.reservable ? 1 : 0, active: it.active ? 1 : 0 });

/** What a subscription bills over a period: `[key, quantity, detail, date]`, the key keeping a run from billing the
 * same stretch twice. */
function dueFrom(sub: any, unit: string, from: string, to: string, closed: Set<string>): [string, number, string, string][] {
  const start = sub.start > from ? sub.start : from;
  const end = !sub.end_date ? to : sub.end_date < to ? sub.end_date : to;
  if (start > end) return [];
  const qty = num(sub.quantity, 1);
  const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  if (unit === "day") {
    const days = countDays(start, end, str(sub.weekdays), closed);
    if (!days.length) return [];
    const detail = days.length <= 6 ? days.map(short).join(", ") : `${short(start)} → ${short(end)}`;
    return [[`${start}..${end}`, days.length * qty, detail, end]];
  }
  if (unit === "month") {
    return months(start, end).filter((m) => m >= from.slice(0, 7) && m.slice(0, 7) >= start.slice(0, 7)).map((m) => [m.slice(0, 7), qty, `${m.slice(5, 7)}/${m.slice(0, 4)}`, m]);
  }
  if (unit === "year") return [[str(sub.start).slice(0, 10), qty, "", start]];
  return [[start, qty, "", start]];
}

/** A payment recorded by hand (cash, a transfer), in parts: the oldest invoices first when none is named. */
function record(ctx: any, b: any): string[] {
  const cents = num(b.amount_cents, 0);
  if (cents <= 0 || cents > MOST) throw bad(ctx, "billing.amount-range", { most: moneyIn(ctx, MOST) });
  let issuerId = str(b.issuer), account = str(b.account);
  if (b.invoice) {
    const inv = invoiceRow(ctx, str(b.invoice));
    (issuerId = inv.issuer), (account = inv.account);
  }
  issuer(ctx, issuerId);
  if (!account) throw bad(ctx, "billing.for-whom");
  const on = b.date ? day(ctx, b.date) : today(ctx);
  const purpose = b.purpose === "wallet" ? "wallet" : "invoice";
  let parts: [string, number][] = [[str(b.invoice), cents]];
  if (purpose !== "wallet" && !b.invoice) {
    parts = [];
    let left = cents;
    for (const inv of rows(invoices(ctx), `issuer = ${q(issuerId)} && account = ${q(account)} && cancelled = false`, "date,seq")) {
      if (left <= 0) break;
      const owed = Number(inv.total_cents) - Number(inv.paid_cents ?? 0);
      if (owed <= 0) continue;
      const part = Math.min(owed, left);
      parts.push([inv.id, part]);
      left -= part;
    }
    if (left > 0) parts.push(["", left]);
  }
  const by = signedIn(ctx);
  return ctx.transaction(() =>
    parts.map(([invoice, part]) => settle(ctx, { issuer: issuerId, account, invoice, amount_cents: part, date: on, method: str(b.method) || "bank", reference: str(b.reference), purpose, by }).id),
  );
}

export default router()
  // A provider's call at the address issuers were once given (`/api/billing/webhook/stripe/<issuer>`): the payments plugin's.
  .post("/webhook/:provider/:issuer", (ctx: any) =>
    ctx.plugins.call("payments", "webhook", { provider: str(ctx.params.provider), payee: str(ctx.params.issuer), raw: str(ctx.rawBody), headers: ctx.request.headers ?? {} }))
  .get("/", (ctx: any) => {
    signedIn(ctx);
    const manage = manager(ctx);
    const s = settings(ctx);
    // The references invoices may be paid by: the creditor reference, none, and what plugins add (Belgium's).
    const references = [{ name: "rf", label: "Creditor reference (RF, ISO 11649)" }, { name: "none", label: "None" }, ...schemes(ctx).map((x) => ({ name: x.meta.name, label: x.meta.label ?? x.meta.name }))];
    return { manage, settings: manage ? s : null, issuers: issuerList(ctx, manage), currency: currencyOf(s), reference: referenceKind(ctx), references };
  })
  .put("/", (ctx: any) => {
    mustManage(ctx);
    const body = ctx.body ?? {};
    if (str(body.manage).trim()) {
      const wrong = ctx.ruleError(body.manage);
      if (wrong) throw bad(ctx, "billing.manage-rule", { error: wrong });
    }
    ctx.setSetting("billing", JSON.stringify(body));
    return body;
  })
  .put("/issuers/:id", (ctx: any) => {
    mustManage(ctx);
    const id = ctx.params.id === "new" ? ctx.newId() : String(ctx.params.id);
    const row = one(issuers(ctx), `id = ${q(id)}`);
    const data: any = row ? issuerData(row) : {};
    delete data.id;
    for (const [k, v] of Object.entries(ctx.body ?? {})) {
      if (["id", "online", "has_key"].includes(k)) continue;
      // A key left empty in the form is the key kept, not the key removed.
      if (SECRET.includes(k) && v !== null && !(typeof v === "string" && v)) continue;
      data[k] = v;
    }
    if (!str(data.name).trim()) throw bad(ctx, "billing.issuer-name");
    if (!["", "stripe", "mollie"].includes(str(data.provider))) throw bad(ctx, "billing.provider");
    // Each issuer's references start with a digit of its own, so no two issuers' invoices are paid by the same one.
    const taken = rows(issuers(ctx), `id != ${q(id)}`, "created_at").map((r) => Number(issuerData(r).lead)).filter(Boolean);
    const asked = Number(data.lead);
    let lead: number;
    if (Number.isInteger(asked) && asked >= 1 && asked <= 9) {
      if (taken.includes(asked)) throw bad(ctx, "billing.lead-taken", { lead: String(asked) });
      lead = asked;
    } else {
      const free = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !taken.includes(n));
      if (!free) throw bad(ctx, "billing.too-many-issuers");
      lead = free;
    }
    data.lead = lead;
    if (row) issuers(ctx).update(id, { data });
    else issuers(ctx).create({ id, data });
    return publicIssuer(issuer(ctx, id));
  })
  .delete("/issuers/:id", (ctx: any) => {
    mustManage(ctx);
    const id = String(ctx.params.id);
    if (one(invoices(ctx), `issuer = ${q(id)}`)) throw bad(ctx, "billing.issuer-has-invoices");
    ctx.transaction(() => {
      for (const it of rows(items(ctx), `issuer = ${q(id)}`, "id")) items(ctx).delete(it.id);
      if (one(issuers(ctx), `id = ${q(id)}`)) issuers(ctx).delete(id);
    });
    return { deleted: id };
  })
  .get("/items", (ctx: any) => {
    signedIn(ctx);
    const filter = manager(ctx) ? "" : "active = true && reservable = true";
    return { items: rows(items(ctx), filter, "issuer,section,code,label").map(itemJson) };
  })
  .put("/items/:id", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    issuer(ctx, str(b.issuer));
    if (!str(b.label).trim()) throw bad(ctx, "billing.item-name");
    const unit = str(b.unit) || "each";
    if (!UNITS.includes(unit)) throw bad(ctx, "billing.unit", { units: UNITS.join(", ") });
    const price = num(b.price_cents, NaN);
    if (!(price >= 0 && price <= MOST)) throw bad(ctx, "billing.price-range", { most: moneyIn(ctx, MOST) });
    const id = ctx.params.id === "new" ? ctx.newId() : String(ctx.params.id);
    const data = {
      issuer: b.issuer, code: str(b.code).trim(), label: str(b.label).trim(), section: str(b.section).trim(), unit, price_cents: price,
      deductible: b.deductible === true, reservable: b.reservable === true, active: b.active !== false,
    };
    const made = one(items(ctx), `id = ${q(id)}`) ? items(ctx).update(id, data) : items(ctx).create({ id, ...data });
    return itemJson(made);
  })
  // Charges keep their own label and price: an item that was used is only put away, so its history reads the same.
  .delete("/items/:id", (ctx: any) => {
    mustManage(ctx);
    const id = String(ctx.params.id);
    const used = !!one(charges(ctx), `item = ${q(id)}`);
    ctx.transaction(() => {
      for (const s of rows(subscriptions(ctx), `item = ${q(id)}`, "id")) subscriptions(ctx).delete(s.id);
      if (used) items(ctx).update(id, { active: false });
      else if (one(items(ctx), `id = ${q(id)}`)) items(ctx).delete(id);
    });
    return { deleted: id, kept: used };
  })
  .get("/subscriptions", (ctx: any) => {
    const subs = rows(subscriptions(ctx), scope(ctx, str(ctx.query.account)), "start");
    const its = new Map(rows(items(ctx), anyOf("id", [...new Set(subs.map((s) => s.item))]), "id").map((i) => [i.id, i]));
    return {
      subscriptions: subs.filter((s) => its.has(s.item)).map((s) => {
        const i = its.get(s.item);
        return { ...s, label: i.label, unit: i.unit, price_cents: i.price_cents, issuer: i.issuer, section: i.section };
      }),
    };
  })
  .put("/subscriptions/:id", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const it = item(ctx, str(b.item));
    const start = day(ctx, b.start);
    const end = b.end ? day(ctx, b.end) : "";
    if (end && end < start) throw bad(ctx, "billing.ends-before");
    const weekdays = str(b.weekdays).replace(/[^1-7]/g, "");
    if (it.unit === "day" && !weekdays) throw bad(ctx, "billing.weekdays");
    const quantity = num(b.quantity, 1);
    if (!(quantity >= 0 && quantity <= 1000)) throw bad(ctx, "billing.quantity");
    const accounts: string[] = [...(Array.isArray(b.accounts) ? b.accounts.map(String) : []), ...(b.account ? [String(b.account)] : [])];
    if (!accounts.length) throw bad(ctx, "billing.for-whom");
    const ids = ctx.transaction(() =>
      accounts.map((account, n) => {
        const sid = ctx.params.id === "new" || n > 0 ? ctx.newId() : String(ctx.params.id);
        const data = { account, item: b.item, weekdays, quantity, start, end_date: end };
        if (one(subscriptions(ctx), `id = ${q(sid)}`)) subscriptions(ctx).update(sid, data);
        else subscriptions(ctx).create({ id: sid, ...data });
        return sid;
      }),
    );
    return { ids };
  })
  .delete("/subscriptions/:id", (ctx: any) => {
    mustManage(ctx);
    const id = String(ctx.params.id);
    if (one(subscriptions(ctx), `id = ${q(id)}`)) subscriptions(ctx).delete(id);
    return { deleted: id };
  })
  .get("/charges", (ctx: any) => {
    const filter = both(scope(ctx, str(ctx.query.account)), ctx.query.status === "open" ? `invoice = ""` : "");
    return { charges: rows(charges(ctx), filter, "-date,-created_at", 2000).map((c) => ({ ...c, created_by: c.by })) };
  })
  .post("/charges", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const it = b.item ? item(ctx, str(b.item)) : null;
    const issuerId = it ? it.issuer : str(b.issuer);
    issuer(ctx, issuerId);
    const pick = (given: unknown, key: string) => (given != null ? String(given) : it ? str(it[key]) : "");
    const label = pick(b.label, "label");
    if (!label.trim()) throw bad(ctx, "billing.what-for");
    const quantity = num(b.quantity, 1);
    const unit = typeof b.unit_cents === "number" ? b.unit_cents : it ? Number(it.price_cents ?? 0) : 0;
    const total = amount(quantity, unit);
    if (Math.abs(total) > MOST || Math.abs(quantity) > 1000) throw bad(ctx, "billing.line-too-big");
    const accounts: string[] = Array.isArray(b.accounts) ? b.accounts.map(String) : [];
    if (!accounts.length) throw bad(ctx, "billing.for-whom");
    const on = b.date ? day(ctx, b.date) : today(ctx);
    const by = signedIn(ctx);
    ctx.transaction(() => {
      for (const account of accounts) {
        charges(ctx).create({
          issuer: issuerId, account, item: str(b.item), subscription: "", period: "", code: pick(b.code, "code"), label: label.trim(), detail: str(b.detail).trim(),
          section: pick(b.section, "section"), quantity, unit_cents: unit, amount_cents: total, date: on, invoice: "", by,
        });
      }
    });
    return { charged: accounts.length, amount_cents: total };
  })
  .delete("/charges/:id", (ctx: any) => {
    mustManage(ctx);
    const c = one(charges(ctx), `id = ${q(ctx.params.id)} && invoice = ""`);
    if (!c) throw bad(ctx, "billing.on-invoice");
    charges(ctx).delete(c.id);
    return { deleted: c.id };
  })
  // An invoice run: subscriptions become charges over the period (each stretch once), and what is open becomes an
  // invoice per account, or per family when the issuer bills families.
  .post("/run", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const iss = issuer(ctx, str(b.issuer));
    const from = day(ctx, b.from), to = day(ctx, b.to);
    if (from > to) throw bad(ctx, "billing.period-backwards");
    const on = b.date ? day(ctx, b.date) : today(ctx);
    const due = addDays(on, Math.min(365, Math.max(0, num(iss.due_days, 15))));
    const closed = new Set<string>((Array.isArray(b.closed) ? b.closed : []).map((d: unknown) => day(ctx, d)));
    const kind = referenceKind(ctx);
    const only = new Set<string>(Array.isArray(b.accounts) ? b.accounts.map(String) : []);
    const by = signedIn(ctx);

    const its = new Map(rows(items(ctx), `issuer = ${q(iss.id)} && active = true`, "id").map((i) => [i.id, i]));
    const subs = its.size ? rows(subscriptions(ctx), both(anyOf("item", [...its.keys()]), `start <= ${q(to)}`, `end_date = "" || end_date >= ${q(from)}`), "start") : [];
    const billed = new Set(rows(charges(ctx), `issuer = ${q(iss.id)} && subscription != ""`, "id").map((c) => `${c.subscription}|${c.period}`));
    const fresh: any[] = [];
    for (const sub of subs) {
      if (only.size && !only.has(sub.account)) continue;
      const it = its.get(sub.item);
      for (const [period, qty, detail, onDate] of dueFrom(sub, it.unit, from, to, closed)) {
        // A year is billed once for the subscription, whatever the run.
        const key = it.unit === "year" ? `${sub.id}|year` : `${sub.id}|${period}`;
        if (billed.has(key) || qty <= 0) continue;
        const unitCents = Number(it.price_cents ?? 0);
        fresh.push({
          id: ctx.newId(), account: sub.account, item: sub.item, subscription: sub.id, period: it.unit === "year" ? "year" : period, code: it.code ?? "", label: it.label,
          detail, section: it.section ?? "", quantity: qty, unit_cents: unitCents, amount_cents: amount(qty, unitCents), date: onDate < to ? onDate : to,
        });
      }
    }
    // What is open: charges not invoiced, dated up to the end.
    const open = rows(charges(ctx), `issuer = ${q(iss.id)} && invoice = "" && date <= ${q(to)}`, "date").filter((c) => !only.size || only.has(c.account));
    // One invoice per account, or — billing families — one for the children who share the same payers.
    const familyOf = new Map<string, string>();
    if (iss.group === "family") {
      for (const account of new Set([...open, ...fresh].map((c) => c.account))) {
        const payers = payersOf(ctx, account).sort();
        familyOf.set(account, payers.length ? payers.join(",") : account);
      }
    }
    const byAccount = new Map<string, any[]>();
    for (const c of [...open, ...fresh]) {
      const key = familyOf.get(c.account) ?? c.account;
      byAccount.set(key, [...(byAccount.get(key) ?? []), c]);
    }
    const year = Number(on.slice(0, 4));
    let seq = Number(invoices(ctx).list({ filter: `issuer = ${q(iss.id)} && year = ${year}`, sort: "-seq", perPage: 1, skipTotal: true }).items[0]?.seq ?? 0);
    const owing = balances(ctx, iss.id);
    const made: any[] = [];
    const writes: (() => void)[] = [];
    for (const c of fresh) writes.push(() => charges(ctx).create({ ...c, issuer: iss.id, invoice: "", by }));
    for (const key of [...byAccount.keys()].sort()) {
      const lines = byAccount.get(key)!;
      if (!lines.length) continue;
      const total = lines.reduce((n, c) => n + Number(c.amount_cents ?? 0), 0);
      const children = [...new Set(lines.map((c) => c.account))].sort();
      const account = children[0];
      const accounts = children.length > 1 ? children.join(",") : "";
      seq += 1;
      const id = ctx.newId();
      const number = numberOf(str(iss.number_format), year, seq);
      const reference = referenceOf(ctx, kind, leadOf(iss), year, seq);
      const previous = children.reduce((n, a) => n + (owing.get(`${iss.id}|${a}`) ?? 0), 0);
      made.push({ id, number, account, accounts, total_cents: total, previous_cents: previous, reference, lines: lines.length });
      const s = seq;
      writes.push(() => {
        invoices(ctx).create({
          id, issuer: iss.id, number, seq: s, year, account, accounts, date: on, due, period_from: from, period_to: to, title: str(b.title).trim(),
          total_cents: total, previous_cents: previous, reference, paid_cents: 0, cancelled: false, reminders: 0, reminded: "",
        });
        for (const c of lines) charges(ctx).update(c.id, { invoice: id });
      });
    }
    if (!b.dry) ctx.transaction(() => writes.forEach((w) => w()));
    return { dry: !!b.dry, invoices: made, total_cents: made.reduce((n, m) => n + m.total_cents, 0), charges_made: fresh.length };
  })
  .get("/invoices", (ctx: any) => {
    const account = str(ctx.query.account);
    // A family's invoice is under its first child; any child finds it.
    let filter = scope(ctx, account);
    if (account) filter = `account = ${q(account)} || accounts ~ ${q(account)}`;
    if (ctx.query.issuer) filter = both(filter, `issuer = ${q(ctx.query.issuer)}`);
    const d = today(ctx);
    const want = str(ctx.query.status);
    // Asked of SQL by what the status means where it can be: paid, cancelled, owed past or before its due date.
    const owed = "cancelled = false && paid_cents < total_cents";
    const by: Record<string, string> = { cancelled: "cancelled = true", paid: "cancelled = false && paid_cents >= total_cents", overdue: `${owed} && due < ${q(d)}`, open: `${owed} && due >= ${q(d)}`, unpaid: owed };
    if (want && by[want]) filter = both(filter, by[want]);
    let list = rows(invoices(ctx), filter, "-date,-seq", 2000).map((i) => invoiceJson(i, d));
    if (account) list = list.filter((i) => i.account === account || `,${i.accounts},`.includes(`,${account},`));
    return { invoices: list };
  })
  .get("/invoices/:id", (ctx: any) => whole(ctx, String(ctx.params.id)))
  .get("/invoices/:id/ubl", (ctx: any) => einvoice(ctx, String(ctx.params.id), "peppol"))
  .get("/invoices/:id/einvoice/:format", (ctx: any) => einvoice(ctx, String(ctx.params.id), String(ctx.params.format)))
  // Its charges are open again, to be invoiced by the next run, or deleted if they were the mistake.
  .post("/invoices/:id/cancel", (ctx: any) => {
    mustManage(ctx);
    const inv = invoiceRow(ctx, String(ctx.params.id));
    if (Number(inv.paid_cents ?? 0) > 0) throw bad(ctx, "billing.paid-some");
    ctx.transaction(() => {
      invoices(ctx).update(inv.id, { cancelled: true });
      for (const c of rows(charges(ctx), `invoice = ${q(inv.id)}`, "id")) charges(ctx).update(c.id, { invoice: "" });
    });
    return { cancelled: inv.id };
  })
  .post("/invoices/:id/remind", (ctx: any) => {
    mustManage(ctx);
    const inv = invoiceRow(ctx, String(ctx.params.id));
    if (!["open", "overdue"].includes(status(inv, today(ctx)))) throw bad(ctx, "billing.nothing-owed");
    const sent = sendReminder(ctx, inv);
    return { reminders: Number(inv.reminders ?? 0) + 1, payers: payersOf(ctx, inv.account), sent };
  })
  .get("/payments", (ctx: any) => ({ payments: rows(payments(ctx), scope(ctx, str(ctx.query.account)), "-date,-created_at", 2000).map((p) => ({ ...p, status: "paid", created_by: p.by })) }))
  .post("/payments", (ctx: any) => {
    mustManage(ctx);
    return { ids: record(ctx, ctx.body ?? {}) };
  })
  // A bank statement's transfers, matched to invoices by their references; what does not match is answered.
  .post("/payments/match", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const open = rows(invoices(ctx), both(`cancelled = false && reference != ""`, b.issuer ? `issuer = ${q(b.issuer)}` : ""), "id");
    const byRef = new Map(open.map((i) => [digits(i.reference), i]));
    const matched: any[] = [], unmatched: any[] = [];
    for (const line of Array.isArray(b.lines) ? b.lines : []) {
      const d = digits(str(line.communication));
      const inv = d.length >= 8 ? byRef.get(d) : undefined;
      const cents = num(line.amount_cents, 0);
      const seen = !!inv && !!one(payments(ctx), `invoice = ${q(inv.id)} && amount_cents = ${cents} && date = ${q(str(line.date))} && method = "bank"`);
      if (inv && cents > 0 && !seen) {
        if (!b.dry) record(ctx, { invoice: inv.id, amount_cents: cents, date: line.date, method: "bank", reference: `${str(line.name)} ${str(line.communication)}`.trim(), purpose: "invoice" });
        matched.push({ invoice: inv.id, number: inv.number, amount_cents: cents });
      } else {
        unmatched.push({ communication: line.communication, amount_cents: cents, date: line.date, name: line.name, why: tr(ctx.lang, seen ? "billing.match-seen" : "billing.match-none") });
      }
    }
    return { matched, unmatched, dry: !!b.dry };
  })
  .delete("/payments/:id", (ctx: any) => {
    mustManage(ctx);
    const p = one(payments(ctx), `id = ${q(ctx.params.id)}`);
    if (!p) throw missing(ctx, String(ctx.params.id));
    if (p.provider) throw bad(ctx, "billing.paid-online");
    ctx.transaction(() => {
      if (p.invoice) {
        const inv = one(invoices(ctx), `id = ${q(p.invoice)}`);
        if (inv) invoices(ctx).update(inv.id, { paid_cents: Number(inv.paid_cents ?? 0) - Number(p.amount_cents) });
      }
      if (p.purpose === "wallet") for (const w of rows(wallet(ctx), `reference = ${q(p.id)}`, "id")) wallet(ctx).update(w.id, { cancelled: true });
      payments(ctx).delete(p.id);
    });
    return { deleted: p.id };
  })
  // Back from the provider's page: its standing, asked again.
  .post("/payments/:id/check", (ctx: any) => {
    const p = ctx.plugins.call("payments", "get", { id: String(ctx.params.id) });
    if (!p) throw missing(ctx, String(ctx.params.id));
    let ref: any = {};
    try {
      ref = JSON.parse(p.ref || "{}");
    } catch {}
    maySee(ctx, ref.account || p.account);
    return { status: ctx.plugins.call("payments", "confirm", { id: p.id }) };
  })
  // Pay an invoice's balance, or top up a wallet, online: the provider's page to send the payer to.
  .post("/pay", (ctx: any) => {
    signedIn(ctx);
    const b = ctx.body ?? {};
    let iss: any, account: string, invoice = "", cents: number, purpose: string, what: string;
    if (b.invoice) {
      const inv = invoiceRow(ctx, str(b.invoice));
      const left = Number(inv.total_cents) - Number(inv.paid_cents ?? 0);
      if (inv.cancelled || left <= 0) throw bad(ctx, "billing.nothing-left");
      iss = issuer(ctx, inv.issuer);
      (account = inv.account), (invoice = inv.id), (cents = left), (purpose = "invoice");
      what = `${iss.name} ${inv.number}`;
    } else {
      maySee(ctx, str(b.account));
      cents = num(b.amount_cents, 0);
      if (!(cents >= 100 && cents <= 100_000)) throw bad(ctx, "billing.topup-range", { least: moneyIn(ctx, 100), most: moneyIn(ctx, 100_000) });
      iss = issuer(ctx, str(b.issuer));
      (account = str(b.account)), (purpose = "wallet");
      what = `${iss.name} — ${tr(ctx.lang, "billing.wallet")}`;
    }
    const started = ctx.plugins.call("payments", "start", { payee: iss.id, cents, what, back: str(b.back), ref: JSON.stringify({ purpose, account, invoice, issuer: iss.id }) });
    return { id: started.id, url: started.url };
  })
  // Every account the caller sees, with what it owes and holds: summed in SQL, put together here.
  .get("/accounts", (ctx: any) => {
    const seen = visible(ctx);
    const d = today(ctx);
    const out = new Map<string, any>();
    const entry = (a: string) => {
      if (!out.has(a)) out.set(a, { account: a, owed: {}, wallet: {}, open: 0, overdue: 0 });
      return out.get(a);
    };
    const mine = (a: string) => !seen || seen.has(a);
    for (const [key, cents] of balances(ctx)) {
      const [iss, account] = key.split("|");
      if (mine(account)) entry(account).owed[iss] = cents;
    }
    for (const g of wallet(ctx).aggregate({ group: "issuer,account", op: "sum", field: "amount_cents", filter: "cancelled = false" }).groups as any[]) {
      if (mine(g.key[1])) entry(g.key[1]).wallet[g.key[0]] = Number(g.value ?? 0);
    }
    const owed = "cancelled = false && paid_cents < total_cents";
    for (const [k, f] of [["overdue", `${owed} && due < ${q(d)}`], ["open", `${owed} && due >= ${q(d)}`]]) {
      for (const g of invoices(ctx).aggregate({ group: "account", op: "count", filter: f }).groups as any[]) if (mine(g.key[0])) entry(g.key[0])[k] = Number(g.value);
    }
    if (seen) for (const a of seen) entry(a);
    return { accounts: [...out.keys()].sort().map((k) => out.get(k)) };
  })
  .get("/wallet/:account", (ctx: any) => {
    const account = String(ctx.params.account);
    maySee(ctx, account);
    const entries = rows(wallet(ctx), `account = ${q(account)}`, "-date,-created_at", 500).map((e) => ({ ...e, cancelled: e.cancelled ? 1 : 0 }));
    const balance: Record<string, number> = {};
    for (const g of wallet(ctx).aggregate({ group: "issuer", op: "sum", field: "amount_cents", filter: `account = ${q(account)} && cancelled = false` }).groups as any[]) balance[g.key[0]] = Number(g.value);
    return { entries, balance };
  })
  // A correction by hand: money put in at the desk, taken out, given back.
  .post("/wallet/:account", (ctx: any) => {
    mustManage(ctx);
    const b = ctx.body ?? {};
    const account = String(ctx.params.account);
    issuer(ctx, str(b.issuer));
    const cents = num(b.amount_cents, 0);
    if (cents === 0 || Math.abs(cents) > MOST) throw bad(ctx, "billing.amount-range", { most: moneyIn(ctx, MOST) });
    wallet(ctx).create({ issuer: b.issuer, account, amount_cents: cents, kind: "adjust", label: str(b.label).trim(), item: "", date: today(ctx), reference: "", cancelled: false });
    return { balance: walletBalance(ctx, str(b.issuer), account) };
  })
  // Reserve something for days, paid from the wallet at once: a hot meal; refused if the wallet has not enough.
  .post("/reservations", (ctx: any) => {
    const b = ctx.body ?? {};
    const account = str(b.account);
    maySee(ctx, account);
    const it = item(ctx, str(b.item));
    if (!it.reservable || !it.active) throw bad(ctx, "billing.not-reservable");
    const d = today(ctx);
    const want: string[] = [];
    for (const raw of Array.isArray(b.dates) ? b.dates : []) {
      const on = day(ctx, raw);
      // Until the eve: a day is reserved, or cancelled, before it begins.
      if (on <= d) throw bad(ctx, "billing.too-late", { date: on });
      if (!want.includes(on)) want.push(on);
    }
    const taken = new Set(rows(wallet(ctx), `account = ${q(account)} && item = ${q(it.id)} && kind = "reserve" && cancelled = false`, "date").map((r) => r.date));
    const days = want.filter((x) => !taken.has(x));
    const price = Number(it.price_cents ?? 0);
    const cost = price * days.length;
    const have = walletBalance(ctx, it.issuer, account);
    if (cost > have) throw bad(ctx, "billing.wallet-short", { have: moneyIn(ctx, have), need: moneyIn(ctx, cost) });
    ctx.transaction(() => {
      for (const on of days) wallet(ctx).create({ issuer: it.issuer, account, amount_cents: -price, kind: "reserve", label: it.label, item: it.id, date: on, reference: "", cancelled: false });
    });
    return { reserved: days, balance: have - cost };
  })
  // Cancelled before its day: the money goes back.
  .delete("/reservations/:id", (ctx: any) => {
    const e = one(wallet(ctx), `id = ${q(ctx.params.id)} && kind = "reserve"`);
    if (!e) throw missing(ctx, String(ctx.params.id));
    maySee(ctx, e.account);
    if (e.date <= today(ctx) && !manager(ctx)) throw bad(ctx, "billing.too-late", { date: e.date });
    wallet(ctx).update(e.id, { cancelled: true });
    return { cancelled: e.id, balance: walletBalance(ctx, e.issuer, e.account) };
  })
  // What was paid in a year for what may be deducted from tax, per issuer: what the yearly attestation says.
  .get("/certificates/:account/:year", (ctx: any) => {
    const account = String(ctx.params.account);
    const year = Number(ctx.params.year);
    maySee(ctx, account);
    const deductible = rows(items(ctx), "deductible = true", "id").map((i) => i.id);
    const paidUp = rows(invoices(ctx), both(`cancelled = false && paid_cents >= total_cents`, `account = ${q(account)} || accounts ~ ${q(account)}`), "id").map((i) => i.id);
    const filter = both(`account = ${q(account)} && date >= "${year}-01-01" && date <= "${year}-12-31"`, anyOf("item", deductible), anyOf("invoice", paidUp));
    const sums = charges(ctx).aggregate({ group: "issuer,label", op: "sum", field: "amount_cents", filter }).groups as any[];
    const quantities = new Map((charges(ctx).aggregate({ group: "issuer,label", op: "sum", field: "quantity", filter }).groups as any[]).map((g) => [`${g.key[0]}|${g.key[1]}`, g.value]));
    const firsts = new Map((charges(ctx).aggregate({ group: "issuer,label", op: "min", field: "date", filter }).groups as any[]).map((g) => [`${g.key[0]}|${g.key[1]}`, g.value]));
    const lasts = new Map((charges(ctx).aggregate({ group: "issuer,label", op: "max", field: "date", filter }).groups as any[]).map((g) => [`${g.key[0]}|${g.key[1]}`, g.value]));
    const by = new Map<string, any[]>();
    for (const g of sums) {
      const k = `${g.key[0]}|${g.key[1]}`;
      by.set(g.key[0], [...(by.get(g.key[0]) ?? []), { issuer: g.key[0], label: g.key[1], quantity: quantities.get(k), amount_cents: Number(g.value), first: firsts.get(k), last: lasts.get(k) }]);
    }
    const certificates = [...by.keys()].sort().map((iss) => {
      const lines = by.get(iss)!;
      return { issuer: publicIssuer(issuer(ctx, iss)), lines, total_cents: lines.reduce((n, l) => n + l.amount_cents, 0) };
    });
    return { account, year, certificates };
  });

/** An invoice whole: its lines, payments, issuer, payers, the school year so far, and how it may be paid. */
function whole(ctx: any, id: string) {
  const inv = invoiceRow(ctx, id);
  const lines = rows(charges(ctx), `invoice = ${q(id)}`, "section,date,code,label").map((c) => ({ id: c.id, account: c.account, code: c.code, label: c.label, detail: c.detail, section: c.section, quantity: c.quantity, unit_cents: c.unit_cents, amount_cents: c.amount_cents, date: c.date }));
  const paid = rows(payments(ctx), `invoice = ${q(id)}`, "date").map((p) => ({ id: p.id, amount_cents: p.amount_cents, date: p.date, method: p.method, reference: p.reference }));
  const iss = publicIssuer(issuer(ctx, inv.issuer));
  const payers = payersOf(ctx, inv.account);
  // The school year so far, as the invoice's recap says it: what was billed, and what was paid, up to now.
  const since = schoolYearStart(inv.date);
  const billed = rows(invoices(ctx), `issuer = ${q(inv.issuer)} && account = ${q(inv.account)} && cancelled = false && date >= ${q(since)} && (date < ${q(inv.date)} || (date = ${q(inv.date)} && seq <= ${Number(inv.seq)}))`, "date,seq")
    .map((i) => ({ date: i.date, number: i.number, total_cents: i.total_cents }));
  const paidByDay = (payments(ctx).aggregate({ group: "date", op: "sum", field: "amount_cents", filter: `issuer = ${q(inv.issuer)} && account = ${q(inv.account)} && purpose = "invoice" && date >= ${q(since)} && date <= ${q(today(ctx))}` }).groups as any[])
    .map((g) => ({ date: g.key[0], amount_cents: Number(g.value) }));
  const d = today(ctx);
  const shown = invoiceJson(inv, d);
  const owed = shown.total_cents + shown.previous_cents - shown.paid_cents;
  const epc = ["open", "overdue"].includes(shown.status) ? epcPayload(str(iss.name), str(iss.iban), str(iss.bic), currencyOf(settings(ctx)), owed, shown.reference) : null;
  const einvoices = formatsFor(ctx, iss).map((f) => ({ name: f.meta.name, label: f.meta.label, extension: f.meta.extension }));
  return { einvoice: einvoices.length > 0, einvoices, epc, invoice: shown, lines, payments: paid, issuer: iss, payers, year: { since, billed, paid: paidByDay } };
}

/** An issuer's country: its own, else the one its IBAN starts with. */
function issuerCountry(iss: any): string | null {
  const given = str(iss.country).trim().toUpperCase();
  if (given.length === 2) return given;
  const iban = str(iss.iban).trim().toUpperCase();
  return /^[A-Z]{2}/.test(iban) ? iban.slice(0, 2) : null;
}

/** The invoice formats the app's plugins export (`invoiceFormat`, Peppol's) for this issuer's country. */
function formatsFor(ctx: any, iss: any): { file: string; meta: any }[] {
  const country = issuerCountry(iss);
  return (ctx.exports.list("invoiceFormat") as { file: string; meta: any }[]).filter(({ meta }) =>
    typeof meta?.name === "string" && (!Array.isArray(meta.countries) || !meta.countries.length || (!!country && meta.countries.includes(country))));
}

/** The invoice in one of the app's formats, made by its plugin; only a format for the issuer's country. */
function einvoice(ctx: any, id: string, format: string) {
  const w = whole(ctx, id);
  const found = formatsFor(ctx, w.issuer).find((f) => f.meta.name === format);
  if (!found) throw new HttpError(404, `no invoice format ${format} for this issuer's country (install one with sluurp plugin add)`);
  const s = settings(ctx);
  const people = s.accounts.collection || "users";
  // A person's name as people records keep it: name, or first and family (or last) name, else the address.
  const person = (pid: string) => {
    let r: any = null;
    try {
      r = ctx.collection(people).getOne(pid);
    } catch {}
    const pick = (k: string) => str(r?.[k]);
    const parts = [pick("first_name"), pick("family_name") || pick("last_name")].filter(Boolean).join(" ");
    return { id: pid, name: pick("name") || parts || pick("email"), email: pick("email") };
  };
  const invoice = { invoice: w.invoice, lines: w.lines, issuer: w.issuer, payers: w.payers.map(person), account: person(w.invoice.account), currency: currencyOf(s), country: issuerCountry(w.issuer) ?? "" };
  const text = ctx.exports.call(found.file, "invoiceFormat", "build", [invoice]);
  if (typeof text !== "string") throw new HttpError(400, `${format}: build gave something other than text`);
  const kind = str(found.meta.contentType) || "application/octet-stream";
  const ext = (str(found.meta.extension) || "txt").replace(/^\./, "");
  const file = `${str(w.invoice.number) || "invoice"}`.replace(/[/\\"]/g, "-") + `.${ext}`;
  return { status: 200, body: text, headers: { "content-type": kind.includes("charset") ? kind : `${kind}; charset=utf-8`, "content-disposition": `attachment; filename="${file}"` } };
}
