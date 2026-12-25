// Runs the Playwright journeys in `e2e/`, passing arguments such as `--project=desktop` through.
// `bun run ci checks` sets `NIDO_SKIP_BROWSER_TESTS=1` to skip journeys and Storybook tests because
// CI runs them in separate Linux jobs.
//
// Each worker uses a temporary sample Home and config with the API and Web dev server on free ports
// to protect the real Home (`e2e/support/nido-servers.ts`). `NIDO_E2E_WORKERS` takes precedence
// over `NIDO_TEST_WORKERS` (`e2e/playwright.config.ts`). Set `NIDO_E2E_WEB=built` to serve one
// build of the Web app instead of the dev server (`e2e/support/global-setup.ts`).
import path from "node:path";

if (process.env.NIDO_SKIP_BROWSER_TESTS === "1") {
  console.log("Skipping the end-to-end journeys (NIDO_SKIP_BROWSER_TESTS=1).");
  process.exit(0);
}

const child = Bun.spawn(
  ["bun", "x", "playwright", "test", "-c", "e2e/playwright.config.ts", ...process.argv.slice(2)],
  {
    cwd: path.resolve(import.meta.dir, ".."),
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  },
);

process.exit(await child.exited);
