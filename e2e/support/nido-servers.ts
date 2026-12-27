import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessStateFolder, chatsStateFolder, createPairing, readProgramKey } from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import type { BrowserContext } from "@playwright/test";

// Playwright runs this in Node, so no Bun APIs here.
const REPO = fileURLToPath(new URL("../..", import.meta.url));
// Vite's own script, run directly, so the server is one process that `kill()` stops on every OS.
const VITE = join(
  dirname(createRequire(`${REPO}apps/web/package.json`).resolve("vite/package.json")),
  "bin/vite.js",
);
// What a process needs from the system to run at all; Windows can't open a socket without them.
const SYSTEM_ENV = ["PATH", "PATHEXT", "SystemRoot", "windir", "ComSpec", "TEMP", "TMP"];

export type NidoServers = {
  /** The Web app's origin, such as `http://127.0.0.1:41234`. */
  webUrl: string;
  /** Signs a test browser in, as opening the link of `nido web pair` does. */
  signIn(context: BrowserContext): Promise<void>;
  /** Makes a link and a code for the sign-in page, as `nido web pair` does. */
  pair(): Promise<{ link: string; code: string }>;
  /** What a request from outside a browser carries: the key of Nido's own programs. */
  programHeaders: { authorization: string };
  /** Stops the API, leaving the Web app up, as when Nido stops on its own. */
  stopApi(): Promise<void>;
  /** Starts the API again on its old port. */
  startApi(): Promise<void>;
  /** The API's process ID, while it runs. */
  apiPid(): number | undefined;
  stop(): Promise<void>;
};

/** `count` different ports no one is listening on now. */
async function freePorts(count: number): Promise<number[]> {
  // All listen before any closes, so the system can't hand out the same port twice.
  const servers = Array.from({ length: count }, () => createServer().listen(0, "127.0.0.1"));
  await Promise.all(servers.map((server) => once(server, "listening")));
  const ports = servers.map((server) => {
    const address = server.address();
    if (typeof address !== "object" || address === null) throw new Error("No free port.");
    return address.port;
  });
  await Promise.all(servers.map((server) => once(server.close(), "close")));
  return ports;
}

async function waitFor(url: string, child: ChildProcess): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    if (hasExited(child)) throw new Error(`The server for ${url} stopped on start.`);
    const answered = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (answered) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Unable to reach ${url} within 60s.`);
}

const hasExited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** Only what the system needs, and a temporary config folder that saves `homePath` as the Home. */
export async function serverEnv(
  homePath: string,
  configDir: string,
): Promise<Record<string, string>> {
  return {
    ...(await useTemporaryHome(temporaryLocatorEnv(configDir), homePath)),
    ...Object.fromEntries(
      SYSTEM_ENV.flatMap((name) => {
        const value = process.env[name];
        return value === undefined ? [] : [[name, value]];
      }),
    ),
  };
}

function start(
  args: string[],
  cwd: string,
  env: Record<string, string>,
  runtime: "bun" | "node" = "bun",
): ChildProcess {
  return spawn(runtime, args, { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
}

/**
 * Starts the Chats service with the fake agent (`apps/chats/src/testing/fake-agent-service.ts`)
 * for the Home at `homePath`, in the state folder the API finds with the same env, with `flags`,
 * and waits until it says it's ready. Gives a function that stops it.
 */
export async function startFakeChats(
  homePath: string,
  configDir: string,
  flags: readonly string[] = [],
): Promise<() => Promise<void>> {
  const env = await serverEnv(homePath, configDir);
  const stateFolder = chatsStateFolder(homePath, { env });
  if (stateFolder === null) throw new Error("No state folder for the Chats service.");
  const service = ["src/testing/fake-agent-service.ts", homePath, stateFolder, ...flags];
  const child = spawn("bun", service, {
    cwd: `${REPO}apps/chats`,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let said = "";
  child.stdout?.on("data", (chunk: Buffer) => (said += chunk.toString()));
  for (let tries = 0; !said.includes("ready"); tries++) {
    if (hasExited(child) || tries >= 600) {
      await stopServer(child);
      throw new Error("The Chats service stopped or wasn't ready within 60s.");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return () => stopServer(child);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}

/** Use the test server's state folder so journeys never sign in to the developer's Home. */
async function waysIn(
  webUrl: string,
  homePath: string,
  env: Record<string, string>,
): Promise<Pick<NidoServers, "signIn" | "pair" | "programHeaders">> {
  const folder = accessStateFolder(homePath, { env });
  if (folder === null) throw new Error("No state folder for sign-ins.");
  const pair = async () => {
    const { link, code } = await createPairing(folder);
    return { link: `${webUrl}/signin#${link}`, code };
  };
  return {
    pair,
    programHeaders: { authorization: `Bearer ${await readProgramKey(folder)}` },
    async signIn(context) {
      const { code } = await pair();
      const answer = await context.request.post(`${webUrl}/v1/sign-in`, {
        data: { code },
        headers: { origin: webUrl },
      });
      if (!answer.ok()) throw new Error(`Unable to sign the browser in: ${answer.status()}.`);
    },
  };
}

/** Builds the Web app into `outDir`, as `bun run build:web` does into `apps/web/dist`. */
export async function buildWebApp(outDir: string): Promise<void> {
  const build = spawn(
    "bun",
    [VITE, "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"],
    {
      cwd: `${REPO}apps/web`,
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  const code = await new Promise<number | null>((resolve, reject) => {
    build.once("error", reject);
    build.once("exit", resolve);
  });
  if (code !== 0) throw new Error(`Unable to build the Web app into ${outDir}.`);
}

/**
 * Starts the API over `homePath` and the Web dev server in front of it, each on a free port. Their
 * env holds only what the system needs and a temporary config folder in `configDir`, so neither
 * can reach the real Home. With `web: "preview"` it serves the built Web app in `apps/web/dist`
 * instead; build it first, with `bun run build:web`. With `web: { preview }` it serves the build
 * in `preview` the same way. With `web: { served }` there's no Web server: the API serves the
 * build in `served` beside `/v1`, as `bun run start` does.
 */
export async function startNido(
  homePath: string,
  configDir: string,
  {
    web: webMode = "dev",
  }: { web?: "dev" | "preview" | { preview: string } | { served: string } } = {},
): Promise<NidoServers> {
  if (typeof webMode === "object" && "served" in webMode)
    return startServedNido(homePath, configDir, webMode.served);
  const preview =
    webMode === "dev" ? null : typeof webMode === "object" ? ["--outDir", webMode.preview] : [];
  const [apiPort, webPort] = await freePorts(2);
  const env = {
    ...(await serverEnv(homePath, configDir)),
    NIDO_API_PORT: String(apiPort),
    // Its own dependency cache, in the temporary config folder, so dev servers in other
    // Playwright workers can't optimize over it.
    NIDO_VITE_CACHE_DIR: join(configDir, "vite-cache"),
  };
  const apiUrl = `http://127.0.0.1:${apiPort}/v1/health`;
  const webUrl = `http://127.0.0.1:${webPort}`;
  const startApi = () => start(["src/index.ts"], `${REPO}apps/api`, env);
  let api = startApi();
  // On Node, not Bun: under load, Bun's HTTP server before 1.4.3 died with "write after end" when
  // a browser asked for a second file on a connection before the first had finished, taking the
  // worker's Web app down mid-journey.
  const web = start(
    [
      VITE,
      ...(preview === null ? [] : ["preview", ...preview]),
      "--host",
      "127.0.0.1",
      "--port",
      String(webPort),
      "--strictPort",
    ],
    `${REPO}apps/web`,
    env,
    "node",
  );
  const stop = async () => {
    await Promise.all([stopServer(api), stopServer(web)]);
  };
  let ways;
  try {
    await waitFor(apiUrl, api);
    await waitFor(webUrl, web);
    ways = await waysIn(webUrl, homePath, env);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    webUrl,
    ...ways,
    stopApi: () => stopServer(api),
    async startApi() {
      api = startApi();
      await waitFor(apiUrl, api);
    },
    apiPid: () => api.pid,
    stop,
  };
}

async function startServedNido(
  homePath: string,
  configDir: string,
  webAppPath: string,
): Promise<NidoServers> {
  const [port] = await freePorts(1);
  const env = await serverEnv(homePath, configDir);
  const webUrl = `http://127.0.0.1:${port}`;
  const startApi = () =>
    start(
      ["src/index.ts", "--web-app", webAppPath, "--port", String(port)],
      `${REPO}apps/api`,
      env,
    );
  let api = startApi();
  let ways;
  try {
    await waitFor(`${webUrl}/v1/health`, api);
    ways = await waysIn(webUrl, homePath, env);
  } catch (error) {
    await stopServer(api);
    throw error;
  }
  return {
    webUrl,
    ...ways,
    stopApi: () => stopServer(api),
    async startApi() {
      api = startApi();
      await waitFor(`${webUrl}/v1/health`, api);
    },
    apiPid: () => api.pid,
    stop: () => stopServer(api),
  };
}
