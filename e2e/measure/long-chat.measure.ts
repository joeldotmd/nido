// `bun run measure:long-chat` runs outside `check` and `ci`. It builds Web, opens a generated
// chat with the fake agent in a temporary Home, then removes the Home.
//
// At desktop and phone sizes, time each click until the newest message appears. `cold` starts just
// after Chats restarts, `new` uses a fresh browser context with Chats running, and `back`
// returns to the chat tab. Stream a reply with only the newest rows loaded. Scroll toward
// the first message, reporting frame times, jumps, and waits by row count. Count frames we
// couldn't check for jumps. Stream another reply with all those rows loaded.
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
import { serverEnv, startFakeChats, startNido } from "../support/nido-servers.js";
import { clickIn, installProbe, readProbe, waitForMarks, watchFor } from "./load-probe.js";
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

/** Time from clicking `target` until the newest message appears. */
async function openChat(page: Page, name: string, target: string): Promise<number> {
  await watchFor(page, name, newestShows);
  const clicked = await clickIn(page, target);
  if (!(await waitForMarks(page, [name], 60_000))) throw new Error("The long chat didn't open.");
  return (await readProbe(page)).marks[name]! - clicked;
}

async function openNest(browser: Browser, device: Device, url: string): Promise<Page> {
  const context = await browser.newContext(DEVICES[device]);
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  await page.goto(url);
  if (device === "phone") await page.getByRole("button", { name: "Open left panel" }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  await page.locator('ul[aria-label="Chats"] li button').first().waitFor();
  // Give the page time to finish loading.
  await page.waitForTimeout(1_000);
  return page;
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

/** Send via the API to exclude typing time. */
async function send(threadUrl: string, text: string) {
  const sent = await fetch(`${threadUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: crypto.randomUUID(), text }),
  });
  if (!sent.ok) throw new Error(`Unable to send a message: ${sent.status}.`);
}

/** Skip timing the first message after a restart because the agent also reads the chat. */
async function wakeAgent(threadUrl: string) {
  await send(threadUrl, "hello");
  for (let tries = 0; tries < 300; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { thread } = (await (await fetch(threadUrl)).json()) as { thread: { state: string } };
    if (thread.state === "idle") return;
  }
  throw new Error("The agent didn't answer within 60s.");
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
async function measureStream(page: Page, threadUrl: string): Promise<string> {
  await stopWatching(page);
  const cpu = await cpuClock(page);
  const started = { cpu: await cpu(), commits: (await readProbe(page)).commits };
  const [frames] = await Promise.all([
    recordFrames(page, "Part 1 of", "Part 100 of this reply ends here."),
    send(threadUrl, "stream"),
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
  const threadUrl = `${nido.webUrl}/v1/nests/${nest.id}/chats/threads/${chat.transcript.head.id}`;
  console.log(`A chat of ${turns.toLocaleString("en")} turns.`);

  for (const device of devices) {
    const times: Record<Opening, number[]> = { cold: [], new: [], back: [] };
    for (let run = 0; run < runs; run++) {
      await stopChats();
      stopChats = await startFakeChats(homePath, config);
      for (const opening of ["cold", "new"] as const) {
        const page = await openNest(browser, device, nestUrl);
        times[opening].push(await openChat(page, opening, chatRow));
        if (opening === "new") {
          await page.waitForTimeout(1_500);
          await clickIn(page, '[aria-label="Breadcrumb"] a');
          await page.waitForTimeout(1_500);
          times.back.push(await openChat(page, "back", 'button[aria-label="Go back"]'));
        }
        await page.context().close();
      }
    }
    for (const opening of ["cold", "new", "back"] as const) {
      const time = median(times[opening]);
      console.log(
        `${device}, open ${opening}: ${ms(time)}${time < TARGETS[opening] ? "" : `, over ${ms(TARGETS[opening])}`}` +
          ` (runs: ${times[opening].map(ms).join(", ")}), ${load()}`,
      );
    }

    await wakeAgent(threadUrl);
    const page = await openNest(browser, device, nestUrl);
    await openChat(page, "open", chatRow);
    await page.waitForTimeout(1_500);
    console.log(`${device}, stream with ${await measureStream(page, threadUrl)}, ${load()}`);
    for (const part of await scrollUp(page, rows, 100)) {
      console.log(`${device}, scroll to ${frameLine(part)}, ${load()}`);
    }
    console.log(`${device}, stream with ${await measureStream(page, threadUrl)}, ${load()}`);
    await page.context().close();
  }
} finally {
  for (const cleanup of cleanups) await cleanup();
}
