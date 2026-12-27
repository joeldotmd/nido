import { afterEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  accessStateFolder,
  createId,
  daemonStateFolder,
  isProcessAlive,
  nidoCopyAt,
  readDaemonState,
  readProgramKey,
} from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import {
  CHATS_SERVICE_ENV,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  takenOverLine,
} from "@nido/daemon";

// Real dev builds, each with its API, Vite and background monitor, on a temporary Home, config and
// state folder, never the real ones. They stop each other with signals, which Windows doesn't have.
const describeProcesses = process.platform === "win32" ? describe.skip : describe;

const COPY = resolve(import.meta.dir, "..", "..", "..", "..");
const CLI = join(COPY, "apps", "cli", "src", "index.ts");
const TIMEOUT_MS = 120_000;

type WebRun = {
  child: ChildProcess;
  lines: string[];
  exited: Promise<number | null>;
  waitForLine: (line: string) => Promise<void>;
};

let base: string | undefined;
const runs: WebRun[] = [];

afterEach(async () => {
  for (const { child } of runs) if (child.exitCode === null) child.kill("SIGKILL");
  await Promise.all(runs.splice(0).map((run) => run.exited));
  if (base) await rm(base, { recursive: true, force: true });
  base = undefined;
});

async function waitFor(what: string, predicate: () => Promise<boolean> | boolean): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    if (await predicate()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw new Error(`${what} didn't happen within 90s.`);
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  await once(server.close(), "close");
  if (typeof address !== "object" || address === null) throw new Error("No free port.");
  return address.port;
}

async function temporaryHome(): Promise<{ home: string; env: Record<string, string> }> {
  base = await mkdtemp(join(tmpdir(), "nido-web-"));
  const home = join(base, "nido");
  const nestId = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(home, "nests", "work", ".nido"), { recursive: true });
  await writeFile(
    join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "work", path: "nests/work" }] }),
  );
  await writeFile(
    join(home, "nests", "work", ".nido", "nest.json"),
    JSON.stringify({ version: 1, id: nestId, displayName: "work", purpose: "personal" }),
  );
  const env = await useTemporaryHome(temporaryLocatorEnv(join(base, "state")), home);
  return { home, env };
}

function startWeb(env: Record<string, string>, port: number): WebRun {
  const { NIDO_WEB_DEV_PORTS: _ports, NIDO_TRUSTED_HOSTS: _hosts, ...inherited } = process.env;
  const child = spawn(process.execPath, [CLI, "web", "--port", String(port)], {
    cwd: base,
    env: { ...inherited, ...env, NO_COLOR: "1", [CHATS_SERVICE_ENV]: "off" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines: string[] = [];
  let pending = "";
  const onData = (chunk: Buffer) => {
    pending += chunk.toString("utf8");
    const parts = pending.split(/\r?\n/);
    pending = parts.pop() ?? "";
    lines.push(...parts.filter((line) => line.length > 0));
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  const exited = new Promise<number | null>((resolvePromise) =>
    child.once("exit", (code) => resolvePromise(code)),
  );
  const run: WebRun = {
    child,
    lines,
    exited,
    waitForLine: (line) =>
      waitFor(`The line "${line}" (got ${JSON.stringify(lines)})`, () => lines.includes(line)),
  };
  runs.push(run);
  return run;
}

async function answers(url: string): Promise<boolean> {
  return fetch(url).then(
    (response) => response.ok,
    () => false,
  );
}

/** Reads `/v1/home` as one of Nido's own programs does, with the API's key. */
async function signedInFetch(env: Record<string, string>, home: string, port: number) {
  const key = await readProgramKey(accessStateFolder(home, { env })!);
  return fetch(`http://127.0.0.1:${port}/v1/home`, { headers: { authorization: `Bearer ${key}` } });
}

/** The processes `pid` started. */
function childrenOf(pid: number): number[] {
  const listed = spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout;
  return listed.split("\n").filter(Boolean).map(Number);
}

/** An address of this computer other than loopback, if it has one. */
function otherAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flat()
    .find((address) => address && !address.internal && address.family === "IPv4")?.address;
}

describeProcesses("nido web in a checkout", () => {
  test(
    "runs a dev build on 127.0.0.1 with this copy's monitor, and leaves nothing running",
    async () => {
      const { home, env } = await temporaryHome();
      const copy = (await nidoCopyAt(COPY)).folder;
      const port = await freePort();
      const web = startWeb(env, port);
      await web.waitForLine(`Web app: http://127.0.0.1:${port}`);
      await web.waitForLine("No browser is signed in. Run `nido web pair` to add one.");
      expect(web.lines).toContain(`Dev build from \`${copy}\`. Using Home at \`${home}\`.`);

      expect(await answers(`http://127.0.0.1:${port}/`)).toBe(true);
      // The API, through the Web app's proxy, says the monitor runs from this copy.
      const answer = (await (await signedInFetch(env, home, port)).json()) as {
        monitor: { state: string; copy: { folder: string; installed: boolean } | null };
      };
      expect(answer.monitor.copy).toEqual({ folder: copy, installed: false });
      const other = otherAddress();
      if (other) expect(await answers(`http://${other}:${port}/`)).toBe(false);

      const started = childrenOf(web.child.pid!);
      expect(started).toHaveLength(3);
      web.child.kill("SIGINT");
      expect(await web.exited).toBe(0);
      expect(web.lines.at(-1)).toBe(STOPPED_LINE);
      expect(started.filter((pid) => isProcessAlive(pid))).toEqual([]);
      expect(await answers(`http://127.0.0.1:${port}/`)).toBe(false);
      const state = await readDaemonState(home, {
        olderMonitor: false,
        stateFolder: daemonStateFolder(home, { env }),
      });
      expect(state.health).toBe(null);
    },
    TIMEOUT_MS,
  );

  test(
    "stops as a whole when another command stops its monitor",
    async () => {
      const { env } = await temporaryHome();
      const port = await freePort();
      const web = startWeb(env, port);
      await web.waitForLine(`Web app: http://127.0.0.1:${port}`);
      const started = childrenOf(web.child.pid!);

      const { NIDO_TRUSTED_HOSTS: _hosts, ...inherited } = process.env;
      const stop = spawnSync(process.execPath, [CLI, "daemon", "stop"], {
        cwd: base,
        env: { ...inherited, ...env, NO_COLOR: "1", [CHATS_SERVICE_ENV]: "off" },
        encoding: "utf8",
      });
      expect(stop.status).toBe(0);
      expect(await web.exited).toBe(0);
      expect(web.lines.at(-1)).toBe(STOPPED_BY_COMMAND_LINE);
      expect(started.filter((pid) => isProcessAlive(pid))).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "a newer dev build takes the monitor over, and the first one keeps its pages",
    async () => {
      const { home, env } = await temporaryHome();
      const copy = (await nidoCopyAt(COPY)).folder;
      const [firstPort, secondPort] = [await freePort(), await freePort()];
      const first = startWeb(env, firstPort);
      await first.waitForLine(`Web app: http://127.0.0.1:${firstPort}`);
      const second = startWeb(env, secondPort);
      await second.waitForLine(`Web app: http://127.0.0.1:${secondPort}`);
      await first.waitForLine(takenOverLine(copy));

      const secondMonitor = childrenOf(second.child.pid!);
      const { health } = await readDaemonState(home, {
        olderMonitor: false,
        stateFolder: daemonStateFolder(home, { env }),
      });
      expect(secondMonitor).toContain(health?.pid ?? -1);
      expect(await answers(`http://127.0.0.1:${firstPort}/`)).toBe(true);
      expect(await answers(`http://127.0.0.1:${firstPort}/v1/health`)).toBe(true);

      second.child.kill("SIGINT");
      expect(await second.exited).toBe(0);
      first.child.kill("SIGINT");
      expect(await first.exited).toBe(0);
      expect(first.lines.at(-1)).toBe(STOPPED_LINE);
    },
    TIMEOUT_MS,
  );
});
