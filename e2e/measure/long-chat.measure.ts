// `bun run measure:long-chat` runs outside `check` and `ci`. It builds Web, opens a generated
// chat with the fake agent in a temporary Home, then removes the Home.
//
// At desktop and phone sizes, time each opening from the click until the newest message
// appears. Record when the first row appears, main-thread CPU time, long tasks, React
// commits, scripts loaded, and request timings. Report the median for each measurement.
//
// Open the chat just after Chats restarts (`cold`), in a fresh browser context while Chats
// is running (`new`), and by going back to the chat tab (`back`). Stream a reply with only
// the newest rows loaded. Scroll toward the first message and report frame times, jumps,
// and waits by row count. Count frames we couldn't check for jumps. Stream another reply
// with those rows loaded. Finally, time one reply with 20 steps in the same chat.
//
// Report total main-thread CPU time per streamed reply and the average per update. CPU time
// varies less with system load than frame times do, but the same code has used twice as much
// CPU time on a busier machine. To measure jumps, track the text in the middle of the chat,
// not the row's top.
//
// By default, generate 3,000 turns (`--turns`), stop at 500 loaded rows (`--rows`),
// time each opening 5 times (`--runs`), and use `--devices desktop,phone`. Each timing line shows
// system load because it affects the results.
import { mkdtemp, rm } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chatsStateFolder } from "@nido/core";
import { nestSegment } from "@nido/core/addresses";
import { buildSampleHome } from "@nido/core/testing";
import { type Browser, chromium, type Page } from "@playwright/test";
import { longChat, writeLongChat } from "../../packages/chats/src/testing/long-chat.js";
import { type NidoServers, serverEnv, startFakeChats, startNido } from "../support/nido-servers.js";
import {
  clickIn,
  installProbe,
  logNetwork,
  type NetworkLog,
  readProbe,
  type Request,
  waitForMarks,
  watchFor,
} from "./load-probe.js";
import { recordFrames, scrollUp, type Frames } from "./long-chat-frames.js";

const DEVICES = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
} as const;
type Device = keyof typeof DEVICES;
/** Median opening time limits in ms. */
const TARGETS = { cold: 300, new: 300, back: 100 };
type Opening = keyof typeof TARGETS;

const { values } = parseArgs({
  options: {
    turns: { type: "string", default: "3000" },
    rows: { type: "string", default: "500" },
    runs: { type: "string", default: "5" },
    devices: { type: "string", default: "desktop,phone" },
  },
});
const turns = Number(values.turns);
const rows = Number(values.rows);
const runs = Number(values.runs);
const isDevice = (value: string): value is Device => Object.hasOwn(DEVICES, value);
const askedDevices = values.devices.split(",");
const devices = askedDevices.filter(isDevice);
if (
  ![turns, rows, runs].every((value) => Number.isInteger(value) && value > 0) ||
  devices.length < askedDevices.length
) {
  console.error(
    "Unable to measure: --turns, --rows and --runs take positive whole numbers, --devices desktop,phone.",
  );
  process.exit(1);
}

const at = (values: number[], share: number) =>
  values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]!;
const median = (values: number[]) => at(values, 0.5);
const ms = (value: number) => `${Math.round(value).toLocaleString("en")} ms`;
const load = () => `load ${loadavg()[0]!.toFixed(1)}`;

const chatRow = `js:[...document.querySelectorAll('ul[aria-label="Chats"] li button')].find((row) => row.textContent.includes("A long chat"))`;
/** Use a scroll position past the top as a sign the newest messages are in view. */
const newestShows = `(() => {
  const scroller = [...document.querySelectorAll("p[data-row-id]")].at(-1)?.closest(".overflow-y-auto");
  return scroller != null && scroller.clientHeight > 0 && scroller.scrollTop > 0;
})()`;

/** True when any part of a chat row is on screen. */
const rowShows = `[...document.querySelectorAll("[data-row-id]")].some((row) => {
  const { top, bottom } = row.getBoundingClientRect();
  return bottom > top && bottom > 0 && top < innerHeight;
})`;

type OpenPage = { page: Page; network: NetworkLog; cpu: () => Promise<number> };
/** One opening, timed in ms from the click. */
type Opened = {
  total: number;
  firstRow: number;
  cpu: number;
  longTasks: number[];
  commits: number;
  requests: Request[];
};

/** Measure what happens between the click and the newest message appearing. */
async function openChat({ page, network, cpu }: OpenPage, target: string): Promise<Opened> {
  await watchFor(page, "newest", newestShows);
  await watchFor(page, "firstRow", rowShows);
  const cpuBefore = await cpu();
  const clicked = await clickIn(page, target);
  // Poll often to limit how much CPU time we count after the newest message appears.
  if (!(await waitForMarks(page, ["newest", "firstRow"], 60_000, 10))) {
    throw new Error("The long chat didn't open.");
  }
  const cpuTime = (await cpu()) - cpuBefore;
  // Give the browser time to report long tasks and completed requests.
  await page.waitForTimeout(300);
  const { marks, longTasks, commitTimes } = await readProbe(page);
  const shown = marks.newest!;
  const inOpening = (time: number) => time >= clicked && time <= shown;
  const origin = await page.evaluate(() => performance.timeOrigin);
  return {
    total: shown - clicked,
    firstRow: marks.firstRow! - clicked,
    cpu: cpuTime,
    longTasks: longTasks
      .filter(([start]) => inOpening(start))
      .map(([start, duration]) => Math.min(duration, shown - start)),
    commits: commitTimes.filter(inOpening).length,
    requests: network
      .take(origin + clicked)
      .filter(({ start }) => start >= 0 && start <= shown - clicked),
  };
}

const isScript = ({ url }: Request) => new URL(url).pathname.endsWith(".js");
/** The path without the Nest and chat IDs. `(older)` marks a request for older messages. */
function requestName({ url }: Request): string {
  const { pathname, searchParams } = new URL(url);
  const path = pathname
    .replace(/^\/v1\/nests\/[^/]+/, "")
    .replace(/CONV-[0-9a-f]+/g, ":chat")
    .replace(/^$/, "/");
  return searchParams.has("before") ? `${path} (older)` : path;
}

const kilobytes = (bytes: number) => `${(bytes / 1_000).toFixed(1)} kB`;

/** Medians for each part of an opening. */
function openingLines(opened: Opened[]): string[] {
  const of = (read: (opening: Opened) => number) => median(opened.map(read));
  const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);
  const lines = [
    `first row ${ms(of(({ firstRow }) => firstRow))}, CPU ${ms(of(({ cpu }) => cpu))}, ` +
      `long tasks ${ms(of(({ longTasks }) => sum(longTasks)))} in ` +
      `${of(({ longTasks }) => longTasks.length)}, commits ${of(({ commits }) => commits)}`,
  ];
  const scripts = opened.map(({ requests }) => requests.filter(isScript));
  lines.push(
    `scripts: ${median(scripts.map((each) => each.length))}, ` +
      kilobytes(median(scripts.map((each) => sum(each.map(({ bytes }) => bytes))))),
  );
  // Number repeated requests so each has its own median across runs.
  const byName = new Map<string, Request[]>();
  for (const { requests } of opened) {
    const seen = new Map<string, number>();
    for (const request of requests) {
      if (isScript(request)) continue;
      const base = requestName(request);
      const place = (seen.get(base) ?? 0) + 1;
      seen.set(base, place);
      const name = place === 1 ? base : `${base} #${place}`;
      byName.set(name, [...(byName.get(name) ?? []), request]);
    }
  }
  for (const [name, requests] of byName) {
    const time = (read: (request: Request) => number | null) => {
      const known = requests.map(read).filter((value) => value !== null);
      return known.length > 0 ? ms(median(known)) : "none";
    };
    lines.push(
      `${name}: asked at ${time(({ start }) => start)}, first byte ${time(({ firstByte }) => firstByte)}, ` +
        `end ${time(({ end }) => end)}, ${kilobytes(median(requests.map(({ bytes }) => bytes)))}` +
        (requests.length < opened.length ? ` (${requests.length} of ${opened.length} runs)` : ""),
    );
  }
  return lines;
}

async function openNest(
  browser: Browser,
  device: Device,
  nido: NidoServers,
  url: string,
): Promise<OpenPage> {
  const context = await browser.newContext(DEVICES[device]);
  await nido.signIn(context);
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  const network = await logNetwork(context, page);
  await page.goto(url);
  if (device === "phone") await page.getByRole("button", { name: "Open left panel" }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  await page.locator('ul[aria-label="Chats"] li button').first().waitFor();
  // Give the page time to finish loading.
  await page.waitForTimeout(1_000);
  return { page, network, cpu: await cpuClock(page) };
}

function frameLine({ rows, frames, jumps, unchecked, waited }: Frames): string {
  const slow = frames.filter((frame) => frame > 50).length;
  return (
    `${rows.toLocaleString("en")} rows: frames ${ms(median(frames))} median, ` +
    `${ms(at(frames, 0.95))} at 95%, ${ms(Math.max(...frames))} longest, ` +
    `${slow} of ${frames.length} over 50 ms`
  ).concat(
    jumps.length > 0 ? `, ${jumps.length} jumps up to ${Math.max(...jumps.map(Math.abs))}px` : "",
    unchecked > 0 ? `, ${unchecked} not checked for jumps` : "",
    waited > 0 ? `, waited ${ms(waited)} at the top` : "",
  );
}

/** API URL and sign-in headers for one chat. */
type Thread = { url: string; headers: NidoServers["programHeaders"] };

/** Send via the API to exclude typing time and return the turn ID. */
async function send(thread: Thread, text: string): Promise<string> {
  const sent = await fetch(`${thread.url}/messages`, {
    method: "POST",
    headers: { ...thread.headers, "content-type": "application/json" },
    body: JSON.stringify({ key: crypto.randomUUID(), text }),
  });
  if (!sent.ok) throw new Error(`Unable to send a message: ${sent.status}.`);
  return ((await sent.json()) as { turnId: string }).turnId;
}

/**
 * Both timings start when the message is sent. The turn's end time is recorded before the
 * final transcript write finishes. The page shows Stop until the chat goes idle after that write.
 * Polling can delay detection of the idle state by up to about 200ms.
 */
async function timeReply(
  thread: Thread,
  text: string,
  seconds: number,
): Promise<{ ended: number; idle: number }> {
  const read = async <Answer>(url: string) =>
    (await (await fetch(url, { headers: thread.headers })).json()) as Answer;
  const sentAt = Date.now();
  const turnId = await send(thread, text);
  while (Date.now() - sentAt < seconds * 1_000) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { thread: now } = await read<{ thread: { state: string } }>(thread.url);
    if (now.state !== "idle") continue;
    const idle = Date.now() - sentAt;
    // The chat can still be idle before the reply starts. Check this turn's end time
    // so the wait between polls doesn't count toward the reply time.
    const { turns } = await read<{ turns: { id: string; endedAt: string | null }[] }>(
      `${thread.url}/timeline`,
    );
    const endedAt = turns.find(({ id }) => id === turnId)?.endedAt;
    if (endedAt) return { ended: Date.parse(endedAt) - sentAt, idle };
  }
  throw new Error(`The agent didn't answer within ${seconds}s.`);
}

/** Read the main thread's total CPU time in ms. */
async function cpuClock(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable", { timeDomain: "threadTicks" });
  return async () => {
    const { metrics } = await session.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "TaskDuration")!.value * 1_000;
  };
}

/** Treat missing marks as seen so the probe skips its page searches during streaming. */
const stopWatching = (page: Page) =>
  page.evaluate(() => {
    const record = window.__loadProbe!;
    record.marks = new Proxy(record.marks, { get: (marks, name: string) => marks[name] ?? 0 });
  });

/** Report frame times and average main-thread CPU time per update. */
async function measureStream({ page, cpu }: OpenPage, thread: Thread): Promise<string> {
  await stopWatching(page);
  const started = { cpu: await cpu(), commits: (await readProbe(page)).commits };
  const [frames] = await Promise.all([
    recordFrames(page, "Part 1 of", "Part 100 of this reply ends here."),
    send(thread, "stream"),
  ]);
  const updates = (await readProbe(page)).commits - started.commits;
  const total = (await cpu()) - started.cpu;
  const each = updates > 0 ? `${(total / updates).toFixed(1)} ms for each of ` : "";
  return `${frameLine(frames)}, CPU ${ms(total)}, ${each}${updates} updates`;
}

const dir = await mkdtemp(join(tmpdir(), "nido-measure-"));
const cleanups = [() => rm(dir, { recursive: true, force: true })];
try {
  const { homePath, nests } = await buildSampleHome(join(dir, "home"), { variant: "full" });
  const nest = nests[0]!;
  const config = join(dir, "config");
  const stateFolder = chatsStateFolder(homePath, { env: await serverEnv(homePath, config) });
  if (stateFolder === null) throw new Error("No state folder for the Chats service.");
  const image = `/v1/nests/${nest.id}/raw?path=resources/samples/photo.png`;
  const chat = longChat({ turns, image });
  await writeLongChat(chat, { id: nest.id, path: nest.path, stateFolder });

  const nido = await startNido(homePath, config, { web: "preview" });
  cleanups.unshift(nido.stop);
  const browser = await chromium.launch();
  cleanups.unshift(() => browser.close());
  let stopChats = await startFakeChats(homePath, config);
  cleanups.unshift(() => stopChats());
  const nestUrl = `${nido.webUrl}/n/${nestSegment(nest.displayName, nest.id)}`;
  const thread = {
    url: `${nido.webUrl}/v1/nests/${nest.id}/chats/threads/${chat.transcript.head.id}`,
    headers: nido.programHeaders,
  };
  console.log(`A chat of ${turns.toLocaleString("en")} turns.`);

  for (const device of devices) {
    const opened: Record<Opening, Opened[]> = { cold: [], new: [], back: [] };
    for (let run = 0; run < runs; run++) {
      await stopChats();
      stopChats = await startFakeChats(homePath, config);
      for (const opening of ["cold", "new"] as const) {
        const nestPage = await openNest(browser, device, nido, nestUrl);
        const { page } = nestPage;
        opened[opening].push(await openChat(nestPage, chatRow));
        if (opening === "new") {
          await page.waitForTimeout(1_500);
          await clickIn(page, '[aria-label="Breadcrumb"] a');
          await page.waitForTimeout(1_500);
          opened.back.push(await openChat(nestPage, 'button[aria-label="Go back"]'));
        }
        await page.context().close();
      }
    }
    for (const opening of ["cold", "new", "back"] as const) {
      const totals = opened[opening].map(({ total }) => total);
      const time = median(totals);
      console.log(
        `${device}, open ${opening}: ${ms(time)}${time < TARGETS[opening] ? "" : `, over ${ms(TARGETS[opening])}`}` +
          ` (runs: ${totals.map(ms).join(", ")}), ${load()}`,
      );
      for (const line of openingLines(opened[opening])) console.log(`  ${line}`);
    }

    // Leave the first reply out of the results because the agent also reads the chat.
    await timeReply(thread, "hello", 60);
    const nestPage = await openNest(browser, device, nido, nestUrl);
    const { page } = nestPage;
    await openChat(nestPage, chatRow);
    await page.waitForTimeout(1_500);
    console.log(`${device}, stream with ${await measureStream(nestPage, thread)}, ${load()}`);
    for (const part of await scrollUp(page, rows, 100)) {
      console.log(`${device}, scroll to ${frameLine(part)}, ${load()}`);
    }
    console.log(`${device}, stream with ${await measureStream(nestPage, thread)}, ${load()}`);
    await page.context().close();
  }
  // Wait for the previous streamed reply to end before timing the 20-step reply.
  await timeReply(thread, "hello", 60);
  const { ended, idle } = await timeReply(thread, "many-steps", 300);
  console.log(`A reply with 20 steps: ends at ${ms(ended)}, idle at ${ms(idle)}, ${load()}`);
} finally {
  for (const cleanup of cleanups) await cleanup();
}
