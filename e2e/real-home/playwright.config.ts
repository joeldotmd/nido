import { resolveHomePath } from "@nido/core";
import { defineConfig } from "@playwright/test";
import journeys from "../playwright.config.js";

// The Home saved by `nido setup` or `nido home use`, found as the CLI and API find it.
if ((await resolveHomePath({ env: process.env })) === null) {
  console.log("No Nido Home found; real-Home check skipped.");
  process.exit(0);
}

export default defineConfig({
  ...journeys,
  testDir: ".",
  outputDir: "output/test-results",
  // Reading a large Home and opening each item in every mode takes a while.
  timeout: 15 * 60_000,
  projects: journeys.projects?.filter(({ name }) => name === "desktop" || name === "phone"),
});
