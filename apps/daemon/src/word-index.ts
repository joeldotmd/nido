import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { ignoreFolderFlags } from "./bun-flags.js";

const UPDATE_ENTRY = resolve(import.meta.dir, "word-index-process.ts");

/** Give files time to age past the 2s cutoff before the first update. */
const QUIET_MS = 5000;

const BETWEEN_UPDATES_MS = 60_000;

/** A stalled drive could block every later update. */
const LONGEST_UPDATE_MS = 30 * 60_000;

const KILLED_WAIT_MS = 1000;

/** Use this in place of a Nest ID to update all repository indexes. */
export const REPOSITORIES = "repositories";

export type WordIndexLaunch = {
  /** The monitor can append both Nest IDs and `REPOSITORIES` to this command. */
  command: string[];
  quietMs?: number;
  betweenUpdatesMs?: number;
};

export function wordIndexLaunch(homePath: string): WordIndexLaunch {
  return { command: [process.execPath, ...ignoreFolderFlags(), UPDATE_ENTRY, homePath] };
}

export type WordIndexKeeper = {
  /** Queue one Nest by ID or all repositories with `REPOSITORIES`. */
  changed(id: string): void;
  /** SQLite rolls back the unfinished batch if the monitor stops the update. */
  stop(): Promise<void>;
};

/** Run SQLite writes in a separate process so they can't block the monitor. */
export function keepWordIndexes({
  command,
  quietMs = QUIET_MS,
  betweenUpdatesMs = BETWEEN_UPDATES_MS,
}: WordIndexLaunch): WordIndexKeeper {
  const pending = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: { child: ChildProcess; ended: Promise<void> } | undefined;
  let startedAt = -Infinity;
  let stopping = false;

  const schedule = () => {
    if (stopping || timer || running || pending.size === 0) return;
    const wait = Math.max(quietMs, startedAt + betweenUpdatesMs - performance.now());
    timer = setTimeout(update, wait);
  };

  const update = () => {
    timer = undefined;
    startedAt = performance.now();
    const ids = [...pending.keys()];
    // Keep recently changed Nests queued in case this update skips their newest files.
    for (const [id, changedAt] of pending) {
      if (startedAt - changedAt >= quietMs / 2) pending.delete(id);
    }
    const [program = "", ...args] = command;
    const child = spawn(program, [...args, ...ids], {
      stdio: ["ignore", "ignore", "inherit"],
      windowsHide: true,
      timeout: LONGEST_UPDATE_MS,
      killSignal: "SIGKILL",
    });
    const ended = new Promise<void>((done) => {
      child.once("error", () => done());
      child.once("exit", () => done());
    }).then(() => {
      running = undefined;
      schedule();
    });
    running = { child, ended };
  };

  return {
    changed(id) {
      pending.set(id, performance.now());
      schedule();
    },
    async stop() {
      stopping = true;
      clearTimeout(timer);
      if (!running) return;
      running.child.kill("SIGKILL");
      let late: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        running.ended,
        new Promise((done) => (late = setTimeout(done, KILLED_WAIT_MS))),
      ]);
      clearTimeout(late);
    },
  };
}
