import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, mkdirSync, openSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  chatsServicePlaces,
  chatsStateFolder,
  chatsStatePlaces,
  isProcessRunning,
  isRecordedProcess,
  readChatsServiceLock,
  readRecordFile,
  writeTextFileAtomic,
  type ProcessIdentity,
  type RecordedProcess,
} from "@nido/core";
import { ignoreFolderFlags } from "./bun-flags.js";
import { isRecordedProcessRunning } from "./handover-records.js";
import { CHATS_TURNS_WAIT_MS, endProcess } from "./stop.js";

/** The Chats service's entry in this copy of Nido: `apps/chats/src/main.ts`. */
const CHATS_ENTRY = resolve(import.meta.dir, "..", "..", "chats", "src", "main.ts");

/** Set to `off`, the monitor doesn't start the Chats service: for a monitor's own tests. */
export const CHATS_SERVICE_ENV = "NIDO_CHATS_SERVICE";

/** How the monitor starts the Chats service for one Home, and how it waits after a crash. */
export type ChatsServiceLaunch = {
  /** The Bun executable followed by the service entry point and its arguments. */
  command: string[];
  env: Readonly<Record<string, string | undefined>>;
  /** The Home's Chats state folder, which holds the service's health file. */
  stateFolder: string;
  /** The wait after a first crash (1s). Each crash in a row doubles it, up to `maxRetryMs`. */
  firstRetryMs?: number;
  /** The longest wait between tries (1 minute). */
  maxRetryMs?: number;
  /** A service that ran this long before it crashed counts as a first crash again (1 minute). */
  steadyMs?: number;
  /** How often it looks again at a service another process started (1s). */
  checkMs?: number;
  /**
   * How long a service has to stop after SIGTERM, before SIGKILL: the time its running turns get
   * (`CHATS_TURNS_WAIT_MS`, 10s).
   */
  stopTimeoutMs?: number;
};

/** Bun running this copy's Chats service for `homePath`, with its files in `stateFolder`. */
export function chatsServiceCommand(homePath: string, stateFolder: string): string[] {
  return [process.execPath, CHATS_ENTRY, "--home", homePath, "--state-dir", stateFolder];
}

/**
 * How the monitor for `homePath` starts the Chats service, with the Chats state folder Core gives
 * for `env`. Null when `env` turns it off, or there's no state folder.
 */
export function chatsServiceLaunch(
  homePath: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ChatsServiceLaunch | null {
  if (env[CHATS_SERVICE_ENV] === "off") return null;
  const stateFolder = chatsStateFolder(homePath, { env });
  if (!stateFolder) return null;
  return { command: chatsServiceCommand(homePath, stateFolder), env, stateFolder };
}

/** The wait before the next try after `crashes` crashes in a row: it doubles each time, up to `max`. */
export function retryDelay(crashes: number, first: number, max: number): number {
  return Math.min(max, first * 2 ** Math.max(0, crashes - 1));
}

export type ChatsServiceSupervisor = {
  /**
   * Stops the service and stops watching. It stops the service a monitor started, this one or the
   * one that handed it over, and leaves one started by hand running.
   */
  stop(): Promise<void>;
  /** Stops watching and leaves the service running, for the monitor that takes over. */
  handOver(): Promise<void>;
};

/** Where a monitor notes the Chats service it started, in its state folder. */
export function chatsServiceRecordPath(monitorFolder: string): string {
  return join(monitorFolder, "chats-service.json");
}

/** A log over this size is moved to `<log>.1` when the service starts, so it doesn't grow forever. */
const LOG_LIMIT_BYTES = 5 * 1024 * 1024;

/**
 * Opens the service's log for appending, and gives its descriptor. The service writes its stderr
 * there rather than to the monitor's, which can close once another monitor keeps the service. The
 * folder and the log stay private to this user, as the service makes its own files.
 */
function openServiceLog(path: string): number {
  const folder = dirname(path);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    if (statSync(path).size > LOG_LIMIT_BYTES) renameSync(path, `${path}.1`);
  } catch {
    // No log yet.
  }
  const log = openSync(path, "a", 0o600);
  // A folder or log that already existed keeps its modes otherwise. Windows has no such modes.
  if (process.platform !== "win32") {
    try {
      chmodSync(folder, 0o700);
      chmodSync(path, 0o600);
    } catch {
      // Not this user's: leave it as it is.
    }
  }
  return log;
}

/** Whether the monitor's note names `holder`: a monitor started it, not a person by hand. */
async function startedByMonitor(recordPath: string, holder: ProcessIdentity): Promise<boolean> {
  const recorded = await readRecordFile(recordPath, isRecordedProcess).catch(() => null);
  return recorded?.pid === holder.pid && (await isRecordedProcessRunning(recorded));
}

/**
 * While the monitor runs, check the lock every `checkMs` to keep an existing Chats service,
 * whether handed over or started manually. If none exists, start one and record it in
 * `monitorFolder`. Restart after crashes with increasing delays for consecutive failures.
 */
export function superviseChatsService(
  launch: ChatsServiceLaunch,
  monitorFolder: string,
): ChatsServiceSupervisor {
  const firstRetryMs = launch.firstRetryMs ?? 1000;
  const maxRetryMs = launch.maxRetryMs ?? 60_000;
  const steadyMs = launch.steadyMs ?? 60_000;
  const checkMs = launch.checkMs ?? 1000;
  const stopTimeoutMs = launch.stopTimeoutMs ?? CHATS_TURNS_WAIT_MS;
  const places = chatsServicePlaces(chatsStatePlaces(launch.stateFolder).service);
  const lockPath = places.lock;
  const recordPath = chatsServiceRecordPath(monitorFolder);
  let stopping = false;
  let child: { process: ChildProcess; exited: Promise<void> } | undefined;
  let endWatch!: () => void;
  const watchEnded = new Promise<void>((done) => (endWatch = done));

  /** Waits `ms`, or less when it stops watching. */
  const wait = async (ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([new Promise((done) => (timer = setTimeout(done, ms))), watchEnded]);
    clearTimeout(timer);
  };

  /** The service that holds the lock, while its process runs. */
  const runningService = async (): Promise<ProcessIdentity | null> => {
    const holder = await readChatsServiceLock(lockPath).catch(() => null);
    return holder && (await isProcessRunning(holder).catch(() => false)) ? holder : null;
  };

  /** Starts the service and notes it. Gives a promise that settles once it exits, or couldn't start. */
  const run = (): Promise<void> => {
    const [program = "", ...args] = launch.command;
    // Without a log it can still run, with its stderr dropped.
    let log: number | "ignore" = "ignore";
    try {
      log = openServiceLog(places.log);
    } catch {
      // Unwritable folder: no log.
    }
    let started: ChildProcess;
    try {
      // A relative --home depends on the monitor's working folder. Keep that folder,
      // but tell Bun to ignore local configuration and .env files.
      started = spawn(program, [...ignoreFolderFlags(), ...args], {
        env: launch.env,
        // Not the monitor's stderr: once the monitor that started it exits, writing there would
        // end a service another monitor keeps.
        stdio: ["ignore", "ignore", log],
        windowsHide: true,
        // Its own process group, so Ctrl+C on the dev build that started it doesn't reach it once
        // another monitor keeps it.
        detached: process.platform !== "win32",
      });
    } finally {
      if (log !== "ignore") closeSync(log);
    }
    const exited = new Promise<void>((done) => {
      started.once("error", () => done());
      started.once("exit", () => done());
    });
    child = { process: started, exited };
    if (started.pid !== undefined) {
      const note: RecordedProcess = { pid: started.pid, startedAt: new Date().toISOString() };
      void writeTextFileAtomic(recordPath, `${JSON.stringify(note)}\n`).catch(() => undefined);
    }
    return exited;
  };

  const supervise = async () => {
    let crashes = 0;
    while (!stopping) {
      if (await runningService()) {
        crashes = 0;
        await wait(checkMs);
        continue;
      }
      if (stopping) break;
      const startedAt = Date.now();
      await Promise.race([run(), watchEnded]);
      if (stopping) break;
      child = undefined;
      crashes = Date.now() - startedAt >= steadyMs ? 1 : crashes + 1;
      await wait(retryDelay(crashes, firstRetryMs, maxRetryMs));
    }
  };
  const supervising = supervise();

  const endWatching = async () => {
    stopping = true;
    endWatch();
    await supervising;
  };

  let ended: Promise<void> | undefined;
  return {
    stop() {
      ended ??= (async () => {
        await endWatching();
        const running = child;
        if (running && running.process.exitCode === null && running.process.signalCode === null) {
          await endChild(running.process, running.exited, stopTimeoutMs);
          return;
        }
        const kept = await runningService();
        if (kept && (await startedByMonitor(recordPath, kept))) {
          await endProcess(kept.pid, stopTimeoutMs).catch(() => undefined);
        }
      })();
      return ended;
    },
    handOver() {
      ended ??= endWatching();
      return ended;
    },
  };
}

/** Sends SIGTERM, then SIGKILL after `timeoutMs`, and waits until `exited` settles. */
async function endChild(
  running: ChildProcess,
  exited: Promise<void>,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  running.kill("SIGTERM");
  const late = new Promise<"late">((done) => (timer = setTimeout(() => done("late"), timeoutMs)));
  const end = await Promise.race([exited, late]);
  clearTimeout(timer);
  if (end === "late") {
    running.kill("SIGKILL");
    await exited;
  }
}
