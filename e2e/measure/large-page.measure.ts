// Measures how fast Page mode opens Pages of 1,000 to 8,000 blocks at desktop size, over a
// throwaway sample Home, and suggests the `pages.warnAboveBlocks` default. Blocks are counted as
// the warning limit counts them, nested ones included.
// Run with `bun run measure:large-page`; it isn't part of `check` or `ci`.
import { mkdtemp, rm } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { updateSettings } from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import { chromium, type Page } from "@playwright/test";
import { startNido } from "../support/nido-servers.js";
import { createLargePages } from "./large-page-sample.js";

const SIZES = [1_000, 2_000, 3_000, 5_000, 8_000];
const RUNS = 5;
const DESKTOP = { width: 1280, height: 800 };
// Medians in ms: the budget for opening a large Page.
const BUDGET = { firstText: 1_000, ready: 2_000 };
const FOLDER = "resources/large-pages";

type Run = { firstText: number; ready: number };

/** Opens `url` and times, from navigation start, its first visible text and its editor ready. */
async function measure(page: Page, url: string, topLevel: number): Promise<Run> {
  await page.goto(url, { waitUntil: "commit" });
  const firstText = await page
    .waitForFunction(
      () => {
        const first = document.querySelector(".nido-page-content .ProseMirror > *");
        return first?.textContent ? performance.now() : null;
      },
      null,
      { polling: "raf", timeout: 60_000 },
    )
    // It resolves only once the callback returns a time.
    .then(async (handle) => (await handle.jsonValue())!);
  // Ready: every top-level block is drawn, code blocks included (they're drawn with the rest of
  // the Page), and a frame has gone by. Colorizing the code may still follow.
  await page.waitForFunction(
    (count) =>
      document.querySelector(".nido-page-content .ProseMirror")?.childElementCount === count,
    topLevel,
    { polling: "raf", timeout: 60_000 },
  );
  const ready = await page.evaluate(
    () =>
      new Promise<number>((resolve) =>
        requestAnimationFrame(() => setTimeout(() => resolve(performance.now()))),
      ),
  );
  return { firstText, ready };
}

const median = (values: number[]) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
const ms = (value: number) => `${Math.round(value).toLocaleString("en")} ms`;

const dir = await mkdtemp(join(tmpdir(), "nido-measure-"));
try {
  const { homePath, nests } = await buildSampleHome(join(dir, "sample"), { variant: "demo" });
  // Opens every Page straight away, without the large-Page question.
  await updateSettings(homePath, { set: { "pages.warnAboveBlocks": 0 } });
  const pages = await createLargePages(nests[0]!, FOLDER, SIZES);
  const servers = await startNido(homePath, join(dir, "config"), { web: "preview" });
  const browser = await chromium.launch();
  try {
    // A first open isn't timed, so the first size doesn't pay for the cold start.
    const warmUp = await browser.newContext({ viewport: DESKTOP });
    await servers.signIn(warmUp);
    await measure(await warmUp.newPage(), `${servers.webUrl}${pages[0]!.url}`, pages[0]!.topLevel);
    await warmUp.close();
    let largestWithin: number | null = null;
    for (const { blocks, topLevel, url } of pages) {
      const load = loadavg()[0]!.toFixed(2);
      const runs: Run[] = [];
      for (let n = 0; n < RUNS; n++) {
        const context = await browser.newContext({ viewport: DESKTOP });
        await servers.signIn(context);
        runs.push(await measure(await context.newPage(), `${servers.webUrl}${url}`, topLevel));
        await context.close();
      }
      const firstText = median(runs.map((run) => run.firstText));
      const ready = median(runs.map((run) => run.ready));
      const within = firstText < BUDGET.firstText && ready < BUDGET.ready;
      if (within) largestWithin = blocks;
      console.log(
        `${blocks.toLocaleString("en")} blocks (${topLevel.toLocaleString("en")} top-level):` +
          ` first text ${ms(firstText)}, ready ${ms(ready)}, load ${load}` +
          ` (runs: ${runs.map((run) => `${ms(run.firstText)} / ${ms(run.ready)}`).join(", ")})` +
          (within ? "" : ", over budget"),
      );
    }
    console.log(
      largestWithin === null
        ? "No measured size is within budget; measure smaller Pages before setting the default."
        : `pages.warnAboveBlocks default: ${largestWithin.toLocaleString("en")}`,
    );
  } finally {
    await browser.close();
    await servers.stop();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
