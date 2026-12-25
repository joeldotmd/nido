// What typing and saving cost on a Page: the time per keystroke in the browser, and for each save
// the save's own time, the API's and the background monitor's processor time, the Web's requests,
// and the Nest's catalog index rewritten. `page-typing.measure.ts` runs it on large Pages and in a
// large table's cell, and a journey runs both small.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Page, Request } from "@playwright/test";

/** The processor time a process has used so far, in ms, or null where it can't be read. */
export type ProcessClock = () => number | null;

let ticksPerSecond: number | undefined;

/**
 * Reads a process's processor time, user and system, from Linux's process table, which Node can't
 * give for another process. Null on other systems; the other numbers are measured there too.
 */
export function processClock(pid: number | undefined): ProcessClock | null {
  if (pid === undefined || process.platform !== "linux") return null;
  ticksPerSecond ??= Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));
  const ticks = ticksPerSecond;
  return () => {
    try {
      // The fields after the name, which is in brackets and may hold spaces.
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      // utime and stime are fields 14 and 15 of the whole line, 12 and 13 after the name.
      return ((Number(fields[11]) + Number(fields[12])) / ticks) * 1_000;
    } catch {
      return null;
    }
  };
}

/** One save: the keys typed before it and what it cost. */
export type SaveRun = {
  /** Each key's time, from the key press to the frame after the Page took it, in ms. */
  keystrokes: number[];
  /** The save requests the keys led to; one when the Page saves once after typing pauses. */
  saves: number;
  /** The save request's time, from sent to answered, in ms. */
  saveMs: number;
  /** The API's processor time from the first key until everything went quiet, or null. */
  apiBusyMs: number | null;
  /** The background monitor's processor time over the same span, or null without one. */
  monitorBusyMs: number | null;
  /** The Web's requests over the same span, the save included, and the bytes they brought. */
  requests: number;
  requestBytes: number;
  /** Each of those requests: its method and path, with IDs left out, and its bytes. */
  requestList: { request: string; bytes: number }[];
  /** The Nest's catalog index's size when the save led to its rewrite; null when it wasn't. */
  catalogBytes: number | null;
};

type Options = {
  /** The Page's address in the Web app, such as `/n/Personal-…/p/notes-…`. */
  url: string;
  /** The Page's Nest's folder, where the catalog index is. */
  nestPath: string;
  api: ProcessClock | null;
  monitor: ProcessClock | null;
  /** How many saves to measure, each after typing `keys` at the same place. */
  saves: number;
  keys: string;
  /**
   * Where the keys go: the start of the Page's first paragraph (the default), or of the first
   * cell in its first table's middle row.
   */
  place?: "paragraph" | "cell";
};

const SAVE_PATH = "/items/document/edits";
// How long nothing may happen before a save counts as done: longer than the monitor's wait of
// 250ms after a change, so its catalog refresh and what follows it are counted with the save.
const QUIET_MS = 1_500;
// About a fast typist's pace, slow enough that each key gets its own frame.
const KEY_DELAY_MS = 80;

/** The catalog index's size and modified time, or null when there's none yet. */
function catalogStat(nestPath: string): { size: number; mtimeMs: number } | null {
  try {
    const stat = statSync(join(nestPath, ".nido", "catalog", "index.json"));
    return { size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

/** Waits until no request is open and none has started or ended for `QUIET_MS`. */
async function quiet(page: Page, open: Set<Request>, lastActivity: () => number): Promise<void> {
  for (;;) {
    await page.waitForTimeout(100);
    if (open.size === 0 && Date.now() - lastActivity() >= QUIET_MS) return;
  }
}

/**
 * The caller must set `pages.warnAboveBlocks` to 0 or above the Page size to avoid a prompt. At
 * `url`, start in the first paragraph or the cell named by `place`. Type `keys` and wait for the
 * save and follow-up work each time, for `saves` rounds.
 */
export async function measureSaves(page: Page, options: Options): Promise<SaveRun[]> {
  // Each key's time: from the key's event to a task after the next frame, so the Page's work for
  // the key and the frame that shows it are both in it.
  // Count only keys pressed since the reset. A callback for an earlier key, such as
  // Home before the first round, can finish after the new round starts.
  await page.addInitScript(() => {
    Reflect.set(window, "nidoKeyTimes", []);
    Reflect.set(window, "nidoKeysSince", 0);
    document.addEventListener(
      "keydown",
      (event) => {
        const start = event.timeStamp;
        requestAnimationFrame(() =>
          setTimeout(() => {
            const times: unknown = Reflect.get(window, "nidoKeyTimes");
            const since: unknown = Reflect.get(window, "nidoKeysSince");
            if (Array.isArray(times) && typeof since === "number" && start >= since) {
              times.push(performance.now() - start);
            }
          }),
        );
      },
      { capture: true },
    );
  });
  const open = new Set<Request>();
  let activity = Date.now();
  const finished: Request[] = [];
  // The streams the Page follows changes with stay open; they're not a save's requests.
  const counted = (request: Request) => !new URL(request.url()).pathname.endsWith("/events");
  page.on("request", (request) => {
    if (!counted(request)) return;
    open.add(request);
    activity = Date.now();
  });
  const done = (request: Request) => {
    if (!counted(request)) return;
    open.delete(request);
    finished.push(request);
    activity = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);

  await page.goto(options.url);
  const content = page.locator(".nido-page-content .ProseMirror");
  const paragraph = content.locator("> p").first();
  const rows = content.locator("table tr");
  await (options.place === "cell" ? rows.first() : paragraph).waitFor();
  await quiet(page, open, () => activity);
  const target =
    options.place === "cell"
      ? rows
          .nth(Math.floor((await rows.count()) / 2))
          .locator("td")
          .first()
      : paragraph;
  // The start of its text, clear of a link; inside a cell's padding.
  await target.click({ position: options.place === "cell" ? { x: 8, y: 8 } : { x: 1, y: 4 } });
  await page.keyboard.press("Home");

  const runs: SaveRun[] = [];
  for (let n = 0; n < options.saves; n++) {
    finished.length = 0;
    await page.evaluate(() => {
      Reflect.set(window, "nidoKeyTimes", []);
      Reflect.set(window, "nidoKeysSince", performance.now());
    });
    const catalogBefore = catalogStat(options.nestPath);
    const apiBefore = options.api?.() ?? null;
    const monitorBefore = options.monitor?.() ?? null;
    await page.keyboard.type(options.keys, { delay: KEY_DELAY_MS });
    await page.waitForResponse((response) => response.url().includes(SAVE_PATH));
    await quiet(page, open, () => activity);
    const apiAfter = options.api?.() ?? null;
    const monitorAfter = options.monitor?.() ?? null;
    const catalogAfter = catalogStat(options.nestPath);
    const keystrokes = await page.evaluate(() => {
      const times: unknown = Reflect.get(window, "nidoKeyTimes");
      return Array.isArray(times) ? times.filter((time) => typeof time === "number") : [];
    });
    const saves = finished.filter((request) => request.url().includes(SAVE_PATH));
    const sizes = await Promise.all(finished.map((request) => request.sizes()));
    const timing = saves[0]!.timing();
    runs.push({
      keystrokes,
      saves: saves.length,
      saveMs: timing.responseEnd,
      apiBusyMs: apiBefore === null || apiAfter === null ? null : apiAfter - apiBefore,
      monitorBusyMs:
        monitorBefore === null || monitorAfter === null ? null : monitorAfter - monitorBefore,
      requests: finished.length,
      requestBytes: sizes.reduce((sum, size) => sum + size.responseBodySize, 0),
      requestList: finished.map((request, index) => ({
        request: `${request.method()} ${new URL(request.url()).pathname.replace(/\/(nests|items)\/[0-9a-f-]{20,}/gu, "/$1/…")}`,
        bytes: sizes[index]!.responseBodySize,
      })),
      catalogBytes:
        catalogAfter !== null && catalogAfter.mtimeMs !== catalogBefore?.mtimeMs
          ? catalogAfter.size
          : null,
    });
  }
  return runs;
}
