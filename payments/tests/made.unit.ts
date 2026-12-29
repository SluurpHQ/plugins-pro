// The admin's Recent payments, run by `bun test ./tests/made.unit.ts`: only payments made are listed.
import { expect, test } from "bun:test";
import { made } from "../admin/lib/made.ts";

test("paid and refunded payments are listed; unfinished checkouts (pending, or failed once expired) are not", () => {
  const rows = ["paid", "refunded", "pending", "failed"].map((status) => ({ status }));
  expect(rows.filter(made).map((r) => r.status)).toEqual(["paid", "refunded"]);
});
