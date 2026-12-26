import { defineConfig, devices } from "@playwright/test";

/**
 * Set NIDO_E2E_WORKERS for journeys alone. It takes precedence over the shared
 * NIDO_TEST_WORKERS limit. CI sets neither and uses two workers to avoid timeouts.
 * Locally, Playwright defaults to half the cores.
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

// Local `bun run ci` sets CI and GITHUB_ACTIONS too. Only GitHub sets GITHUB_RUN_ID.
const onGitHub = Boolean(process.env.GITHUB_RUN_ID);

export default defineConfig({
  testDir: "journeys",
  globalSetup: "./support/global-setup.ts",
  testMatch: "*.e2e.ts",
  outputDir: "test-results",
  // Each worker has its own sample Home (support/fixtures.ts) to isolate its changes.
  // Within each screen size, a file's journeys stay together on one worker and one Home.
  workers: workers(),
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  // Retry once on GitHub so an intermittent failure needn't block the PR.
  // The job summary and the first attempt's trace help us investigate it.
  retries: onGitHub ? 1 : 0,
  reporter: onGitHub ? [["list"], ["./support/unstable-journeys.ts"]] : "list",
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
