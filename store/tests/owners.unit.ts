// The admin's Owners: each ownership named by its owner's email. Run by `bun test ./tests/owners.unit.ts` (Bun alone:
// the collections are stand-ins that read the two filters it uses).
import { expect, test } from "bun:test";
import { withEmails } from "../server/core.ts";

function ctx(data: Record<string, any[]>) {
  return {
    collection(name: string) {
      if (!(name in data)) throw new Error(`no collection ${name}`);
      return {
        list({ filter }: { filter: string }) {
          const id = /^id = "(.*)"$/.exec(filter)?.[1];
          const items = data[name]!.filter((r) => (id !== undefined ? r.id === id : filter === `email != ""` ? !!r.email : true));
          return { items };
        },
      };
    },
  };
}

test("a signed-in owner is named by their account's email, in the app's own users or Sluurp's", () => {
  const owned = [{ owner: "user:a", purchase: "p1" }, { owner: "user:b", purchase: "" }];
  expect(withEmails(ctx({ users: [{ id: "a", email: "ana@example.com" }], _store_licences: [] }), owned).map((e) => e.email)).toEqual(["ana@example.com", ""]);
  expect(withEmails(ctx({ _users: [{ id: "b", email: "bo@example.com" }], _store_licences: [] }), owned).map((e) => e.email)).toEqual(["", "bo@example.com"]);
});

test("an owner without an account is named by the email its licence was issued to, else by none", () => {
  const owned = [{ owner: "licence:x", purchase: "p1" }, { owner: "install:y", purchase: "p2" }];
  const c = ctx({ _store_licences: [{ purchase: "p1", email: "cy@example.com" }] });
  expect(withEmails(c, owned).map((e) => e.email)).toEqual(["cy@example.com", ""]);
});
