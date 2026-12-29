// The Pages plugin, as Sluurp's built-in Pages were tested (tests/it/pages.rs): `sluurp test --public pages` from the
// plugins repository runs these in an app made for the run with the plugin in it. Nothing is seeded: each test makes
// its people (with their roles), its pages and its rows. The run shares one database, so names are each test's own.
import { expect, test, type Api } from "sluurp/test";

let made = 0;
const fresh = (base: string) => `${base}-${Date.now().toString(36)}${made++}`;
const text = (t: string) => [{ id: "b1", type: "text", text: t }];
const words = (p: any) => p.blocks?.[0]?.text ?? "";
const json = async (r: Promise<any>) => (await r).json();

/** Who may make pages: staff; and people with a name, as an app gives them one. Said once for the run. */
let ruled: Promise<unknown> | null = null;
const staffMakePages = (admin: Api) =>
  (ruled ??= (async () => {
    await admin.post("/api/import", { data: { settings: { "pages.create": `@request.auth.roles ~ "staff"` } } });
    const users = await (await admin.get("/api/collections/_users")).json();
    if (!users.schema.some((f: any) => f.name === "name")) {
      const r = await admin.patch("/api/collections/_users", { data: { schema: [...users.schema, { name: "name", type: "text" }] } });
      expect(r.status).toBe(200);
    }
  })());

/** A person of the run with roles and a name, signed in; their id with them. */
async function as(admin: Api, person: (name?: string) => Promise<Api>, who: string, roles: string[], name = who) {
  await staffMakePages(admin);
  const api = await person(who);
  const me = (await json(admin.get("/api/collections/_users/records", { params: { filter: `email = "${who}@test.local"` } }))).items[0];
  const r = await admin.patch(`/api/collections/_users/records/${me.id}`, { data: { roles, name } });
  expect(r.status).toBe(200);
  return { api, id: me.id as string };
}

test("staff make pages whose rules guard their rows", async ({ admin, person, request }) => {
  const tag = fresh("c");
  const maker = await as(admin, person, `maker${tag}`, ["staff"]);
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const lisa = await as(admin, person, `lisa${tag}`, ["pupil", `class-${tag}-b`], "Lisa Simpson");
  const bart = await as(admin, person, `bart${tag}`, ["pupil", `class-${tag}-a`]);

  // A trip: its class reads it, staff change it; its pupils are its class's.
  const made = await admin.post("/api/pages", { data: {
    name: `Museum trip ${tag}`,
    read: `@request.auth.roles ~ "class-${tag}-b" || @request.auth.roles ~ "staff"`,
    edit: `@request.auth.roles ~ "staff"`,
    fields: [
      { name: "pupil", type: "relation", relation: "_users", filter: `roles ~ "class-${tag}-b"` },
      { name: "slip", type: "text" },
    ],
  } });
  expect(made.status).toBe(201);
  const trip = await made.json();
  // Made by the maker: its rules are theirs to change.
  const rows = `/api/collections/${trip.collection}/records`;

  const theirs = (await json(lisa.api.get("/api/pages"))).items.find((p: any) => p.id === trip.id);
  expect(theirs.may.edit).toBe(false);
  expect((await json(lisa.api.get("/api/pages"))).may.create).toBe(false);
  expect((await json(bart.api.get("/api/pages"))).items.some((p: any) => p.id === trip.id)).toBe(false);
  expect((await lisa.api.post(rows, { data: { pupil: lisa.id, slip: "Signed" } })).status).toBe(403);

  // The field's filter is asked of whoever is chosen.
  expect((await edna.api.post(rows, { data: { pupil: bart.id, slip: "Signed" } })).status).toBe(400);
  expect((await edna.api.post(rows, { data: { pupil: lisa.id, slip: "Sent home" } })).status).toBe(201);
  expect((await json(lisa.api.get(rows))).totalItems).toBe(1);
  expect((await json(bart.api.get(rows))).totalItems ?? 0).toBe(0);
  // Staff change its words, not who sees it: that is its maker's.
  expect((await edna.api.patch(`/api/pages/${trip.id}`, { data: { read: null } })).status).toBe(403);
  expect((await edna.api.patch(`/api/pages/${trip.id}`, { data: { description: "Friday, 9am" } })).status).toBe(200);

  // Blocks around its tables; a second table with the page's rules.
  const extra = await json(edna.api.post(`/api/pages/${trip.id}/tables`, { data: { fields: [{ name: "parent", type: "text" }] } }));
  const second = extra.collection;
  const blocks = [
    { id: "a", type: "h1", text: "Friday" },
    { id: "b", type: "text", text: "We leave at nine." },
    { id: "c", type: "table", table: trip.collection },
    { id: "d", type: "table", table: second },
  ];
  const changed = await edna.api.patch(`/api/pages/${trip.id}`, { data: { blocks } });
  expect(changed.status).toBe(200);
  const body = await changed.json();
  expect(body.blocks[0].text).toBe("Friday");
  expect(body.tables.length).toBe(2);
  expect((await edna.api.patch(`/api/pages/${trip.id}`, { data: { blocks: [{ type: "marquee" }] } })).status).toBe(400);
  expect((await edna.api.patch(`/api/pages/${trip.id}`, { data: { blocks: [{ type: "table", table: "_users" }] } })).status).toBe(400);
  expect((await json(bart.api.get(`/api/collections/${second}/records`))).totalItems ?? 0).toBe(0);
  expect((await edna.api.post(`/api/collections/${second}/records`, { data: { parent: "Marge" } })).status).toBe(201);

  // A read-only link: only its maker makes it (here the superuser who made it), anybody opens it, a person is a name.
  expect((await edna.api.post(`/api/pages/${trip.id}/share`)).status).toBe(403);
  const link = await admin.post(`/api/pages/${trip.id}/share`);
  expect(link.status).toBe(200);
  const token = (await link.json()).share;
  const open = await json(request.get(`/api/shared/${token}`));
  expect(open.name).toBe(`Museum trip ${tag}`);
  const row = open.tables[0].rows[0];
  expect(row.pupil.name).toBe("Lisa Simpson");
  expect(row.pupil.email).toBe(undefined);
  expect((await admin.delete(`/api/pages/${trip.id}/share`)).status).toBe(204);
  expect((await request.get(`/api/shared/${token}`)).status).toBe(404);

  // A teacher's own page: rows hers, read by staff until she widens it.
  const log = await edna.api.post("/api/pages", { data: {
    name: `Reading log ${tag}`, icon: "📚", read: `@request.auth.roles ~ "staff"`,
    fields: [{ name: "book", type: "text" }, { name: "stage", type: "select", values: ["Reading", "Finished"] }],
  } });
  expect(log.status).toBe(201);
  const mine = await log.json();
  expect((await edna.api.post(`/api/collections/${mine.collection}/records`, { data: { book: "Dune", stage: "Reading" } })).status).toBe(201);
  expect((await bart.api.post("/api/pages", { data: { name: "Mine" } })).status).toBe(403);
  const widened = await edna.api.patch(`/api/pages/${mine.id}`, { data: {
    fields: [{ name: "book", type: "text" }, { name: "stage", type: "select", values: ["Reading", "Finished"] }, { name: "pages", type: "number" }],
    read: null,
  } });
  expect(widened.status).toBe(200);
  expect((await widened.json()).fields.length).toBe(3);
  expect((await json(bart.api.get("/api/pages"))).items.some((p: any) => p.id === mine.id)).toBe(true);
  expect((await bart.api.delete(`/api/pages/${mine.id}`)).status).toBe(403);
  expect((await edna.api.delete(`/api/pages/${mine.id}`)).status).toBe(204);
});

test("pages nest like a wiki and are found by their words", async ({ admin, person }) => {
  const tag = fresh("w");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const lisa = await as(admin, person, `lisa${tag}`, ["pupil"]);
  const book = (await json(edna.api.post("/api/pages", { data: { name: `Science textbook ${tag}` } }))).id;
  const chapter = await json(edna.api.post("/api/pages", { data: { name: `The solar system ${tag}`, parent: book } }));
  expect(chapter.parent).toBe(book);
  const lesson = (await json(edna.api.post("/api/pages", { data: { name: `Planets ${tag}`, parent: chapter.id } }))).id;
  await edna.api.patch(`/api/pages/${lesson}`, { data: { blocks: text(`Jupiter is the largest planet, a gas giant ${tag}.`) } });

  // Not under a page one may not edit; not under itself or beneath itself.
  expect([403, 404]).toContain((await lisa.api.post("/api/pages", { data: { name: "Mine", parent: book } })).status);
  expect((await edna.api.patch(`/api/pages/${book}`, { data: { parent: lesson } })).status).toBe(400);
  expect((await edna.api.patch(`/api/pages/${chapter.id}`, { data: { parent: chapter.id } })).status).toBe(400);

  // Found by a word inside it, with the words around it; a name first.
  const found = await json(edna.api.get("/api/pages/search", { params: { q: `gas giant ${tag}` } }));
  expect(found.items[0].id).toBe(lesson);
  expect(found.items[0].snippet).toContain("gas giant");
  const named = await json(edna.api.get("/api/pages/search", { params: { q: `solar system ${tag}` } }));
  expect(named.items[0].id).toBe(chapter.id);

  // Its chapter gone, a lesson moves up to the book; and to the top.
  expect((await edna.api.delete(`/api/pages/${chapter.id}`)).status).toBe(204);
  expect((await json(edna.api.get(`/api/pages/${lesson}`))).parent).toBe(book);
  expect((await edna.api.patch(`/api/pages/${lesson}`, { data: { parent: "" } })).status).toBe(200);
  expect((await json(edna.api.get(`/api/pages/${lesson}`))).parent).toBe("");
});

test("a page remembers what it said and says it again", async ({ admin, person }) => {
  const tag = fresh("v");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const lisa = await as(admin, person, `lisa${tag}`, ["pupil"]);
  const id = (await json(edna.api.post("/api/pages", { data: { name: `Fractions ${tag}` } }))).id;
  expect((await json(edna.api.get(`/api/pages/${id}/versions`))).items).toEqual([]);

  // Typing: three saves, one version — the page as it was before them.
  for (const t of ["A half", "A half is", "A half is one of two"]) {
    expect((await edna.api.patch(`/api/pages/${id}`, { data: { blocks: text(t) } })).status).toBe(200);
  }
  expect((await json(edna.api.get(`/api/pages/${id}/versions`))).items.length).toBe(1);

  // A checkpoint (a model's words about to replace them) is its own.
  await edna.api.patch(`/api/pages/${id}`, { data: { blocks: text("Halves, simply"), checkpoint: true } });
  const two = (await json(edna.api.get(`/api/pages/${id}/versions`))).items;
  expect(two.length).toBe(2);
  expect(words(await json(edna.api.get(`/api/pages/${id}/versions/${two[0].id}`)))).toBe("A half is one of two");

  // Brought back; what it replaced is kept.
  const back = await edna.api.post(`/api/pages/${id}/versions/${two[0].id}/restore`);
  expect(back.status).toBe(200);
  expect(words(await back.json())).toBe("A half is one of two");
  const three = (await json(edna.api.get(`/api/pages/${id}/versions`))).items;
  expect(three.length).toBe(3);
  expect(words(await json(edna.api.get(`/api/pages/${id}/versions/${three[0].id}`)))).toBe("Halves, simply");

  // Moving a page is not a change of what it says.
  await edna.api.patch(`/api/pages/${id}`, { data: { parent: "" } });
  expect((await json(edna.api.get(`/api/pages/${id}/versions`))).items.length).toBe(3);

  // A reader sees when it changed and by whom; what it said is its editors'.
  const seen = await lisa.api.get(`/api/pages/${id}/versions`);
  if (seen.status === 200) {
    const first = (await seen.json()).items[0];
    expect(first.blocks).toBe(undefined);
    expect(first.name).toBe(undefined);
  }
  expect([403, 404]).toContain((await lisa.api.get(`/api/pages/${id}/versions/${three[0].id}`)).status);
  expect([403, 404]).toContain((await lisa.api.post(`/api/pages/${id}/versions/${three[0].id}/restore`)).status);
});

test("links between pages are found and follow a rename", async ({ admin, person }) => {
  const tag = fresh("l");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const halves = (await json(edna.api.post("/api/pages", { data: { name: `Halves ${tag}` } }))).id;
  const lesson = (await json(edna.api.post("/api/pages", { data: { name: `Fractions ${tag}` } }))).id;
  const said = `Start with [[halves ${tag}]], then [[Quarters]]; ask [[@Lisa Simpson]].`;
  expect((await edna.api.patch(`/api/pages/${lesson}`, { data: { blocks: text(said) } })).status).toBe(200);
  const back = (await json(edna.api.get(`/api/pages/${halves}/backlinks`))).items;
  expect(back.length).toBe(1);
  expect(back[0].name).toBe(`Fractions ${tag}`);
  expect((await edna.api.patch(`/api/pages/${halves}`, { data: { name: `One half ${tag}` } })).status).toBe(200);
  expect(words(await json(edna.api.get(`/api/pages/${lesson}`)))).toBe(`Start with [[One half ${tag}]], then [[Quarters]]; ask [[@Lisa Simpson]].`);
  expect((await json(edna.api.get(`/api/pages/${halves}/backlinks`))).items.length).toBe(1);
});

test("pages are written in a draft and published with a changelog", async ({ admin, person }) => {
  const tag = fresh("p");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const lisa = await as(admin, person, `lisa${tag}`, ["pupil"]);
  const id = (await json(edna.api.post("/api/pages", { data: { name: `Trip ${tag}`, read: "" } }))).id;
  const unread = async (who: Api) => (await json(who.get("/api/pages"))).items.find((p: any) => p.id === id).unread;

  // Never published, it is read as it is written.
  await edna.api.patch(`/api/pages/${id}`, { data: { blocks: text("We leave at nine.") } });
  const read = await json(lisa.api.get(`/api/pages/${id}`));
  expect(words(read)).toBe("We leave at nine.");
  expect(read.published).toBe(undefined);

  // Published: the readers' words, until the next.
  const done = await edna.api.post(`/api/pages/${id}/publish`, { data: { changelog: "The time we leave." } });
  expect(done.status).toBe(200);
  expect((await done.json()).draft).toBe(false);
  await edna.api.patch(`/api/pages/${id}`, { data: { blocks: text(`We leave at half past eight, dinosaurs${tag}.`) } });
  const mine = await json(edna.api.get(`/api/pages/${id}`));
  expect(mine.draft).toBe(true);
  const hers = await json(lisa.api.get(`/api/pages/${id}`));
  expect(words(hers)).toBe("We leave at nine.");
  expect(hers.published.changelog).toBe("The time we leave.");
  expect((await json(lisa.api.get("/api/pages/search", { params: { q: `dinosaurs${tag}` } }))).items).toEqual([]);

  // New to her until she looks; new again when it is published again.
  expect(await unread(lisa.api)).toBe(true);
  expect(await unread(edna.api)).toBe(false);
  expect((await lisa.api.post(`/api/pages/${id}/seen`)).status).toBe(204);
  expect(await unread(lisa.api)).toBe(false);
  await edna.api.post(`/api/pages/${id}/publish`, { data: { changelog: "Earlier, and the dinosaurs." } });
  expect(await unread(lisa.api)).toBe(true);

  // The changelog, newest first, for readers too; back to the first, into the author's draft.
  const log = (await json(lisa.api.get(`/api/pages/${id}/publishes`))).items;
  expect(log.length).toBe(2);
  expect(log[0].changelog).toBe("Earlier, and the dinosaurs.");
  expect(words(await json(lisa.api.get(`/api/pages/${id}/publishes/${log[1].id}`)))).toBe("We leave at nine.");
  expect((await lisa.api.post(`/api/pages/${id}/publishes/${log[1].id}/restore`)).status).toBe(403);
  const restored = await edna.api.post(`/api/pages/${id}/publishes/${log[1].id}/restore`);
  expect(restored.status).toBe(200);
  const r = await restored.json();
  expect(words(r)).toBe("We leave at nine.");
  expect(r.draft).toBe(true);
  expect(words(await json(lisa.api.get(`/api/pages/${id}`)))).toBe(`We leave at half past eight, dinosaurs${tag}.`);
});

test("a book reads its links in order and the graph draws them", async ({ admin, person }) => {
  const tag = fresh("b");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const ids: string[] = [];
  for (const name of ["Book", "One", "Two"]) ids.push((await json(edna.api.post("/api/pages", { data: { name: `${name} ${tag}` } }))).id);
  const said = `First [[Two ${tag}]], then [[One ${tag}]], [[Two ${tag}]] again and [[Nowhere]].`;
  await edna.api.patch(`/api/pages/${ids[0]}`, { data: { blocks: [{ id: "c", type: "contents" }, { id: "b1", type: "text", text: said }] } });
  const chapters = (await json(edna.api.get(`/api/pages/${ids[0]}/chapters`))).items.map((c: any) => c.name);
  expect(chapters).toEqual([`Two ${tag}`, `One ${tag}`]);
  const graph = await json(edna.api.get("/api/pages/graph"));
  expect(graph.edges.filter((e: any) => e.from === ids[0]).length).toBe(2);
});

test("page versions are in the change log with their reasons", async ({ admin, person }) => {
  const tag = fresh("r");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const id = (await json(edna.api.post("/api/pages", { data: { name: `Decimals ${tag}` } }))).id;
  expect((await edna.api.patch(`/api/pages/${id}`, { data: { name: `Decimals, draft ${tag}` } })).status).toBe(200);
  // Said why, as a client says it (X-Sluurp-Reason), on a checkpoint.
  const r = await edna.api.patch(`/api/pages/${id}`, { data: { blocks: text("Tenths"), checkpoint: true }, headers: { "X-Sluurp-Reason": "Rewritten for 5A" } });
  expect(r.status).toBe(200);
  const items = (await json(edna.api.get(`/api/pages/${id}/versions`))).items;
  expect(items.length).toBe(2);
  expect(items[0].reason).toBe("Rewritten for 5A");
  expect(items[0].name).toBe(`Decimals, draft ${tag}`);
  expect(items[1].name).toBe(`Decimals ${tag}`);
  expect((await edna.api.get(`/api/pages/${id}/versions/${items[1].id}`)).status).toBe(200);
  // Plain SQL reads it, beside the changes of every collection.
  const out = await json(admin.post("/api/sql", { data: { sql: `SELECT action, reason FROM __changes WHERE collection = '_pages' AND record = '${id}' ORDER BY seq` } }));
  expect(out.rows).toEqual([["version", null], ["version", "Rewritten for 5A"]]);
});

test("a page takes sign-ups within its places", async ({ admin, person }) => {
  const tag = fresh("s");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const bart = await as(admin, person, `bart${tag}`, ["pupil"]);
  const lisa = await as(admin, person, `lisa${tag}`, ["pupil"]);
  const marge = await as(admin, person, `marge${tag}`, ["parent"]);
  // Who answers for whom: a link collection of the app's own.
  const links = `guardians_${tag.replace(/-/g, "_")}`;
  expect((await admin.post("/api/collections", { data: { name: links, schema: [{ name: "person", type: "relation", relation: "_users" }, { name: "guardian", type: "relation", relation: "_users" }], rules: { list: "", view: "" } } })).status).toBe(201);
  await admin.post(`/api/collections/${links}/records`, { data: { person: lisa.id, guardian: marge.id } });

  const folder = await edna.api.post("/api/pages", { data: { name: `Clubs ${tag}`, kind: "folder", props: [{ name: "places", type: "number" }, { name: "left", type: "formula", formula: "places - rows" }] } });
  expect(folder.status).toBe(201);
  expect((await edna.api.post("/api/pages", { data: { name: "x", kind: "folder", props: [{ name: "rows", type: "number" }] } })).status).toBe(400);
  const join = { rule: `@request.auth.roles ~ "pupil" || @request.auth.roles ~ "parent"`, limit: "places", open: "open", self: { field: "pupil", via: `${links}.person.guardian` } };
  const made = await edna.api.post("/api/pages", { data: {
    name: `Chess ${tag}`, parent: (await folder.json()).id, values: { places: 2, open: true }, join,
    fields: [{ name: "pupil", type: "relation", relation: "_users", required: true }, { name: "answer", type: "text" }],
  } });
  expect(made.status).toBe(201);
  const club = await made.json();
  expect(club.kind).toBe("");
  const rows = `/api/collections/${club.collection}/records`;
  const seen = await json(bart.api.get(`/api/pages/${club.id}`));
  expect([seen.may.edit, seen.may.join]).toEqual([false, true]);

  // Himself, yes; another, no; one somebody answers for, yes, by them.
  const mine = await bart.api.post(rows, { data: { pupil: bart.id } });
  expect(mine.status).toBe(201);
  const m = await mine.json();
  expect(m.by).toBe(bart.id);
  expect((await bart.api.post(rows, { data: { pupil: lisa.id } })).status).toBe(403);
  const hersR = await marge.api.post(rows, { data: { pupil: lisa.id, by: bart.id } });
  expect(hersR.status).toBe(201);
  const hers = await hersR.json();
  expect(hers.by).toBe(marge.id);
  // Her answer is hers to change; whom the row is for, and whose it is, are not.
  const at = `${rows}/${hers.id}`;
  const changed = await json(marge.api.patch(at, { data: { answer: "yes", pupil: bart.id, by: edna.id } }));
  expect([changed.answer, changed.pupil, changed.by]).toEqual(["yes", lisa.id, marge.id]);
  expect([403, 404]).toContain((await bart.api.patch(at, { data: { answer: "no" } })).status);

  // Full: two places, two rows.
  expect((await lisa.api.post(rows, { data: { pupil: lisa.id } })).status).toBe(409);

  // One's own row goes; another's does not; the page is not theirs to change.
  expect([403, 404]).toContain((await bart.api.delete(at)).status);
  expect((await bart.api.delete(`${rows}/${m.id}`)).status).toBe(200);
  expect((await bart.api.patch(`/api/pages/${club.id}`, { data: { name: "Draughts" } })).status).toBe(403);

  // Closed: nobody joins, though there is a place again; staff add rows as ever.
  expect((await edna.api.patch(`/api/pages/${club.id}`, { data: { values: { places: 2, open: false } } })).status).toBe(200);
  expect((await bart.api.post(rows, { data: { pupil: bart.id } })).status).toBe(403);
  expect((await edna.api.post(rows, { data: { pupil: bart.id } })).status).toBe(201);

  // The link collection was the test's own: it goes, so runs in an app leave no tables behind.
  expect((await admin.delete(`/api/collections/${links}`)).status).toBe(204);
});

test("times on a page are claimed one each", async ({ admin, person }) => {
  const tag = fresh("t");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const marge = await as(admin, person, `marge${tag}`, ["parent"]);
  const bart = await as(admin, person, `bart${tag}`, ["pupil"]);
  const made = await edna.api.post("/api/pages", { data: {
    name: `Meetings ${tag}`, values: { open: true },
    join: { rule: `@request.auth.roles ~ "parent"`, claim: true, open: "open" },
    fields: [{ name: "time", type: "text" }, { name: "note", type: "text" }],
  } });
  expect(made.status).toBe(201);
  const page = await made.json();
  const rows = `/api/collections/${page.collection}/records`;
  const first = await json(edna.api.post(rows, { data: { time: "16:00" } }));
  const second = await json(edna.api.post(rows, { data: { time: "16:15" } }));
  expect(first.by ?? "").toBe("");
  const one = `${rows}/${first.id}`;
  const two = `${rows}/${second.id}`;

  expect((await marge.api.post(rows, { data: { time: "17:00" } })).status).toBe(403);
  expect((await marge.api.patch(one, { data: { note: "hello" } })).status).toBe(403);
  const taken = await marge.api.patch(one, { data: { by: marge.id, note: "About Bart" } });
  expect(taken.status).toBe(200);
  const t = await taken.json();
  expect([t.by, t.note]).toEqual([marge.id, "About Bart"]);
  expect((await marge.api.patch(two, { data: { by: marge.id } })).status).toBe(409);
  expect([403, 404, 409]).toContain((await bart.api.patch(one, { data: { by: "" } })).status);

  const back = await marge.api.patch(one, { data: { by: "" } });
  expect(back.status).toBe(200);
  expect((await back.json()).by ?? "").toBe("");
  expect((await marge.api.patch(two, { data: { by: marge.id } })).status).toBe(200);
  expect([403, 404]).toContain((await marge.api.delete(two)).status);

  expect((await edna.api.patch(`/api/pages/${page.id}`, { data: { values: { open: false } } })).status).toBe(200);
  expect((await marge.api.patch(two, { data: { by: "" } })).status).toBe(200);
  expect((await marge.api.patch(one, { data: { by: marge.id } })).status).toBe(403);
});

test("a board's changes are numbered after its journal", async ({ admin, person }) => {
  const tag = fresh("j");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const id = (await json(edna.api.post("/api/pages", { data: { name: `Ideas ${tag}` } }))).id;
  const board = { items: [{ id: "n", kind: "sticky", x: 0, y: 0, text: "One" }], links: [] };
  expect((await edna.api.patch(`/api/pages/${id}`, { data: { blocks: [{ id: "b", type: "board", board }] } })).status).toBe(200);
  for (let n = 1; n <= 3; n++) {
    const r = await edna.api.post(`/api/pages/${id}/board/b`, { data: { set: [{ id: "n", x: n }] } });
    expect(r.status).toBe(200);
    expect((await r.json()).seq).toBe(n);
  }
  expect((await json(edna.api.get(`/api/pages/${id}`))).blocks[0].board.items[0].x).toBe(3);
});

test("a page's cover and its board's pictures are kept and given back", async ({ admin, person }) => {
  const tag = fresh("p");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const bart = await as(admin, person, `bart${tag}`, ["pupil"]);
  const id = (await json(edna.api.post("/api/pages", { data: { name: `Pictures ${tag}`, read: "" } }))).id;
  const png = new Blob(["not really a png"], { type: "image/png" });

  expect((await edna.api.put(`/api/pages/${id}/cover`, { data: new Blob(["<svg/>"], { type: "image/svg+xml" }) })).status).toBe(400);
  expect((await bart.api.put(`/api/pages/${id}/cover`, { data: png })).status).toBe(403);
  const shown = await edna.api.put(`/api/pages/${id}/cover`, { data: png });
  expect(shown.status).toBe(200);
  expect((await shown.json()).cover.kind).toBe("upload");
  const cover = await bart.api.get(`/api/pages/${id}/cover`);
  expect([cover.status, cover.headers.get("content-type"), await cover.text()]).toEqual([200, "image/png", "not really a png"]);

  const picture = await edna.api.post(`/api/pages/${id}/images`, { data: png });
  expect(picture.status).toBe(200);
  const image = (await picture.json()).id;
  expect((await bart.api.get(`/api/pages/${id}/images/${image}`)).status).toBe(200);

  expect((await edna.api.delete(`/api/pages/${id}`)).status).toBe(204);
  const gone = await admin.get(`/api/pages/${id}/images/${image}`, { params: { v: "after" } });
  expect(gone.status).toBe(404);
});

test("pages are pinned by whoever may read them, and one's own stay", async ({ admin, person }) => {
  const tag = fresh("pin");
  const edna = await as(admin, person, `edna${tag}`, ["staff"]);
  const bart = await as(admin, person, `bart${tag}`, ["pupil"]);
  const open = (await json(edna.api.post("/api/pages", { data: { name: `Open ${tag}`, read: "" } }))).id;
  const shut = (await json(edna.api.post("/api/pages", { data: { name: `Shut ${tag}`, read: `@request.auth.roles ~ "staff"` } }))).id;

  const mine = (await json(edna.api.get("/api/pins"))).items.filter((p: any) => p.kind === "page").map((p: any) => p.id);
  expect([mine.includes(open), mine.includes(shut)]).toEqual([true, true]);
  expect((await edna.api.delete(`/api/pins/page/${open}`)).status).toBe(400);

  expect((await bart.api.put(`/api/pins/page/${open}`)).status).toBe(200);
  await bart.api.put(`/api/pins/page/${shut}`);
  const his = (await json(bart.api.get("/api/pins"))).items.filter((p: any) => p.kind === "page").map((p: any) => p.id);
  expect([his.includes(open), his.includes(shut)]).toEqual([true, false]);
  expect((await bart.api.put(`/api/pins/nothing/${open}`)).status).toBe(400);
});

test("an import makes pages with their rows, once, and merges when asked", async ({ admin }) => {
  const id = fresh("seed").replace(/-/g, "");
  const seed = { id, name: `Clubs ${id}`, read: "", fields: [{ name: "title", type: "text" }], rows: [{ title: "Chess" }], blocks: [{ id: "t", type: "table" }] };
  expect((await admin.post("/api/import", { data: { pages: [seed] } })).status).toBe(200);
  const page = await json(admin.get(`/api/pages/${id}`));
  expect([page.name, page.blocks[0].table]).toEqual([`Clubs ${id}`, `_page_${id}`]);
  expect((await json(admin.get(`/api/collections/_page_${id}/records`))).items.map((r: any) => r.title)).toEqual(["Chess"]);

  await admin.post("/api/import", { data: { pages: [{ ...seed, name: "Renamed", rows: [{ title: "Again" }] }] } });
  await admin.post("/api/import", { data: { pages: [{ id, name: "x", merge: true, nav: true }] } });
  const after = await json(admin.get(`/api/pages/${id}`));
  expect([after.name, after.nav]).toEqual([`Clubs ${id}`, true]);
  expect((await json(admin.get(`/api/collections/_page_${id}/records`))).totalItems).toBe(1);
});
