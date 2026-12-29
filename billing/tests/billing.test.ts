// Billing, run by `sluurp test --public billing` from the plugins repository: an app with only this plugin. Each test
// sets up its own issuer, accounts and payers; names are each test's own, as the run shares one database.
import { expect, test, type Api } from "sluurp/test";

let made = 0;
const fresh = (base: string) => `${base}${Date.now().toString(36)}${made++}`;
const json = async (r: Promise<any>) => (await r).json();

/** Who pays for whom: a `custodies` collection, as billing's settings name it by default. */
let custodies: Promise<unknown> | null = null;
const payersCollection = (admin: Api) =>
  (custodies ??= admin.post("/api/collections", { data: { name: "custodies", schema: [{ name: "child", type: "text" }, { name: "custodian", type: "text" }] } }));

/** The tests' issuer: one kept from run to run (a school has nine at most, and one that billed is never deleted). */
async function issuer(admin: Api, extra: Record<string, unknown> = {}) {
  await payersCollection(admin);
  const kept = (await json(admin.get("/api/billing"))).issuers?.find((i: any) => /^(Tests committee|Committee )/.test(i.name));
  const r = await admin.put(`/api/billing/issuers/${kept?.id ?? "new"}`, { data: { name: "Tests committee", iban: "BE97 0011 5414 0049", bic: "GEBABEBB", due_days: 14, provider: "", ...extra } });
  expect(r.status).toBe(200);
  return (await r.json()).id as string;
}

test("a run bills subscriptions once and open charges, into an invoice per account with a reference", async ({ admin }) => {
  const iss = await issuer(admin);
  const [ann, bob] = [fresh("ann"), fresh("bob")];
  const meal = await json(admin.put("/api/billing/items/new", { data: { issuer: iss, label: "Hot meal", unit: "day", price_cents: 450 } }));
  const fee = await json(admin.put("/api/billing/items/new", { data: { issuer: iss, label: "Lunch fee", unit: "month", price_cents: 2000 } }));
  expect((await admin.put("/api/billing/subscriptions/new", { data: { accounts: [ann], item: meal.id, weekdays: "14", start: "2026-09-01" } })).status).toBe(200);
  expect((await admin.put("/api/billing/subscriptions/new", { data: { account: bob, item: fee.id, start: "2026-09-01" } })).status).toBe(200);
  expect((await admin.post("/api/billing/charges", { data: { accounts: [ann, bob], issuer: iss, label: "Trip", unit_cents: 1250, date: "2026-09-10" } })).status).toBe(200);

  // September: Mondays and Thursdays from the 1st, the 24th closed.
  const dry = await json(admin.post("/api/billing/run", { data: { issuer: iss, from: "2026-09-01", to: "2026-09-30", date: "2026-10-01", closed: ["2026-09-24"], dry: true } }));
  expect(dry.dry).toBe(true);
  const ran = await json(admin.post("/api/billing/run", { data: { issuer: iss, from: "2026-09-01", to: "2026-09-30", date: "2026-10-01", closed: ["2026-09-24"] } }));
  // The issuer is shared from run to run: only this test's accounts are counted.
  const ours = (r: any) => r.invoices.filter((i: any) => [ann, bob].includes(i.account));
  expect(ours(ran).length).toBe(2);
  const forAnn = ran.invoices.find((i: any) => i.account === ann);
  // 3, 7, 10, 14, 17, 21, 28 September: seven meals, and the trip.
  expect(forAnn.total_cents).toBe(7 * 450 + 1250);
  // The creditor reference, unless a plugin adds a scheme of its own (billing-be's `+++…+++`).
  const scheme = (await json(admin.get("/api/billing"))).reference;
  expect(scheme === "rf" ? /^RF\d\d /.test(forAnn.reference) : forAnn.reference.length > 0).toBe(true);
  expect(ran.invoices.find((i: any) => i.account === bob).total_cents).toBe(2000 + 1250);

  // Run again over the same month: nothing is billed twice.
  const again = await json(admin.post("/api/billing/run", { data: { issuer: iss, from: "2026-09-01", to: "2026-09-30", date: "2026-10-01" } }));
  expect(ours(again).length).toBe(0);

  const whole = await json(admin.get(`/api/billing/invoices/${forAnn.id}`));
  expect(whole.lines.length).toBe(2);
  expect(whole.invoice.status).toBe("open");
  expect(whole.epc).toContain("BE97001154140049");
});

test("payments by hand pay the oldest invoice first, and a bank statement is matched by its references", async ({ admin }) => {
  const iss = await issuer(admin);
  const kid = fresh("kid");
  for (const [date, cents] of [["2026-09-05", 1000], ["2026-09-20", 3000]] as const) {
    await admin.post("/api/billing/charges", { data: { accounts: [kid], issuer: iss, label: "Club", unit_cents: cents, date } });
    await admin.post("/api/billing/run", { data: { issuer: iss, from: date, to: date, date } });
  }
  const list = (await json(admin.get(`/api/billing/invoices?account=${kid}`))).invoices;
  expect(list.length).toBe(2);
  const [later, first] = list;
  // 1500: the first (1000) paid, 500 on the second.
  expect((await json(admin.post("/api/billing/payments", { data: { issuer: iss, account: kid, amount_cents: 1500, method: "cash" } }))).ids.length).toBe(2);
  expect((await json(admin.get(`/api/billing/invoices/${first.id}`))).invoice.status).toBe("paid");
  expect((await json(admin.get(`/api/billing/invoices/${later.id}`))).invoice.paid_cents).toBe(500);
  const unpaid = (await json(admin.get(`/api/billing/invoices?account=${kid}&status=unpaid`))).invoices.map((i: any) => i.id);
  expect(unpaid).toEqual([later.id]);

  // The rest by transfer, with its reference typed any way; the same line twice is seen.
  const line = { communication: later.reference.replace(/ /g, ""), amount_cents: 2500, date: "2026-10-02", name: "A. Parent" };
  const matched = await json(admin.post("/api/billing/payments/match", { data: { lines: [line, { communication: "nothing", amount_cents: 99 }] } }));
  expect(matched.matched.length).toBe(1);
  expect(matched.unmatched.length).toBe(1);
  expect((await json(admin.get(`/api/billing/invoices/${later.id}`))).invoice.status).toBe("paid");
  const twice = await json(admin.post("/api/billing/payments/match", { data: { lines: [line] } }));
  expect(twice.matched.length).toBe(0);

  const accounts = (await json(admin.get("/api/billing/accounts"))).accounts.find((a: any) => a.account === kid);
  expect(accounts.owed[iss]).toBe(0);
});

test("a wallet is topped up by hand, reserved from, and given back when a reservation is cancelled", async ({ admin }) => {
  const iss = await issuer(admin);
  const kid = fresh("kid");
  const meal = await json(admin.put("/api/billing/items/new", { data: { issuer: iss, label: "Meal", unit: "day", price_cents: 500, reservable: true } }));
  expect((await json(admin.post(`/api/billing/wallet/${kid}`, { data: { issuer: iss, amount_cents: 1200, label: "At the desk" } }))).balance).toBe(1200);
  const soon = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const r = await json(admin.post("/api/billing/reservations", { data: { account: kid, item: meal.id, dates: [soon(2), soon(3)] } }));
  expect(r.balance).toBe(200);
  const short = await admin.post("/api/billing/reservations", { data: { account: kid, item: meal.id, dates: [soon(4)] } });
  expect(short.status).toBe(400);
  const wallet = await json(admin.get(`/api/billing/wallet/${kid}`));
  const one = wallet.entries.find((e: any) => e.kind === "reserve");
  expect((await json(admin.delete(`/api/billing/reservations/${one.id}`))).balance).toBe(700);
});

test("an invoice cancelled opens its charges again; only managers bill, and people see only their own", async ({ admin, person }) => {
  const iss = await issuer(admin);
  const kid = fresh("kid");
  await admin.post("/api/billing/charges", { data: { accounts: [kid], issuer: iss, label: "Book", unit_cents: 900 } });
  const ran = await json(admin.post("/api/billing/run", { data: { issuer: iss, from: "2000-01-01", to: "2100-01-01" } }));
  const id = ran.invoices.find((i: any) => i.account === kid).id;
  expect((await admin.post(`/api/billing/invoices/${id}/cancel`)).status).toBe(200);
  const open = (await json(admin.get(`/api/billing/charges?account=${kid}&status=open`))).charges;
  expect(open.length).toBe(1);

  const parent = await person(fresh("parent"));
  expect((await parent.post("/api/billing/charges", { data: { accounts: [kid], issuer: iss, label: "x", unit_cents: 1 } })).status).toBe(403);
  expect((await parent.get(`/api/billing/invoices/${id}`)).status).toBe(403);
});
