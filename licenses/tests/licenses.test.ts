// Licences, run by `sluurp test --public licenses` from this repository, with the server started with
// SLUURP_LICENSE_TEST_PUBLIC=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo= so Sluurp itself trusts the test key.
// The key is RFC 8032's first test vector: public, for tests only.
import { expect, test, type Api } from "sluurp/test";

const TEST_KEY = "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A.11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";
const json = async (r: Promise<any>) => (await r).json();
const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function ready(admin: Api) {
  expect((await admin.put("/api/admin/environment", { data: { name: "LICENSES_SIGNING_KEY", value: TEST_KEY, secret: true } })).status).toBe(200);
  expect((await admin.put("/api/licenses/products/sluurp", {
    data: { name: "Sluurp", prefix: "SLUURP-PLUS-", activation_prefix: "SLUURP-ACTIVATE-", defaults: { kind: "business", nodes: 3, installs: 3 } },
  })).status).toBe(200);
}

test("a Sluurp licence issued here is one Sluurp accepts, once activated for the server", async ({ admin }) => {
  await ready(admin);
  const bought = await json(admin.post("/api/licenses/issue", { data: { product: "sluurp", licensee: "Acme Ltd", email: "billing@acme.test" } }));
  expect(bought.key.startsWith("SLUURP-PLUS-")).toBe(true);
  expect(bought.details.nodes).toBe(3);

  // The server asks, as `sluurp license request` does: its install id, and the licence it is for.
  const install = (await json(admin.get("/api/license"))).install;
  const request = `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, bound: install, host: "test" }))}`;
  const activation = await json(admin.post("/api/licenses/activate", { data: { request } }));
  expect(activation.of).toBe(bought.id);
  expect(activation.bound).toBe(install);

  // Asked again: the same activation, not a second.
  expect((await json(admin.post("/api/licenses/activate", { data: { request } }))).id).toBe(activation.id);

  const adopted = await admin.put("/api/license", { data: { key: activation.key } });
  expect(adopted.status).toBe(200);
  expect((await adopted.json()).plus).toBe(true);
  await admin.put("/api/license", { data: { key: "" } });
});

test("a licence working elsewhere is moved by its holder or a manager, and a revoked one is listed", async ({ admin, request: anonymous }) => {
  await ready(admin);
  const bought = await json(admin.post("/api/licenses/issue", { data: { product: "sluurp", licensee: "Riverside School", fields: { kind: "noncommercial", nodes: 2 } } }));
  expect(bought.details.kind).toBe("noncommercial");
  const ask = (bound: string) => `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, bound, host: "test" }))}`;
  const withKey = (bound: string, key = bought.key) => `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, key, bound, host: "test" }))}`;
  // The licence's id alone (in every activation made from it), or a wrong key: refused, even with a seat free.
  expect((await anonymous.post("/api/licenses/activate", { data: { request: ask("swarm-a") } })).status).toBe(400);
  expect((await anonymous.post("/api/licenses/activate", { data: { request: withKey("swarm-a", "SLUURP-PLUS-forged") } })).status).toBe(400);
  const first = await json(anonymous.post("/api/licenses/activate", { data: { request: withKey("swarm-a") } }));
  expect(first.bound).toBe("swarm-a");

  // Somebody else asking for another server: refused; the manager moving it: the old activation revoked.
  expect((await anonymous.post("/api/licenses/activate", { data: { request: ask("swarm-b") } })).status).toBe(400);
  const moved = await json(admin.post("/api/licenses/activate", { data: { request: ask("swarm-b"), move: true } }));
  expect(moved.bound).toBe("swarm-b");
  const revoked = await json(anonymous.get("/api/licenses/revoked?product=sluurp"));
  expect(revoked.ids).toContain(first.id);

  // Its holder (the request carries the key): asked first, then moved.
  const held = (bound: string) => `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, key: bought.key, bound, host: "test" }))}`;
  expect((await json(anonymous.post("/api/licenses/activate", { data: { request: held("swarm-c") } }))).moving).toBe(true);
  const atC = await json(anonymous.post("/api/licenses/activate", { data: { request: held("swarm-c"), move: true } }));
  expect(atC.bound).toBe("swarm-c");

  // revoked by a manager: with its activations
  await admin.post("/api/licenses/revoke", { data: { id: bought.id, why: "refunded" } });
  const gone = (await json(anonymous.get("/api/licenses/revoked?product=sluurp"))).ids;
  expect(gone).toContain(bought.id);
  expect(gone).toContain(atC.id);

  // un-revoked by a manager: with the computers revoked along with it
  await admin.post("/api/licenses/unrevoke", { data: { id: bought.id } });
  const back = (await json(anonymous.get("/api/licenses/revoked?product=sluurp"))).ids;
  expect(back).not.toContain(bought.id);
  expect(back).not.toContain(atC.id);
  await admin.post("/api/licenses/revoke", { data: { id: bought.id, why: "refunded" } });
  // a computer alone, while its key stays revoked: refused
  expect((await admin.post("/api/licenses/unrevoke", { data: { id: atC.id } })).status).toBe(400);
  expect((await anonymous.post("/api/licenses/activate", { data: { request: ask("swarm-d") } })).status).toBe(400);

  // Nobody but a superuser lists or issues.
  expect((await anonymous.get("/api/licenses/licences")).status).toBe(403);
  expect((await anonymous.post("/api/licenses/issue", { data: { product: "sluurp" } })).status).toBe(403);
});

test("a licence with seats is active on that many machines at once; a further one moves the oldest", async ({ admin, request: anonymous }) => {
  await ready(admin);
  const bought = await json(admin.post("/api/licenses/issue", { data: { product: "sluurp", licensee: "DJ Seats", fields: { seats: 3 } } }));
  const held = (bound: string) => `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, key: bought.key, bound, host: bound }))}`;
  const a = await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-a") } }));
  const b = await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-b") } }));
  const c = await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-c") } }));
  expect([a.bound, b.bound, c.bound]).toEqual(["pc-a", "pc-b", "pc-c"]);   // three seats, no questions
  // A fourth: asked first, naming the oldest seat; moved, only that one goes.
  const ask = await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-d") } }));
  expect(ask.moving).toBe(true); expect(ask.from).toBe("pc-a"); expect(ask.seats).toBe(3);
  expect((await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-d"), move: true } }))).bound).toBe("pc-d");
  const revoked = (await json(anonymous.get("/api/licenses/revoked?product=sluurp"))).ids;
  expect(revoked).toContain(a.id); expect(revoked).not.toContain(b.id); expect(revoked).not.toContain(c.id);
  // A machine already active asks again: the same seat, no move.
  expect((await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-b") } }))).id).toBe(b.id);
});

test("seats added to a key (bought more computers): the same key active on that many more; taken back, as many fewer", async ({ admin, request: anonymous }) => {
  await ready(admin);
  const bought = await json(admin.post("/api/licenses/issue", { data: { product: "sluurp", licensee: "DJ More", fields: { seats: 3 } } }));
  const held = (bound: string) => `SLUURP-ACTIVATE-${b64url(JSON.stringify({ license: bought.id, key: bought.key, bound, host: bound }))}`;
  expect((await anonymous.post("/api/licenses/seats", { data: { id: bought.id, add: 3 } })).status).toBe(403);   // (a manager's, or the Store's queue)
  expect((await json(admin.post("/api/licenses/seats", { data: { id: bought.id, add: 3 } }))).details.seats).toBe(6);
  for (const pc of ["pc-1", "pc-2", "pc-3", "pc-4", "pc-5", "pc-6"])
    expect((await json(anonymous.post("/api/licenses/activate", { data: { request: held(pc) } }))).bound).toBe(pc);   // six, none moved
  const ask = await json(anonymous.post("/api/licenses/activate", { data: { request: held("pc-7") } }));
  expect(ask.moving).toBe(true); expect(ask.seats).toBe(6);
  // taken back (that purchase refunded): three again, never under one
  expect((await json(admin.post("/api/licenses/seats", { data: { id: bought.id, add: -3 } }))).details.seats).toBe(3);
  expect((await json(admin.post("/api/licenses/seats", { data: { id: bought.id, add: -10 } }))).details.seats).toBe(1);
  expect((await admin.post("/api/licenses/seats", { data: { id: "nope", add: 3 } })).status).toBe(404);
  // a key the Store kept without its licence id (issued by an older Store): found by the key itself
  expect((await json(admin.post("/api/licenses/seats", { data: { key: bought.key, add: 3 } }))).details.seats).toBe(4);
  expect((await admin.post("/api/licenses/seats", { data: { key: "SLUURP-PLUS-nope", add: 3 } })).status).toBe(404);
});

test("a ledger kept by licences.py moves in as it was", async ({ admin }) => {
  await ready(admin);
  const id = crypto.randomUUID();
  const details = { id, licensee: "Old Customer", email: "", installs: 3, issued: "2026-09-01T00:00:00Z", kind: "business", nodes: 3 };
  const key = `SLUURP-PLUS-${b64url(JSON.stringify(details))}.c2lnbmF0dXJl`;
  const ledger = [JSON.stringify({ type: "issue", details, key }), JSON.stringify({ type: "revoke", id, why: "test" })].join("\n");
  const out = await json(admin.post("/api/licenses/import", { data: { ledger } }));
  expect(out).toEqual({ added: 1, revoked: 1 });
  // Imported twice: nothing new.
  expect((await json(admin.post("/api/licenses/import", { data: { ledger } }))).added).toBe(0);
  const listed = await json(admin.get(`/api/licenses/licences?q=${id}`));
  expect(listed.items[0].key).toBe(key);
});
