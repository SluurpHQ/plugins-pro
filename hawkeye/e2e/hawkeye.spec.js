import { expect, test } from "@playwright/test";
import { boot, pluginFiles, reactPackage } from "../../../sluurp/e2e/support/server.js";

/**
 * Hawkeye, the Pro plugin: the site in frames, its view in the address, links out said rather than followed, a
 * press in one frame made in the others, and a part targeted with the code that draws it.
 */

const PAGE = `"use client";
import { useState } from "react";

function Note() {
  return <p className="text-muted-foreground">Some words.</p>;
}

function Counter() {
  const [n, setN] = useState(0);
  return <p><button onClick={() => setN(n + 1)}>Add</button> <span className="count">Count {n}</span></p>;
}

export default function Home() {
  return (
    <main className="p-8">
      <h1 className="text-xl md:text-4xl">Home</h1>
      <Note />
      <Counter />
      <a href="https://example.com/x">Out</a>
    </main>
  );
}
`;

let app;
test.beforeAll(async () => {
  app = await boot({ hot: true, install: true, serveArgs: ["--admin-auto-login"], files: { "package.json": reactPackage(), "routes/index.tsx": PAGE, ...pluginFiles("studio", "hawkeye") } });
});
test.afterAll(async () => app?.stop());

async function open(page, query = "") {
  await page.goto(`${app.url}/_/#/hawkeye${query}`);
  await expect(page.frameLocator("iframe").first().locator("h1")).toBeVisible({ timeout: 20000 });
}

test("the view is in the address, and a link out is said, not followed", async ({ page }) => {
  await open(page);
  // In the live frame (the widest): the others are its mirrors, which follow no link.
  const frame = page.frameLocator("iframe").last();
  await expect(frame.getByText("Out")).toBeVisible();
  await frame.getByText("Out").dispatchEvent("click");
  await expect(page.getByText("Navigate to").first()).toBeVisible();
  await expect(page.getByText("https://example.com/x").first()).toBeVisible();
  await page.getByRole("button", { name: "Graph" }).click();
  await expect(page).toHaveURL(/#\/hawkeye\?.*view=graph/);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByRole("button", { name: "Graph" })).toHaveAttribute("aria-pressed", "true");
});

test("Multi: a press in one frame is made in the others", async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 1300 });
  await open(page);
  await expect.poll(() => page.evaluate(() => document.querySelectorAll("iframe").length), { timeout: 15000 }).toBeGreaterThan(1);
  const frames = await page.evaluate(() => document.querySelectorAll("iframe").length);
  // Each frame taken in hand: Hawkeye's own styles in it, put there as it starts listening to the page.
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll("iframe")].every((f) => [...(f.contentDocument?.querySelectorAll("style") ?? [])].some((s) => s.textContent?.includes("data-be-")))))
    .toBe(true);
  for (let i = 0; i < frames; i++) await expect(page.frameLocator("iframe").nth(i).locator(".count")).toHaveText("Count 0");
  // In the live frame (the widest; the others are its mirrors, which run nothing).
  await page.frameLocator("iframe").last().getByRole("button", { name: "Add" }).focus();
  await page.keyboard.press("Enter");
  for (let i = 0; i < frames; i++) await expect(page.frameLocator("iframe").nth(i).locator(".count")).toHaveText("Count 1");
  // One frame; a width chosen resizes it, never loads it again: it keeps its count.
  await page.getByRole("button", { name: "Multi" }).click();
  await expect.poll(() => page.evaluate(() => document.querySelectorAll("iframe").length)).toBe(1);
  const one = page.frameLocator("iframe").first();
  await expect(one.locator("h1")).toBeVisible();
  await one.getByRole("button", { name: "Add" }).click();
  const count = await one.locator(".count").textContent();
  await page.getByRole("tab", { name: /Phone/ }).click();
  await expect(one.locator(".count")).toHaveText(count);
});

test("a part targeted stays outlined, and its code is where it is written", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Target a component" }).click();
  // The live frame (the widest): a mirror's parts are the live page's to pick.
  const frame = page.frameLocator("iframe").last();
  await frame.locator("p").first().dispatchEvent("click");
  await expect(frame.locator("[data-be-picked]")).toHaveText("Some words.");
  await page.getByRole("tab", { name: "Code" }).click();
  await expect(page.getByText("routes/index.tsx").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(frame.locator("[data-be-picked]")).toHaveCount(0);
});
