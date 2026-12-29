import { expect, test } from "@playwright/test";
import { boot, pluginFiles, reactPackage } from "../../../sluurp/e2e/support/server.js";

/**
 * The Storyboard in a React app's admin: an app's own story with plays (what a person does, and what should follow)
 * run by Tests, each passing or saying why not; every story of every component run at once; and the app's
 * component files read and written for the admin's agent while developing, code that does not compile refused.
 */

const STORY = `import { useState } from "react";
import { expect, userEvent, within } from "@sluurp/client/test";

function Greet() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>Clicked {n}</button>;
}

export default { title: "Greet", component: Greet };

export const Clicks = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button"));
    await expect(canvas.getByRole("button")).toHaveTextContent("Clicked 1");
  },
};

export const Wrong = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("button")).toHaveTextContent("Clicked 9");
  },
};
`;

let app, auth;
test.beforeAll(async () => {
  app = await boot({
    hot: true,
    install: true,
    files: { "package.json": reactPackage(), "index.html": "<!doctype html><title>app</title>", "components/greet.stories.tsx": STORY, ...pluginFiles("studio", "storyboard") },
  });
  auth = await (await fetch(`${app.url}/api/collections/_superusers/auth-with-password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identity: app.superuser.email, password: app.superuser.password }) })).json();
});
test.afterAll(async () => app?.stop());
test.beforeEach(async ({ page }) => {
  await page.addInitScript((a) => localStorage.setItem("sluurp.admin.auth.default", JSON.stringify(a)), { token: auth.token, record: auth.record });
});

const result = (page) => page.getByRole("status").filter({ hasText: /\d+ (passed|of \d+ failed)/ });

test("a story's plays run, each passing or saying why not", async ({ page }) => {
  await page.goto(`${app.url}/_/#/storyboard/Greet/tests`);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(result(page)).toHaveText("1 of 2 failed");
  await expect(page.getByText('Expected: <button> to say "Clicked 9", it says "Clicked 0"')).toBeVisible();
  // Where it failed: the story file's line, as written, and that line selected in Source.
  await expect(page.getByText("components/greet.stories.tsx:21")).toBeVisible();
  await page.getByRole("button", { name: "Show in Source" }).click();
  const source = page.getByRole("textbox", { name: "Source of components/greet.stories.tsx" });
  await expect.poll(() => source.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))).toContain('toHaveTextContent("Clicked 9")');
});

test("every component's stories run at once", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${app.url}/_/#/storyboard/Greet/tests`);
  await page.getByRole("button", { name: "Run all" }).click();
  await expect(result(page)).toHaveText(/^1 of \d+ failed$/, { timeout: 100_000 });
});

test("an app's story is edited in Source: Emmet on Tab, saved to its file", async ({ page }) => {
  await page.goto(`${app.url}/_/#/storyboard/Greet/source`);
  const source = page.getByRole("textbox", { name: "Source of components/greet.stories.tsx" });
  await expect(source).toHaveValue(/export const Clicks/);
  // An abbreviation typed at the end, expanded by Tab.
  await source.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nexport const List = () => (");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ul>li.item*2");
  await page.keyboard.press("Tab");
  await expect(source).toHaveValue(/<ul>\s*<li className="item"><\/li>\s*<li className="item"><\/li>\s*<\/ul>/);
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n);\n");
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("status").filter({ hasText: "written" })).toBeVisible();
  const headers = { Authorization: auth.token };
  const saved = await (await fetch(`${app.url}/api/dev/files?path=components/greet.stories.tsx`, { headers })).json();
  expect(saved.content).toContain('<li className="item"></li>');
  // Put back as it was, for the other tests.
  await fetch(`${app.url}/api/dev/files`, { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ path: "components/greet.stories.tsx", content: STORY }) });
});

test("what is done in a story is recorded as its play", async ({ page }) => {
  await page.goto(`${app.url}/_/#/storyboard/Greet/docs`);
  const story = page.locator("section").filter({ has: page.getByRole("heading", { name: "Clicks" }) });
  await story.getByRole("button", { name: "Record a play" }).click();
  await story.getByRole("button", { name: "Clicked 0" }).click();
  await story.getByRole("button", { name: "Clicked 1" }).click({ modifiers: ["Alt"] });
  await story.getByRole("button", { name: "Stop" }).click();
  const play = story.locator("pre, code").last();
  await expect(play).toContainText('await userEvent.click(await canvas.findByRole("button", { name: "Clicked 0" }));');
  await expect(play).toContainText('await expect(await canvas.findByRole("button", { name: "Clicked 1" })).toBeVisible();');
});

test("each kit component in the list has its mark, Lucide's", async ({ page }) => {
  await page.goto(`${app.url}/_/#/storyboard/Fact/docs`);
  await expect(page.getByRole("link", { name: "Colour picker" }).locator("svg.lucide-palette")).toBeVisible();
  // Every kit component has its own, none left with the plain component mark.
  await expect(page.locator("nav a svg.lucide-component")).toHaveCount(1); // Greet, the app's own
});

test("the app's components are read and written while developing, and only those", async () => {
  const headers = { Authorization: auth.token, "content-type": "application/json" };
  const put = (path, content) => fetch(`${app.url}/api/dev/files`, { method: "PUT", headers, body: JSON.stringify({ path, content }) });
  expect((await put("components/rating.tsx", "export const Rating = () => <b>5</b>;\n")).status).toBe(200);
  const read = await (await fetch(`${app.url}/api/dev/files?path=components/rating.tsx`, { headers })).json();
  expect(read.content).toBe("export const Rating = () => <b>5</b>;\n");
  const bad = await put("components/rating.tsx", "export const Rating = () => <b>5</c>;\n");
  expect(bad.status).toBe(400);
  expect((await bad.json()).message).toContain("does not compile");
  expect((await put("functions/api.ts", "export default 1")).status).toBe(400);
  expect((await fetch(`${app.url}/api/dev/files?path=components/rating.tsx`)).status).toBe(403);
});
