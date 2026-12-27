// Measures typing and saving on large Pages, at desktop size on a temporary sample Home with the
// monitor running. Run with `bun run measure:page-typing`. Time each keystroke and save. For each
// save, record Web requests, catalog index rewrites and CPU time for the API and monitor. CPU times
// come from Linux's process table and are omitted elsewhere.
//
// Use `--sizes` for block counts (default 2000,5000,8000), `--runs` for opens per size (default 3)
// and `--saves` for saves per open (default 3). Repeat in a middle-row cell on a Page containing
// one table. `--table-rows` defaults to 500 and 0 skips the table. A journey runs a smaller version
// during checks.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { updateSettings } from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import { type Browser, chromium } from "@playwright/test";
import { type NidoServers, serverEnv, startNido } from "../support/nido-servers.js";
import { createLargePages, createLargeTable } from "./large-page-sample.js";
import { measureSaves, processClock, type SaveRun } from "./page-saves.js";

const DESKTOP = { width: 1280, height: 800 };
const FOLDER = "resources/large-pages";
const KEYS = "typed ";
const REPO = new URL("../..", import.meta.url).pathname;

const { values } = parseArgs({
  options: {
    sizes: { type: "string", default: "2000,5000,8000" },
    runs: { type: "string", default: "3" },
    saves: { type: "string", default: "3" },
    "table-rows": { type: "string", default: "500" },
  },
});
const sizes = values.sizes.split(",").map(Number);
const runs = Number(values.runs);
const saves = Number(values.saves);
const tableRows = Number(values["table-rows"]);
if (
  ![...sizes, runs, saves].every((value) => Number.isInteger(value) && value > 0) ||
  !Number.isInteger(tableRows) ||
  tableRows < 0
) {
  console.error(
    "Unable to measure: --sizes, --runs and --saves take positive whole numbers, --table-rows a whole number.",
  );
  process.exit(1);
}

const median = (values: number[]) =>
  values.length === 0 ? null : values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
const ms = (value: number | null) =>
  value === null ? "n/a" : `${Math.round(value).toLocaleString("en")} ms`;
const kb = (value: number | null) =>
  value === null ? "n/a" : `${Math.round(value / 1_000).toLocaleString("en")} KB`;
const numbers = (values: (number | null)[]) => values.filter((value) => value !== null);

/** One line of medians over every save measured on one Page, which `label` names. */
function summary(label: string, load: string, measured: SaveRun[]): string {
  const keys = measured.flatMap((run) => run.keystrokes);
  const rewrites = numbers(measured.map((run) => run.catalogBytes));
  return (
    `${label}: keystroke ${ms(median(keys))}` +
    ` (slowest ${ms(keys.length === 0 ? null : Math.max(...keys))}),` +
    ` save ${ms(median(measured.map((run) => run.saveMs)))},` +
    ` API busy ${ms(median(numbers(measured.map((run) => run.apiBusyMs))))},` +
    ` monitor busy ${ms(median(numbers(measured.map((run) => run.monitorBusyMs))))},` +
    ` requests ${median(measured.map((run) => run.requests))}` +
    ` (${kb(median(measured.map((run) => run.requestBytes)))}),` +
    ` catalog rewritten ${rewrites.length} of ${measured.length} saves` +
    (rewrites.length === 0 ? "" : ` (${kb(median(rewrites))})`) +
    `, saves per typing pause ${median(measured.map((run) => run.saves))}, load ${load}`
  );
}

/** Starts the background monitor over the Home, in a process of its own, as `nido daemon` runs. */
async function startMonitor(
  env: Record<string, string>,
  servers: NidoServers,
): Promise<ChildProcess> {
  const monitor = spawn("bun", ["apps/cli/src/index.ts", "daemon"], {
    cwd: REPO,
    // Without the chats service, which the monitor would start too.
    env: { ...env, NO_COLOR: "1", NIDO_CHATS_SERVICE: "off" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  // Running once the API, which reads the monitor's state, says its Nests are up to date.
  for (let tries = 0; tries < 300; tries++) {
    const answer: unknown = await fetch(`${servers.webUrl}/v1/home`, {
      headers: servers.programHeaders,
    }).then((response) => response.json());
    const state =
      typeof answer === "object" && answer !== null && "monitor" in answer
        ? Reflect.get(Object(answer.monitor), "state")
        : null;
    if (state === "up-to-date") return monitor;
    if (monitor.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  monitor.kill();
  throw new Error("Unable to start the background monitor within 30s.");
}

const dir = await mkdtemp(join(tmpdir(), "nido-measure-"));
try {
  const { homePath, nests } = await buildSampleHome(join(dir, "sample"), { variant: "demo" });
  // Opens every Page straight away, without the large-Page question.
  await updateSettings(homePath, { set: { "pages.warnAboveBlocks": 0 } });
  const nest = nests[0]!;
  const pages = await createLargePages(nest, FOLDER, sizes);
  const table = tableRows > 0 ? await createLargeTable(nest, FOLDER, tableRows) : null;
  const configDir = join(dir, "config");
  const servers = await startNido(homePath, configDir, { web: "preview" });
  let monitor: ChildProcess | undefined;
  let browser: Browser | undefined;
  try {
    monitor = await startMonitor(await serverEnv(homePath, configDir), servers);
    const monitorPid = monitor.pid;
    const chrome = await chromium.launch();
    browser = chrome;
    const measureAt = async (url: string, count: number, place?: "cell") => {
      const context = await chrome.newContext({ viewport: DESKTOP });
      await servers.signIn(context);
      try {
        return await measureSaves(await context.newPage(), {
          url: `${servers.webUrl}${url}`,
          nestPath: nest.path,
          api: processClock(servers.apiPid()),
          monitor: processClock(monitorPid),
          saves: count,
          keys: KEYS,
          place,
        });
      } finally {
        await context.close();
      }
    };
    // A first save isn't counted, so the first size doesn't pay for the cold start.
    await measureAt(pages[0]!.url, 1);
    const measuring: { label: string; url: string; place?: "cell" }[] = pages.map(
      ({ blocks, url }) => ({ label: `${blocks.toLocaleString("en")} blocks`, url }),
    );
    if (table !== null) {
      const label = `${table.rows.toLocaleString("en")}-row table, in a cell`;
      measuring.push({ label, url: table.url, place: "cell" });
    }
    for (const { label, url, place } of measuring) {
      const load = loadavg()[0]!.toFixed(2);
      const measured: SaveRun[] = [];
      for (let n = 0; n < runs; n++) measured.push(...(await measureAt(url, saves, place)));
      console.log(summary(label, load, measured));
      // What one save asked for, which is the same each time.
      for (const { request, bytes } of measured[0]!.requestList) {
        console.log(`  ${request}: ${kb(bytes)}`);
      }
    }
  } finally {
    await browser?.close();
    monitor?.kill();
    await servers.stop();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
