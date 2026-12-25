import { defineConfig, devices } from "@playwright/test";

/**
 * Use `NIDO_E2E_WORKERS` (a count or percentage of cores), then `NIDO_TEST_WORKERS` set by CI on
 * self-hosted Linux runners (`.github/actions/check`). Otherwise use 2 workers in CI and
 * Playwright's default of half the cores locally. The 4-core browser runner shares a machine with
 * Linux checks. Three workers doubled journey times and caused timeouts during concurrent checks.
 */
function workers(): number | string | undefined {
  const [name, chosen] = process.env.NIDO_E2E_WORKERS
    ? ["NIDO_E2E_WORKERS", process.env.NIDO_E2E_WORKERS]
    : ["NIDO_TEST_WORKERS", process.env.NIDO_TEST_WORKERS];
  if (chosen === undefined || chosen === "") return process.env.CI ? 2 : undefined;
  if (!/^[1-9]\d*%?$/.test(chosen)) {
    throw new Error(
      `Unable to use ${name}="${chosen}": give a count, such as 2, or a share of the cores, such as 50%.`,
    );
  }
  return chosen.endsWith("%") ? chosen : Number(chosen);
}

export default defineConfig({
  testDir: "journeys",
  globalSetup: "./support/global-setup.ts",
  testMatch: "*.e2e.ts",
  outputDir: "test-results",
  // Each worker has its own sample Home (support/fixtures.ts), so workers never change each
  // other's files. A file's journeys stay together in one worker, on one Home.
  workers: workers(),
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { trace: "retain-on-failure" },
  // Desktop runs every journey. Tablet and phone run only the ones tagged `@layout`
  // (`layout` in support/fixtures.ts): the rest check the same thing at every size.
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "tablet",
      grep: /@layout/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 } },
    },
    {
      name: "phone",
      grep: /@layout/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
