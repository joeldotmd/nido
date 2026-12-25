/**
 * `bun run shots <folder>`: builds Storybook once and saves a picture of each story in
 * `apps/web/.storybook/shot-list.ts`, in Light and Dark, to `<folder>/<name>.<size>.<theme>.png`
 * (`<name>.rhea.<size>.<theme>.png` in the Rhea style template, `.vega.`, `.nova.`, `.maia.`,
 * `.mira.` or `.lyra.` in the others, and `.small.` or `.large.` after it at another Size).
 * Two runs of the same code on one machine give the same files; `bun run shots:compare` lists the
 * pictures that differ.
 */
import { chromium, type Browser } from "@playwright/test";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { shotList, shotSizes, type Shot } from "../apps/web/.storybook/shot-list.js";

const themes = ["light", "dark"] as const;
/** Every page's clock reads this time, so dates shown as "3 days ago" don't change between runs. */
const fixedTime = new Date("2026-06-15T12:00:00Z");
const storyTimeout = 30_000;

const repositoryDirectory = path.resolve(import.meta.dirname, "..");
const webDirectory = path.join(repositoryDirectory, "apps/web");

/**
 * Each picture's file name. A template other than Luma, the default, is named in it, and a Size
 * other than Normal after it.
 */
export function shotFileName(shot: Shot, theme: string): string {
  const template = shot.template && shot.template !== "luma" ? `.${shot.template}` : "";
  const setting = shot.sizeSetting && shot.sizeSetting !== "normal" ? `.${shot.sizeSetting}` : "";
  return `${shot.name ?? shot.story}${template}${setting}.${shot.size ?? "component"}.${theme}.png`;
}

/**
 * The Storybook globals in a picture's address: its theme and template, without motion, and its
 * Size when it isn't Normal.
 */
export function shotGlobals(shot: Shot, theme: string): string {
  const globals = [`theme:${theme}`, "motion:reduced", `styleTemplate:${shot.template ?? "luma"}`];
  if (shot.sizeSetting && shot.sizeSetting !== "normal") globals.push(`size:${shot.sizeSetting}`);
  return globals.join(";");
}

/** Problems with the list: a story Storybook doesn't have, or two entries that would share a file. */
export function checkShotList(shots: readonly Shot[], storyIds: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const shot of shots) {
    if (!storyIds.has(shot.story)) problems.push(`No story with the id ${shot.story}.`);
    const name = shotFileName(shot, "");
    if (names.has(name)) problems.push(`Two entries are both named ${name.slice(0, -5)}.`);
    names.add(name);
  }
  return problems;
}

async function buildStorybook(outputDirectory: string): Promise<void> {
  console.log("Building Storybook…");
  const build = Bun.spawn(["bunx", "storybook", "build", "--quiet", "-o", outputDirectory], {
    cwd: webDirectory,
    env: { ...process.env, NIDO_STORYBOOK_SHOTS: "1" },
    stdout: "ignore",
    stderr: "inherit",
  });
  if ((await build.exited) !== 0) throw new Error("The Storybook build failed.");
}

type IndexEntry = { id: string; type: string };

function isIndexEntry(value: unknown): value is IndexEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "type" in value &&
    typeof value.type === "string"
  );
}

async function readStoryIds(storybookDirectory: string): Promise<Set<string>> {
  const index: unknown = await Bun.file(path.join(storybookDirectory, "index.json")).json();
  const entries =
    typeof index === "object" && index !== null && "entries" in index ? index.entries : {};
  return new Set(
    Object.values(typeof entries === "object" && entries !== null ? entries : {})
      .filter(isIndexEntry)
      .filter((entry) => entry.type === "story")
      .map((entry) => entry.id),
  );
}

/** Serves the built Storybook on a free port. */
function serveStorybook(storybookDirectory: string) {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      const file = Bun.file(path.join(storybookDirectory, path.normalize(pathname)));
      if (pathname.endsWith("/") || !(await file.exists())) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(file);
    },
  });
}

/** Each error's first line, as errors from Testing Library go on to print the whole page. */
function firstLines(errors: string[]): string {
  return errors.map((error) => error.split("\n")[0]).join("; ");
}

type StoryState = { finished: boolean; renderErrors: string[]; playErrors: string[] };

declare global {
  /** What `watchStory` has seen of the story on the page. */
  var __nidoShot: StoryState | undefined;
}

/**
 * Runs in the page before Storybook: records the story's failures from Storybook's own events. A
 * failed play function doesn't show Storybook's error page, so nothing else on the page says so.
 */
function watchStory() {
  type Channel = { on(event: string, listener: (payload: unknown) => void): void };
  const state: StoryState = { finished: false, renderErrors: [], playErrors: [] };
  globalThis.__nidoShot = state;
  // Runs in the page on its own, so its checks can't use helpers from this file.
  const describe = (payload: unknown) => {
    if (typeof payload === "object" && payload !== null) {
      if ("message" in payload && typeof payload.message === "string") return payload.message;
      if ("description" in payload && typeof payload.description === "string") {
        return payload.description;
      }
    }
    return JSON.stringify(payload);
  };
  const watched = new WeakSet<object>();
  let current: Channel | undefined;
  Object.defineProperty(globalThis, "__STORYBOOK_ADDONS_CHANNEL__", {
    configurable: true,
    get: () => current,
    set(channel: Channel) {
      current = channel;
      if (!channel || watched.has(channel)) return;
      watched.add(channel);
      for (const event of ["storyThrewException", "storyErrored"]) {
        channel.on(event, (payload) => state.renderErrors.push(describe(payload)));
      }
      channel.on("storyMissing", () => state.renderErrors.push("Storybook has no such story."));
      channel.on("playFunctionThrewException", (payload) =>
        state.playErrors.push(describe(payload)),
      );
      channel.on("unhandledErrorsWhilePlaying", (payload) => {
        for (const error of Array.isArray(payload) ? payload : [])
          state.playErrors.push(describe(error));
      });
      channel.on("storyFinished", () => (state.finished = true));
    },
  });
}

/**
 * Save one picture. Throw if the story fails to render or never finishes. Return play failures but
 * still save the picture. A repeated failure may be specific to story tests, so compare screenshots
 * to check its effect.
 */
async function takeShot(
  browser: Browser,
  baseUrl: string,
  shot: Shot,
  theme: string,
  file: string,
): Promise<string[]> {
  const context = await browser.newContext({
    viewport: shotSizes[shot.size ?? "component"],
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(storyTimeout);
    await page.clock.setFixedTime(fixedTime);
    await page.addInitScript(watchStory);
    const globals = shotGlobals(shot, theme);
    await page.goto(`${baseUrl}/iframe.html?id=${shot.story}&viewMode=story&globals=${globals}`);

    // Wait for Storybook to finish the story, play function included.
    await page.waitForFunction(
      () =>
        globalThis.__nidoShot?.finished || (globalThis.__nidoShot?.renderErrors.length ?? 0) > 0,
    );
    const state = await page.evaluate(() => globalThis.__nidoShot);
    if (!state) throw new Error("The page lost track of the story.");
    const { renderErrors, playErrors } = state;
    if (renderErrors.length > 0) throw new Error(`The story failed: ${firstLines(renderErrors)}`);

    if (shot.click)
      await page
        .locator(shot.click)
        .first()
        .click({
          button: shot.rightClick ? "right" : "left",
        });
    if (shot.hover) await page.locator(shot.hover).first().hover();
    if (shot.waitFor) await page.locator(shot.waitFor).first().waitFor({ state: "visible" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: file, fullPage: true, animations: "disabled", caret: "hide" });
    return playErrors;
  } finally {
    await context.close();
  }
}

async function main(folderArgument: string | undefined): Promise<number> {
  if (!folderArgument) {
    console.error("Usage: bun run shots <folder>");
    return 2;
  }
  const folder = path.resolve(folderArgument);
  const existing = await readdir(folder).catch(() => []);
  if (existing.length > 0) {
    console.error(`${folder} isn't empty. Pick a new folder, or empty this one.`);
    return 2;
  }
  await mkdir(folder, { recursive: true });

  const storybookDirectory = path.join(folder, "storybook");
  await buildStorybook(storybookDirectory);
  const problems = checkShotList(shotList, await readStoryIds(storybookDirectory));
  if (problems.length > 0) {
    console.error(["The shot list has problems:", ...problems].join("\n  "));
    return 1;
  }

  const server = serveStorybook(storybookDirectory);
  // Chromium draws the page in tiles, on several threads, and in color or gray text depending on
  // its layers at that moment, so two runs could differ by a few pixels. One raster thread, whole
  // tiles and gray text draw the same pixels every time.
  const browser = await chromium.launch({
    args: [
      "--disable-lcd-text",
      "--disable-partial-raster",
      "--disable-gpu-rasterization",
      "--num-raster-threads=1",
    ],
  });
  const baseUrl = server.url.origin;
  const failed: string[] = [];
  try {
    for (const shot of shotList) {
      for (const theme of themes) {
        const name = shotFileName(shot, theme);
        try {
          const file = path.join(folder, name);
          let playErrors = await takeShot(browser, baseUrl, shot, theme, file);
          // On a busy machine, a play function can run out of time once; a failure that repeats is
          // a check the built Storybook doesn't meet.
          if (playErrors.length > 0)
            playErrors = await takeShot(browser, baseUrl, shot, theme, file);
          if (playErrors.length === 0) console.log(`✓ ${name}`);
          else console.log(`✓ ${name}, though its play function failed: ${firstLines(playErrors)}`);
        } catch (error) {
          failed.push(name);
          console.error(`✗ ${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  } finally {
    await browser.close();
    await server.stop(true);
  }

  const total = shotList.length * themes.length;
  console.log(`\n${total - failed.length} of ${total} pictures saved in ${folder}.`);
  if (failed.length > 0) {
    console.error(`Failed: ${failed.join(", ")}`);
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv[2]));
