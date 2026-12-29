import { expect, test } from "@playwright/test";
import { boot, reactPackage } from "../../../sluurp/e2e/support/server.js";

/**
 * Where a page is written: every element marked with its file and place
 * (what Hawkeye reads; see hawkeye.spec.js). A small app of one .tsx page and
 * one Markdown page.
 */

const PAGE = `function Note() {
  return <p className="text-muted-foreground">Some words.</p>;
}

export default function Home() {
  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">Welcome → home</h1>
      <Note />
    </main>
  );
}
`;
const MD = `---
title: About
---

# About us

We make things.
`;

let app;
test.beforeAll(async () => {
  app = await boot({ hot: true, install: true, files: { "package.json": reactPackage(), "routes/index.tsx": PAGE, "routes/about.md": MD } });
});
test.afterAll(async () => app?.stop());

test("every element of a page says where it is written", async ({ request }) => {
  const html = await (await request.get(`${app.url}/`)).text();
  expect(html).toContain(`data-src="routes/index.tsx@${PAGE.indexOf("<h1")}"`);
  const md = await (await request.get(`${app.url}/about`)).text();
  expect(md).toMatch(/<h1 data-src="routes\/about\.md@\d+"/);
});
