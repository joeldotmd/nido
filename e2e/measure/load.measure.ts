// Run with `bun run measure:load`; it isn't part of `check` or `ci`. It builds Web first, then
// times the API-served build in a real browser as with `bun run start`. It uses temporary Homes of
// increasing size (`load-homes.ts`) and removes the temporary folder afterward. It never touches
// your Home.
//
// Measure the Nest, folder, Page and long Page cold (fresh API and browser) and warm (same address
// again). Record first paint, first skeleton, content, long tasks, React commits, requests and
// their sizes, cancellations and repeats. Measure the time from click to display for sidebar
// contexts, folder expansion, opening folders and Pages from the sidebar, and Chats with the fake
// service. Time API routes with and without the Nest's change stream.
//
// The Markdown tables show medians and the machine's load average. Compare runs at similar loads.
// `--out <file>` adds one JSON line per run. Desktop uses 1280×800. Phone uses 390×844, 4× CPU
// slowdown, 40ms round trips and 20 Mbit/s downloads.
//
// Choose `--sizes S,M,L,XL` (default S,L, API only for XL), `--devices desktop,phone`, `--flows
// nest,folder,page,longpage,sidebars,chats` and `--runs <n>` (default 3). `--api` enables route
// timings and defaults on without `--flows`.
import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, rm, stat } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Browser, chromium, devices as playwrightDevices } from "@playwright/test";
import { type NidoServers, startFakeChats, startNido } from "../support/nido-servers.js";
import { buildLoadHome, type LoadHome, SIZES, type Size } from "./load-homes.js";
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

const REPO = new URL("../..", import.meta.url).pathname;
const BUILT = join(REPO, "apps/web/dist");
const FLOWS = ["nest", "folder", "page", "longpage", "sidebars", "chats"] as const;
type Flow = (typeof FLOWS)[number];
const DEVICES = {
  desktop: { context: { viewport: { width: 1280, height: 800 } }, cpu: 1, network: null },
  phone: {
    context: { ...playwrightDevices["Pixel 7"], viewport: { width: 390, height: 844 } },
    cpu: 4,
    // Bytes per second: 20 Mbit/s down, 10 up.
    network: { latency: 40, downloadThroughput: 2_500_000, uploadThroughput: 1_250_000 },
  },
} as const;
type Device = keyof typeof DEVICES;

const { values } = parseArgs({
  options: {
    sizes: { type: "string", default: "S,L" },
    devices: { type: "string", default: "desktop,phone" },
    flows: { type: "string" },
    api: { type: "boolean" },
    runs: { type: "string", default: "3" },
    out: { type: "string" },
  },
});
const isSize = (value: string): value is Size => SIZES.some((size) => size === value);
const isDevice = (value: string): value is Device =>
  Object.keys(DEVICES).some((device) => device === value);
const isFlow = (value: string): value is Flow => FLOWS.some((flow) => flow === value);
const askedSizes = values.sizes.split(",");
const askedDevices = values.devices.split(",");
const askedFlows = values.flows === undefined ? [...FLOWS] : values.flows.split(",");
const sizes = askedSizes.filter(isSize);
const devices = askedDevices.filter(isDevice);
const flows = askedFlows.filter(isFlow);
const timeApi = values.api ?? values.flows === undefined;
const runs = Number(values.runs);
if (
  sizes.length < askedSizes.length ||
  devices.length < askedDevices.length ||
  flows.length < askedFlows.length ||
  !Number.isInteger(runs) ||
  runs < 1
) {
  console.error(
    `Unable to measure: --sizes takes ${SIZES.join(",")}, --devices ${Object.keys(DEVICES).join(",")}, --flows ${FLOWS.join(",")}, and --runs a positive whole number.`,
  );
  process.exit(1);
}
if (!(await stat(join(BUILT, "index.html")).catch(() => null))) {
  console.error("Unable to measure: build the Web app first, with `bun run build:web`.");
  process.exit(1);
}

type LoadRow = {
  kind: "load";
  size: Size;
  device: Device;
  flow: Flow;
  run: number;
  visit: "cold" | "warm";
  load: number;
  shown: boolean;
  firstPaint: number | null;
  skeleton: number | null;
  content: number | null;
  skeletonGone: number | null;
  longTaskMs: number;
  commits: number;
  apiRequests: number;
  cancelledRequests: number;
  repeatedRequests: number;
  apiKB: number;
  scriptKB: number;
  requests: Request[];
};
type StepRow = {
  kind: "step";
  size: Size;
  device: Device;
  step: string;
  run: number;
  load: number;
  ms: number | null;
  longTaskMs: number;
  apiRequests: number;
  cancelledRequests: number;
  requests: Request[];
};
type ApiRow = {
  kind: "api";
  size: Size;
  entries: number;
  watched: boolean;
  route: string;
  load: number;
  status: number;
  kb: number;
  firstMs: number;
  medianMs: number | null;
};
type Row = LoadRow | StepRow | ApiRow;
const rows: Row[] = [];

async function keep(row: Row) {
  rows.push(row);
  if (values.out) await appendFile(values.out, `${JSON.stringify(row)}\n`);
}

const load1 = () => Math.round(loadavg()[0]! * 10) / 10;
const median = (numbers: number[]) =>
  numbers.length === 0 ? null : numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!;
const kb = (bytes: number) => Math.round(bytes / 1024);
const isApi = (request: Request) => new URL(request.url).pathname.startsWith("/v1/");
// The change streams stay open, so they never finish.
const isStream = (request: Request) => /\/events(\?|$)/.test(request.url);

/** API reads the page asked for, finished or not, and how many it cancelled. */
function readCounts(requests: Request[]) {
  const reads = requests.filter((request) => isApi(request) && !isStream(request));
  return {
    reads,
    apiRequests: reads.length,
    cancelledRequests: reads.filter((request) => request.cancelled).length,
  };
}

function requestCounts(requests: Request[]) {
  const { reads, apiRequests, cancelledRequests } = readCounts(requests);
  const urls = reads.map((request) => request.url);
  return {
    apiRequests,
    cancelledRequests,
    repeatedRequests: urls.length - new Set(urls).size,
    apiKB: kb(reads.reduce((sum, request) => sum + request.bytes, 0)),
    scriptKB: kb(
      requests
        .filter((request) => new URL(request.url).pathname.endsWith(".js"))
        .reduce((sum, request) => sum + request.bytes, 0),
    ),
  };
}

/** Waits until no API request has finished or stopped for `quietMs`. */
async function apiQuiet(network: NetworkLog, quietMs = 1500, maxMs = 30_000) {
  const started = Date.now();
  let finished = -1;
  let since = Date.now();
  while (Date.now() - started < maxMs) {
    const now = network.take().filter((request) => isApi(request) && request.end !== null).length;
    if (now !== finished) {
      finished = now;
      since = Date.now();
    } else if (Date.now() - since > quietMs) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function openBrowser(browser: Browser, servers: NidoServers, device: Device) {
  const { context: options, cpu, network: conditions } = DEVICES[device];
  const context = await browser.newContext(options);
  await servers.signIn(context);
  await context.addInitScript(installProbe);
  const page = await context.newPage();
  const network = await logNetwork(context, page);
  if (cpu > 1) await network.session.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  if (conditions) {
    await network.session.send("Network.emulateNetworkConditions", {
      offline: false,
      ...conditions,
    });
  }
  return { context, page, network };
}

async function restartApi(servers: NidoServers) {
  await servers.stopApi();
  await servers.startApi();
}

/** Opens `url` cold, on a fresh API and browser, then warm, in the same browser. */
async function measureLoad(
  browser: Browser,
  servers: NidoServers,
  home: LoadHome,
  device: Device,
  flow: Flow,
  run: number,
) {
  const targets: Partial<Record<Flow, { url: string; content: string; watch?: string }>> = {
    nest: { url: home.nestUrl, content: "contents" },
    folder: {
      url: `${home.nestUrl}/open?path=${encodeURIComponent(home.largeFolder ?? home.folder)}`,
      content: "contents",
    },
    page: { url: home.page.url, content: "pageText" },
  };
  if (home.longPage) {
    targets.longpage = {
      url: home.longPage.url,
      content: "pageReady",
      watch: `document.querySelector(".nido-page-content .ProseMirror")?.childElementCount === ${home.longPage.topLevel}`,
    };
  }
  const target = targets[flow];
  if (!target) return;
  await restartApi(servers);
  const { context, page, network } = await openBrowser(browser, servers, device);
  try {
    for (const visit of ["cold", "warm"] as const) {
      if (visit === "warm") await page.goto("about:blank");
      network.clear();
      await page.goto(servers.webUrl + target.url, { waitUntil: "commit" });
      if (target.watch) await watchFor(page, target.content, target.watch);
      const shown = await waitForMarks(page, ["shell", target.content]);
      await apiQuiet(network);
      const probe = await readProbe(page);
      const requests = network.take();
      await keep({
        kind: "load",
        size: home.size,
        device,
        flow,
        run,
        visit,
        load: load1(),
        shown,
        firstPaint: probe.firstPaint,
        skeleton: probe.marks.skeleton ?? null,
        content: probe.marks[target.content] ?? null,
        skeletonGone: probe.marks.skeletonGone ?? null,
        longTaskMs: Math.round(probe.longTasks.reduce((sum, [, duration]) => sum + duration, 0)),
        commits: probe.commits,
        ...requestCounts(requests),
        requests,
      });
      console.error(
        `${home.size} ${device} ${flow} #${run} ${visit}: content ${Math.round(probe.marks[target.content] ?? -1)} ms`,
      );
    }
  } finally {
    await context.close();
  }
}

// Expressions the page checks for, to time steps.
const tab = (n: number) =>
  `[role="tablist"][aria-label="Left panel views"] [role="tab"]:nth-child(${n})`;
const rowsIn = (nav: string) =>
  `document.querySelector('nav[aria-label="${nav}"] [role="listitem"]') !== null`;
const rowNamed = (nav: string, name: string) =>
  `[...document.querySelectorAll('nav[aria-label="${nav}"] [role="listitem"] button')].some((button) => button.textContent.trim() === ${JSON.stringify(name)})`;
const explorerRow = (name: string) =>
  `js:[...document.querySelectorAll('nav[aria-label="Explorer"] [role="listitem"] button')].find((button) => button.textContent.trim() === ${JSON.stringify(name)} && !button.getAttribute("aria-label"))`;
const mainLinks = `[...document.querySelectorAll('[role="tabpanel"] a[href*="/n/"]')].some((link) => !link.closest('[aria-label="Left panel"], [aria-label="Breadcrumb"]'))`;
const projectsRows = `document.querySelector('nav[aria-label="Projects"] button') !== null`;
const pageShows = `Boolean(document.querySelector(".nido-page-content .ProseMirror > *")?.textContent)`;
const folderShows = (name: string) =>
  `document.querySelector("h1")?.textContent === ${JSON.stringify(name)} && ${mainLinks}`;

/** Opens the Nest in a fresh browser, ready for steps; on a phone, with the sidebar open. */
async function openForSteps(
  browser: Browser,
  servers: NidoServers,
  home: LoadHome,
  device: Device,
) {
  await restartApi(servers);
  const opened = await openBrowser(browser, servers, device);
  await opened.page.goto(servers.webUrl + home.nestUrl, { waitUntil: "commit" });
  await waitForMarks(opened.page, ["shell", "contents"]);
  await apiQuiet(opened.network);
  const openSidebar = async () => {
    if (device !== "phone") return;
    const opener = opened.page.getByRole("button", { name: "Open left panel" });
    if (!(await opener.isVisible())) return;
    await opener.click();
    await opened.page.getByRole("tablist", { name: "Left panel views" }).waitFor();
    // The sidebar slides in.
    await opened.page.waitForTimeout(800);
  };
  await openSidebar();
  const step = async (name: string, target: string, shows: string, run: number) => {
    opened.network.clear();
    const since = await opened.network.wallClock();
    await watchFor(opened.page, name, shows);
    const clicked = await clickIn(opened.page, target);
    const shown = await waitForMarks(opened.page, [name], 60_000);
    const probe = await readProbe(opened.page);
    await apiQuiet(opened.network, 800);
    const requests = opened.network.take(since);
    const ms = shown ? Math.round(probe.marks[name]! - clicked) : null;
    await keep({
      kind: "step",
      size: home.size,
      device,
      step: name,
      run,
      load: load1(),
      ms,
      longTaskMs: Math.round(
        probe.longTasks
          .filter(([start, duration]) => start + duration > clicked)
          .reduce((sum, [, duration]) => sum + duration, 0),
      ),
      apiRequests: readCounts(requests).apiRequests,
      cancelledRequests: readCounts(requests).cancelledRequests,
      requests,
    });
    console.error(`${home.size} ${device} ${name} #${run}: ${ms ?? "not shown"} ms`);
  };
  return { ...opened, openSidebar, step };
}

async function measureSidebars(
  browser: Browser,
  servers: NidoServers,
  home: LoadHome,
  device: Device,
  run: number,
) {
  const { context, page, openSidebar, step } = await openForSteps(browser, servers, home, device);
  try {
    await step("pages-cold", tab(2), rowsIn("Pages"), run);
    await step("projects-cold", tab(3), projectsRows, run);
    await step("explorer-back", tab(1), rowsIn("Explorer"), run);
    const inResources = home.largeFolder ? "large-folder" : "syntax-tour";
    await step(
      "expand-resources",
      'button[aria-label="resources contents"]',
      rowNamed("Explorer", inResources),
      run,
    );
    if (home.largeFolder) {
      const toggle = 'button[aria-label="large-folder contents"]';
      await step("expand-large-folder", toggle, rowNamed("Explorer", "file-0001.txt"), run);
      await clickIn(page, toggle);
      await page.waitForTimeout(500);
    }
    if (home.size !== "S") {
      await step(
        "expand-areas",
        'button[aria-label="areas contents"]',
        rowNamed("Explorer", "area-0"),
        run,
      );
      await step(
        "expand-area-0",
        'button[aria-label="area-0 contents"]',
        rowNamed("Explorer", "page-0"),
        run,
      );
    }
    await step("open-folder-in-app", explorerRow("areas"), folderShows("areas"), run);
    await openSidebar();
    await step("open-page-in-app", explorerRow(home.page.path.split("/").pop()!), pageShows, run);
    await step("back-to-folder", 'button[aria-label="Go back"]', folderShows("areas"), run);
    await openSidebar();
    await step("pages-warm", tab(2), rowsIn("Pages"), run);
    await step("projects-warm", tab(3), projectsRows, run);
  } finally {
    await context.close();
  }
}

/**
 * Gives the folders the flows open their IDs before the first run, as opening one does, so every
 * run opens them the same way: the first open would otherwise also write the ID.
 */
async function identifyFolders(servers: NidoServers, home: LoadHome) {
  for (const path of new Set([home.folder, "areas", home.largeFolder ?? home.folder])) {
    const response = await fetch(`${servers.webUrl}/v1/nests/${home.nestId}/items/identify`, {
      method: "POST",
      headers: { ...servers.programHeaders, "content-type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!response.ok) throw new Error(`Unable to give ${path} an ID: ${response.status}.`);
  }
}

/** Starts as many chats as Chats needs to show a list: 12, each with one message. */
async function addChats(servers: NidoServers, home: LoadHome) {
  const threads = `${servers.webUrl}/v1/nests/${home.nestId}/chats/threads`;
  const listed: unknown = await (await fetch(threads, { headers: servers.programHeaders })).json();
  const started =
    typeof listed === "object" &&
    listed !== null &&
    "threads" in listed &&
    Array.isArray(listed.threads)
      ? listed.threads.length
      : 0;
  for (let n = started; n < 12; n++) {
    const response = await fetch(threads, {
      method: "POST",
      headers: { ...servers.programHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        folder: home.nestPath,
        choice: { agent: "fake", model: null, effort: null, mode: null },
        message: { key: randomUUID(), text: `hello ${n}` },
      }),
    });
    if (!response.ok) throw new Error(`Unable to start a chat: ${response.status}.`);
  }
  // The fake agent answers each one.
  await new Promise((resolve) => setTimeout(resolve, 2000));
}

async function measureChats(
  browser: Browser,
  servers: NidoServers,
  home: LoadHome,
  device: Device,
  run: number,
) {
  const { context, page, openSidebar, step } = await openForSteps(browser, servers, home, device);
  const list = `document.querySelector('ul[aria-label="Chats"] li button') !== null`;
  const row = (n: number) => `ul[aria-label="Chats"] li:nth-child(${n}) button`;
  // A chat shows once its first message and the fake agent's answer are in the main panel.
  const chatShows = async (n: number) => {
    const message = await page.evaluate((selector) => {
      const button = document.querySelector(selector);
      return button instanceof HTMLElement ? (button.innerText.match(/hello \d+/)?.[0] ?? "") : "";
    }, row(n));
    return `[...document.querySelectorAll('[role="tabpanel"]')].some((panel) => !panel.closest('[aria-label="Left panel"]') && panel.textContent.includes("pong") && panel.textContent.includes(${JSON.stringify(message)}))`;
  };
  try {
    await step("chats-list-cold", tab(4), list, run);
    await step("open-chat-cold", row(1), await chatShows(1), run);
    await openSidebar();
    await step("chats-explorer", tab(1), rowsIn("Explorer"), run);
    await step("chats-list-warm", tab(4), list, run);
    await step("open-chat-2", row(2), await chatShows(2), run);
  } finally {
    await context.close();
  }
}

/** The API routes the screens read, with what each size has to read. */
function apiRoutes(home: LoadHome): [string, string][] {
  const nest = `/v1/nests/${home.nestId}`;
  const routes: [string, string][] = [
    ["settings", "/v1/settings"],
    ["home", "/v1/home"],
    ["nests", "/v1/nests"],
    ["nest", nest],
    ["transfers", `${nest}/transfers`],
    ["top folder", `${nest}/items?path=.`],
    ["top folder, Pages only", `${nest}/items?path=.&pagesOnly=true`],
    ["item by path", `${nest}/items/by-path?path=${encodeURIComponent(home.folder)}`],
    ["item by ID", `/v1/items/${home.page.id}`],
    ["Page", `${nest}/items/document?path=${encodeURIComponent(home.page.path)}`],
    ["projects", `${nest}/projects`],
    ["pages", `${nest}/pages`],
    ["search", `${nest}/items/search?name=page`],
    ["trash", `${nest}/trash`],
  ];
  if (home.largeFolder) {
    routes.push([
      "folder of 5,000 files",
      `${nest}/items?path=${encodeURIComponent(home.largeFolder)}`,
    ]);
  }
  if (home.longPage) {
    routes.push([
      `Page of ${home.longPage.blocks.toLocaleString("en")} blocks`,
      `${nest}/items/document?path=${encodeURIComponent(home.longPage.path)}`,
    ]);
  }
  return routes;
}

async function timeGet(servers: NidoServers, path: string) {
  const started = performance.now();
  const response = await fetch(servers.webUrl + path, { headers: servers.programHeaders });
  const body = await response.arrayBuffer();
  return { ms: performance.now() - started, status: response.status, bytes: body.byteLength };
}

/**
 * Each route's first answer from a fresh API, and the median of 4 more, first with no change
 * stream open, then with one open, which keeps the Nest watched.
 */
async function measureApi(servers: NidoServers, home: LoadHome) {
  const routes = apiRoutes(home);
  const time = async (route: string, path: string, watched: boolean) => {
    const first = await timeGet(servers, path);
    const more: number[] = [];
    for (let n = 0; n < 4; n++) more.push((await timeGet(servers, path)).ms);
    const medianMs = median(more);
    await keep({
      kind: "api",
      size: home.size,
      entries: home.entries,
      watched,
      route,
      load: load1(),
      status: first.status,
      kb: kb(first.bytes),
      firstMs: Math.round(first.ms),
      medianMs: medianMs === null ? null : Math.round(medianMs),
    });
  };
  for (const [route, path] of routes) {
    // A fresh API for each route, so no route warms another.
    await restartApi(servers);
    await time(route, path, false);
  }
  await restartApi(servers);
  const stream = new AbortController();
  const started = performance.now();
  const opened = await fetch(`${servers.webUrl}/v1/nests/${home.nestId}/events`, {
    headers: servers.programHeaders,
    signal: stream.signal,
  });
  await keep({
    kind: "api",
    size: home.size,
    entries: home.entries,
    watched: true,
    route: "change stream opens",
    load: load1(),
    status: opened.status,
    kb: 0,
    firstMs: Math.round(performance.now() - started),
    medianMs: null,
  });
  try {
    for (const [route, path] of routes) await time(route, path, true);
  } finally {
    stream.abort();
  }
  console.error(`${home.size}: API routes timed`);
}

const number = (value: number | null) =>
  value === null ? "–" : Math.round(value).toLocaleString("en");

function table(headers: string[], body: string[][]): string {
  return [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...body.map((cells) => `| ${cells.join(" | ")} |`),
  ].join("\n");
}

/** Groups `items` by `key`, in first-seen order. */
function groupBy<T>(items: T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups.values()];
}

function medianOf<T>(group: T[], pick: (item: T) => number | null) {
  return median(group.map(pick).filter((value) => value !== null));
}

function report(): string {
  const sections: string[] = [];
  const loads = rows.filter((row): row is LoadRow => row.kind === "load");
  if (loads.length > 0) {
    const body = groupBy(loads, (row) => `${row.size} ${row.device} ${row.flow} ${row.visit}`).map(
      (group) => {
        const first = group[0]!;
        const shown = group.filter((row) => row.shown);
        return [
          first.size,
          first.device,
          first.flow,
          first.visit,
          `${shown.length}/${group.length}`,
          number(medianOf(group, (row) => row.firstPaint)),
          number(medianOf(group, (row) => row.skeleton)),
          number(medianOf(shown, (row) => row.content)),
          number(medianOf(group, (row) => row.skeletonGone)),
          number(medianOf(group, (row) => row.longTaskMs)),
          number(medianOf(group, (row) => row.commits)),
          number(medianOf(group, (row) => row.apiRequests)),
          number(medianOf(group, (row) => row.cancelledRequests)),
          number(medianOf(group, (row) => row.repeatedRequests)),
          number(medianOf(group, (row) => row.apiKB)),
          number(medianOf(group, (row) => row.scriptKB)),
          String(medianOf(group, (row) => row.load)),
        ];
      },
    );
    sections.push(
      "## Loads\n\nMedian ms from the start of navigation. Content: item links in the main panel, a Page's first text, or every top-level block of the long Page. API requests: API reads asked for, finished or not. Cancelled: of those, the ones the page stopped before they finished. Repeated: of those, the ones asked for more than once.",
      table(
        [
          "Size",
          "Device",
          "Screen",
          "Visit",
          "Shown",
          "First paint",
          "Skeleton",
          "Content",
          "Skeletons gone",
          "Long tasks ms",
          "React commits",
          "API requests",
          "Cancelled",
          "Repeated",
          "API KB",
          "Script KB",
          "Load",
        ],
        body,
      ),
    );
  }
  const steps = rows.filter((row): row is StepRow => row.kind === "step");
  if (steps.length > 0) {
    const body = groupBy(steps, (row) => `${row.size} ${row.device} ${row.step}`).map((group) => {
      const first = group[0]!;
      const shown = group.filter((row) => row.ms !== null);
      return [
        first.size,
        first.device,
        first.step,
        `${shown.length}/${group.length}`,
        number(medianOf(shown, (row) => row.ms)),
        number(medianOf(group, (row) => row.longTaskMs)),
        number(medianOf(group, (row) => row.apiRequests)),
        number(medianOf(group, (row) => row.cancelledRequests)),
        String(medianOf(group, (row) => row.load)),
      ];
    });
    sections.push(
      "## Steps in the app\n\nMedian ms from the click to the first frame that shows the result.",
      table(
        [
          "Size",
          "Device",
          "Step",
          "Shown",
          "ms",
          "Long tasks ms",
          "API requests",
          "Cancelled",
          "Load",
        ],
        body,
      ),
    );
  }
  const api = rows.filter((row): row is ApiRow => row.kind === "api");
  if (api.length > 0) {
    const timed = [...new Set(api.map((row) => row.size))];
    const cell = (row: ApiRow | undefined) =>
      row === undefined
        ? "–"
        : row.medianMs === null
          ? number(row.firstMs)
          : `${number(row.firstMs)} / ${number(row.medianMs)}`;
    for (const watched of [false, true]) {
      const body = [...new Set(api.map((row) => row.route))].flatMap((route) => {
        const cells = timed.map((size) =>
          cell(
            api.find((row) => row.route === route && row.size === size && row.watched === watched),
          ),
        );
        return cells.every((value) => value === "–") ? [] : [[route, ...cells]];
      });
      sections.push(
        watched
          ? "## API routes, change stream open"
          : "## API routes, no change stream open\n\nFirst answer from a fresh API / median of the next 4, in ms. With no stream open, as every load starts.",
        table(
          [
            "Route",
            ...timed.map((size) => {
              const entries = api.find((row) => row.size === size)!.entries;
              return `${size} (${entries.toLocaleString("en")} entries)`;
            }),
          ],
          body,
        ),
      );
    }
    const loadsSeen = api.map((row) => row.load);
    sections.push(
      `Load average during the API timings: ${Math.min(...loadsSeen)} to ${Math.max(...loadsSeen)}.`,
    );
  }
  return sections.join("\n\n");
}

const root = await mkdtemp(join(tmpdir(), "nido-measure-load-"));
const browser = await chromium.launch();
try {
  for (const size of sizes) {
    const started = performance.now();
    const home = await buildLoadHome(join(root, size), size);
    console.error(
      `${size}: ${home.entries.toLocaleString("en")} entries, built in ${Math.round((performance.now() - started) / 1000)} s`,
    );
    const configDir = join(root, `config-${size}`);
    // XL only times the API: its browser runs would take long and add little to L's.
    const browserFlows = size === "XL" ? [] : flows;
    const stopChats = browserFlows.includes("chats")
      ? await startFakeChats(home.homePath, configDir)
      : null;
    const servers = await startNido(home.homePath, configDir, { web: { served: BUILT } });
    try {
      if (browserFlows.length > 0) await identifyFolders(servers, home);
      if (stopChats) await addChats(servers, home);
      for (const device of browserFlows.length > 0 ? devices : []) {
        for (let run = 0; run < runs; run++) {
          for (const flow of browserFlows) {
            // One flow failing, such as a step that never shows, leaves the others to run.
            try {
              if (flow === "sidebars") await measureSidebars(browser, servers, home, device, run);
              else if (flow === "chats") await measureChats(browser, servers, home, device, run);
              else await measureLoad(browser, servers, home, device, flow, run);
            } catch (error) {
              const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
              console.error(`${size} ${device} ${flow} #${run} failed: ${reason}`);
            }
          }
        }
      }
      if (timeApi) await measureApi(servers, home);
    } finally {
      await servers.stop();
      if (stopChats) await stopChats();
    }
  }
  console.log(report());
} finally {
  await browser.close();
  await rm(root, { recursive: true, force: true });
}
