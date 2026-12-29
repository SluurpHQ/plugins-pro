import { defineConfig, devices } from "@playwright/test";

/**
 * The plugins' browser tests, each plugin's e2e/ folder, against a Sluurp binary (SLUURP_BIN, or the one built in
 * ../sluurp), with Sluurp's own test support (../sluurp/e2e/support). As Sluurp's e2e runs them: each file its own
 * server, Chromium and Firefox.
 *
 *     npx playwright test
 */
export default defineConfig({
  testDir: ".",
  testMatch: "*/e2e/*.spec.js",
  workers: process.env.CI ? 4 : "50%",
  fullyParallel: false,
  retries: 0,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
});
