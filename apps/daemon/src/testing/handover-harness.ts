// Run real monitors with temporary Home, config and state folders only. Use `index.ts run` for the
// installed service and `dev.ts` for `bun run dev`. Start Chats only when requested.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createId, daemonStateFolder, isProcessAlive } from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { getDaemonStatus, type DaemonStatus } from "../api.js";
import { CHATS_SERVICE_ENV } from "../chats-service.js";

const SOURCE = resolve(import.meta.dir, "..");
const SERVICE_ENTRY = join(SOURCE, "index.ts");
const DEV_ENTRY = join(SOURCE, "dev.ts");
const CLI_ENTRY = resolve(SOURCE, "..", "..", "cli", "src", "index.ts");

export async function waitFor(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 10_000,
  what = "Condition",
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  throw new Error(`${what} was not met within ${timeoutMs}ms`);
}

export type MonitorProcess = {
  child: ChildProcess;
  pid: number;
  /** What it printed so far, line by line, stdout and stderr together. */
  lines: string[];
  exited: Promise<number | null>;
  waitForLine: (line: string, timeoutMs?: number) => Promise<void>;
};

export type Harness = {
  base: string;
  home: string;
  nest: string;
  nestId: string;
  env: Record<string, string>;
  stateDir: string;
  status: () => Promise<DaemonStatus>;
  /** The service's monitor, as the service file starts it. */
  startService: () => MonitorProcess;
  /** A dev monitor, as `bun run dev` starts it. `starter` is `nido web`'s process ID. */
  startDev: (options?: { starter?: number; entry?: string; watch?: boolean }) => MonitorProcess;
  /** `nido daemon` from this checkout. */
  startRun: () => MonitorProcess;
  /** Any other Bun program, as a stand-in for `nido web` or a program that got a reused ID. */
  startProgram: (script?: string) => MonitorProcess;
  cleanup: () => Promise<void>;
};

export async function createHarness(options: { chatsService?: boolean } = {}): Promise<Harness> {
  // With the Chats service, a short folder: macOS's temporary folder makes its socket path too long.
  const base = options.chatsService
    ? await mkdtemp(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "nd-"))
    : await mkdtemp(join(tmpdir(), "nido-handover-"));
  const home = join(base, "nido");
  const nest = join(home, "nests", "work");
  const nestId = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  await writeFile(
    join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "work", path: "nests/work" }] }),
  );
  await writeFile(
    join(nest, ".nido", "nest.json"),
    JSON.stringify({ version: 1, id: nestId, displayName: "work", purpose: "personal" }),
  );
  const env = await useTemporaryHome(temporaryLocatorEnv(join(base, "state")), home);
  const stateDir = daemonStateFolder(home, { env }) ?? "";
  const spawned: MonitorProcess[] = [];

  const start = (args: string[], extraEnv: Record<string, string> = {}): MonitorProcess => {
    const child = spawn(process.execPath, args, {
      env: {
        ...process.env,
        ...env,
        NO_COLOR: "1",
        ...(options.chatsService ? {} : { [CHATS_SERVICE_ENV]: "off" }),
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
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
    const monitor: MonitorProcess = {
      child,
      pid: child.pid ?? -1,
      lines,
      exited,
      waitForLine: (line, timeoutMs = 15_000) =>
        waitFor(
          () => lines.includes(line),
          timeoutMs,
          `The line "${line}" (got ${JSON.stringify(lines)})`,
        ),
    };
    spawned.push(monitor);
    return monitor;
  };

  return {
    base,
    home,
    nest,
    nestId,
    env,
    stateDir,
    status: () => getDaemonStatus(home, { env, olderMonitor: false }),
    startService: () =>
      start([SERVICE_ENTRY, "run", "--home", home, "--state-dir", stateDir, "--debounce-ms", "50"]),
    startDev: (options = {}) =>
      start(
        [...(options.watch ? ["--watch"] : []), options.entry ?? DEV_ENTRY],
        options.starter === undefined ? {} : { NIDO_DEV_STARTER_PID: String(options.starter) },
      ),
    startRun: () => start([CLI_ENTRY, "daemon"]),
    startProgram: (script = "setInterval(() => {}, 1000)") => start(["-e", script]),
    cleanup: async () => {
      for (const { child, pid } of spawned) {
        if (child.exitCode === null && isProcessAlive(pid)) {
          // A stopped process (SIGSTOP) only ends on SIGKILL.
          child.kill("SIGKILL");
        }
      }
      await Promise.all(spawned.map((monitor) => monitor.exited));
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** Whether the service's monitor holds the monitor and is running. */
export async function serviceRuns(harness: Harness, pid?: number): Promise<boolean> {
  const { state, health } = await harness.status();
  return (
    state === "running" && health?.role === "service" && (pid === undefined || health.pid === pid)
  );
}

/** Whether the dev monitor `pid` holds the monitor and is running. */
export async function devRuns(harness: Harness, pid: number): Promise<boolean> {
  const { state, health, handover } = await harness.status();
  return (
    state === "running" && health?.role === "dev" && health.pid === pid && handover?.pid === pid
  );
}

/**
 * Whether the service's monitor `pid` is paused. It writes its paused record just after it lets go
 * of the lock, so the dev monitor can be running a moment before.
 */
export async function servicePaused(harness: Harness, pid: number): Promise<boolean> {
  return (await harness.status()).paused?.pid === pid;
}
