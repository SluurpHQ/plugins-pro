// Belgian billing: with it, invoices are paid by a structured communication, read back from a bank statement.
import { expect, test } from "sluurp/test";

test("invoices carry a structured communication, and a statement is matched by it", async ({ admin }) => {
  await admin.post("/api/collections", { data: { name: "custodies", schema: [{ name: "child", type: "text" }, { name: "custodian", type: "text" }] } });
  // One kept from run to run: a school has nine issuers at most.
  const kept = (await (await admin.get("/api/billing")).json()).issuers?.find((i: any) => i.name === "Comité scolaire");
  const iss = (await (await admin.put(`/api/billing/issuers/${kept?.id ?? "new"}`, { data: { name: "Comité scolaire", iban: "BE97 0011 5414 0049" } })).json()).id;
  const settings = await (await admin.get("/api/billing")).json();
  expect(settings.reference).toBe("be");
  expect(settings.references.some((r: any) => r.name === "be")).toBe(true);
  await admin.post("/api/billing/charges", { data: { accounts: ["kid1"], issuer: iss, label: "Trip", unit_cents: 1250, date: "2026-09-10" } });
  const ran = await (await admin.post("/api/billing/run", { data: { issuer: iss, from: "2026-09-01", to: "2026-09-30", date: "2026-10-01" } })).json();
  const ref: string = ran.invoices[0].reference;
  // +++LYY/NNNN/NNNCC+++: the lead digit, the year, the number, and the remainder by 97.
  expect(/^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/.test(ref)).toBe(true);
  const digits = ref.replace(/\D/g, "");
  expect(Number(BigInt(digits.slice(0, 10)) % 97n || 97n)).toBe(Number(digits.slice(10)));
  // As a bank prints it, with stars and spaces.
  const typed = `*** ${digits.slice(0, 3)} / ${digits.slice(3, 7)} / ${digits.slice(7)} ***`;
  const matched = await (await admin.post("/api/billing/payments/match", { data: { lines: [{ communication: typed, amount_cents: 1250, date: "2026-10-03" }] } })).json();
  expect(matched.matched.length).toBe(1);
});
