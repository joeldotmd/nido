import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type APIRequestContext,
  type BrowserContext,
  type PlaywrightWorkerArgs,
  test as playwrightTest,
} from "@playwright/test";
import { nestSegment } from "@nido/core/addresses";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import { builtWebApp } from "./global-setup.js";
import { buildWebApp, type NidoServers, startFakeChats, startNido } from "./nido-servers.js";

export type Nido = NidoServers & {
  /** The sample Home's Personal Nest, which holds every kind of item. */
  personal: SampleNest;
  /** The Personal Nest's address, such as `/n/Personal-0190…`. */
  nestPath: string;
  /** An absolute path inside the Personal Nest. */
  at(...parts: string[]): string;
};

export type ChatsNido = Nido & {
  /** Restarts the Chats service with the same Home. */
  restartChats(): Promise<void>;
};

/** Builds a `full` sample Home in a temporary folder and starts Nido over it with `startIn`. */
async function useSampleNido<Servers extends NidoServers>(
  startIn: (dir: string, homePath: string) => Promise<Servers>,
  use: (nido: Servers & Nido) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "nido-e2e-"));
  try {
    const home = await buildSampleHome(join(dir, "home"), { variant: "full" });
    const personal = home.nests[0]!;
    const servers = await startIn(dir, home.homePath);
    try {
      await use({
        ...servers,
        personal,
        nestPath: `/n/${nestSegment(personal.displayName, personal.id)}`,
        at: (...parts) => join(personal.path, ...parts),
      });
    } finally {
      await servers.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type SignedIn = { nido: Nido; context: BrowserContext };

/** Signs each journey's browser in. Its `page.request` changes things as Nido's own page does. */
async function signedInContext(
  { nido, context }: SignedIn,
  use: (context: BrowserContext) => Promise<void>,
): Promise<void> {
  await nido.signIn(context);
  for (const method of ["post", "put", "patch", "delete"] as const) {
    const send = context.request[method].bind(context.request);
    context.request[method] = (url, options) =>
      send(url, { ...options, headers: { origin: nido.webUrl, ...options?.headers } });
  }
  await use(context);
}

/** A journey's `request`, which isn't a browser: it acts as one of Nido's own programs. */
async function programRequest(
  { nido, playwright }: { nido: Nido; playwright: PlaywrightWorkerArgs["playwright"] },
  use: (request: APIRequestContext) => Promise<void>,
): Promise<void> {
  const request = await playwright.request.newContext({
    baseURL: nido.webUrl,
    extraHTTPHeaders: nido.programHeaders,
  });
  await use(request);
  await request.dispose();
}

/** The fixtures every kind of journey has, whatever servers it runs against. */
type JourneyFixtures = {
  /**
   * Whether the one-time tips start as already seen, so none covers what a journey checks. A
   * journey about a tip turns it off: `test.use({ tipsSeen: false })`.
   */
  tipsSeen: boolean;
};

const base = playwrightTest.extend<JourneyFixtures>({
  tipsSeen: [true, { option: true }],
  page: async ({ page, tipsSeen }, use) => {
    if (tipsSeen) {
      await page.addInitScript(() => localStorage.setItem("nido.tips.tabHold", "true"));
    }
    await use(page);
  },
});

/**
 * Each Playwright worker gets its own `full` sample Home and its own servers, since the journeys
 * change the Home: they write IDs and add, move and delete files. Workers run at once, each at one
 * screen size. The journeys in a worker share its Home, so each changes only items no other
 * journey uses.
 */
export const test = base.extend<object, { nido: Nido }>({
  nido: [
    async ({}, use) =>
      useSampleNido((dir, homePath) => {
        const built = builtWebApp();
        return startNido(homePath, join(dir, "config"), {
          web: built === null ? "dev" : { preview: built },
        });
      }, use),
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/**
 * Like `test`, with the Chats service running beside the API, with the fake agent (`fake`, "Fake
 * agent"): a message that names one of its scripts, such as `slow`, plays that script, and any
 * other plays its plain reply, "pong".
 */
export const chatsTest = base.extend<object, { nido: ChatsNido }>({
  nido: [async ({}, use) => useChatsNido([], use), { scope: "worker", timeout: 120_000 }],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/**
 * Like `chatsTest`, but the Chats service offers Claude Agent alone, not installed, whose adapter
 * installs from an ACP Registry and npm of its own on this computer (`--fake-install`). Each journey
 * gets its own Home, so each starts with nothing installed.
 */
export const chatsInstallTest = base.extend<{ nido: Nido }>({
  nido: [async ({}, use) => useChatsNido(["--fake-install"], use), { timeout: 120_000 }],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/** The sample Home has a speech model installed. Its stand-in always hears “Dictated words.” */
export const chatsDictationTest = base.extend<object, { nido: Nido }>({
  nido: [
    async ({}, use) => useChatsNido(["--fake-speech"], use),
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/** Each journey gets its own Home with a speech model ready to download from local servers. */
export const chatsDictationInstallTest = base.extend<{ nido: Nido }>({
  nido: [async ({}, use) => useChatsNido(["--fake-speech-install"], use), { timeout: 120_000 }],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/** A sample Home with the Chats service, started with `flags`, beside the API. */
function useChatsNido(flags: string[], use: (nido: ChatsNido) => Promise<void>): Promise<void> {
  return useSampleNido<NidoServers & Pick<ChatsNido, "restartChats">>(async (dir, homePath) => {
    const config = join(dir, "config");
    let stopChats = await startFakeChats(homePath, config, flags);
    try {
      const built = builtWebApp();
      const servers = await startNido(homePath, config, {
        web: built === null ? "dev" : { preview: built },
      });
      return {
        ...servers,
        restartChats: async () => {
          await stopChats();
          stopChats = await startFakeChats(homePath, config, flags);
        },
        stop: async () => {
          await servers.stop();
          await stopChats();
        },
      };
    } catch (error) {
      await stopChats();
      throw error;
    }
  }, use);
}

/**
 * Like `test`, but the API serves a fresh build of the Web app itself, as `bun run start` does,
 * with no Web server in front. It's the run's build when there is one (`global-setup.ts`), else
 * each worker builds it once into its temporary folder.
 */
export const servedTest = base.extend<object, { nido: Nido }>({
  nido: [
    async ({}, use) =>
      useSampleNido(async (dir, homePath) => {
        let webAppPath = builtWebApp();
        if (webAppPath === null) {
          webAppPath = join(dir, "dist");
          await buildWebApp(webAppPath);
        }
        return startNido(homePath, join(dir, "config"), { web: { served: webAppPath } });
      }, use),
    { scope: "worker", timeout: 180_000 },
  ],
  baseURL: async ({ nido }, use) => use(nido.webUrl),
  context: signedInContext,
  request: programRequest,
});

/**
 * Test details for a journey that checks something that changes with the screen's width, height or
 * touch, such as the sidebar opening over the page, or a frame filling its area:
 * `test(title, layout, body)`. It tags the journey `@layout`: tablet and phone sizes run only these,
 * and desktop runs every journey (`playwright.config.ts`). `.agents/rules/testing.md` says when a
 * journey counts. Pass it to `test()` in the journey's file, so Playwright reports that file and line.
 */
export const layout = { tag: "@layout" };

export { expect } from "@playwright/test";
