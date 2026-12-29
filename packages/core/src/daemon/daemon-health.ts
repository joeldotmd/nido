import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import type { NidoCopy } from "./daemon-contract.js";

export type DaemonNestHealth = {
  slug: string;
  /** Missing in a status from before the per-Nest marks. */
  id?: string;
  /** When its last refresh was written. Missing until its first refresh. */
  lastReconcileAt?: string;
  events?: number;
  findings?: number;
  /**
   * Since when its catalog is behind: the first change not cataloged yet, the monitor's start, or
   * the Nest showing up in `home.json`. Cleared once a refresh that covers it is written and the
   * Nest is watched. Missing when it's up to date.
   */
  pendingSince?: string;
  /** How long its last change, and its slowest, waited to be cataloged. */
  lastLagMs?: number;
  longestLagMs?: number;
};

export type DaemonRole = "service" | "dev";

export type DaemonHealth = {
  schema: "nido.daemon-health.v1";
  pid: number;
  state: "running" | "stopping";
  startedAt: string;
  /** The last heartbeat: the monitor rewrites its status every `heartbeatMs` while it runs. */
  updatedAt: string;
  /** Missing in a status from before the heartbeat. */
  heartbeatMs?: number;
  homePath: string;
  /** The copy of Nido the monitor runs from. Missing in a status from an older monitor. */
  copy?: NidoCopy;
  /**
   * A `service` monitor pauses while a dev build holds the monitor. Missing for one that can't
   * pause: started in a terminal from an installed copy, or an older monitor.
   */
  role?: DaemonRole;
  nests: DaemonNestHealth[];
};

function isOptional(value: object, key: string, type: "string" | "number"): boolean {
  return !(key in value) || typeof Reflect.get(value, key) === type;
}

function isDaemonNestHealth(value: unknown): value is DaemonNestHealth {
  return (
    typeof value === "object" &&
    value !== null &&
    "slug" in value &&
    typeof value.slug === "string" &&
    isOptional(value, "id", "string") &&
    isOptional(value, "lastReconcileAt", "string") &&
    isOptional(value, "events", "number") &&
    isOptional(value, "findings", "number") &&
    isOptional(value, "pendingSince", "string") &&
    isOptional(value, "lastLagMs", "number") &&
    isOptional(value, "longestLagMs", "number")
  );
}

function isNidoCopy(value: unknown): value is NidoCopy {
  return (
    typeof value === "object" &&
    value !== null &&
    "folder" in value &&
    typeof value.folder === "string" &&
    "installed" in value &&
    typeof value.installed === "boolean"
  );
}

export function isDaemonHealth(value: unknown): value is DaemonHealth {
  return (
    typeof value === "object" &&
    value !== null &&
    "schema" in value &&
    value.schema === "nido.daemon-health.v1" &&
    "pid" in value &&
    typeof value.pid === "number" &&
    "state" in value &&
    (value.state === "running" || value.state === "stopping") &&
    "startedAt" in value &&
    typeof value.startedAt === "string" &&
    "updatedAt" in value &&
    typeof value.updatedAt === "string" &&
    isOptional(value, "heartbeatMs", "number") &&
    "homePath" in value &&
    typeof value.homePath === "string" &&
    (!("copy" in value) || isNidoCopy(value.copy)) &&
    (!("role" in value) || value.role === "service" || value.role === "dev") &&
    "nests" in value &&
    Array.isArray(value.nests) &&
    value.nests.every(isDaemonNestHealth)
  );
}

/** `status.json` in the monitor's state folder (`daemonStateFolder`). */
export function daemonHealthPath(stateFolder: string): string {
  return join(stateFolder, "status.json");
}

/**
 * Keep the marker for unfinished changes separate from `status.json`. The monitor deletes its
 * status to signal that it has stopped, but the warning must survive an interrupted refresh.
 */
export function unfinishedChangesPath(stateFolder: string): string {
  return join(stateFolder, "unfinished-changes.json");
}

// Windows answers EPERM, not ENOENT, while a stopping monitor deletes its status. The delete takes
// milliseconds, so retry up to four times over 150ms. An EPERM that lasts longer, or comes from
// another system, is a real permission problem.
const HEALTH_READ_RETRY_WAITS_MS = [10, 20, 40, 80];

export type ReadDaemonHealthOptions = {
  /** Reads the file. Tests pass their own to fail a read. */
  read?: (path: string) => Promise<string>;
  /** Waits before a read retry. Tests pass their own so they don't sleep. */
  wait?: (ms: number) => Promise<void>;
  /** The system the read runs on, which decides whether EPERM is retried. */
  platform?: NodeJS.Platform;
};

/** Reads a health record from `path`: null when there's no file, or it's in another shape. */
export async function readDaemonHealthFile(
  path: string,
  options: ReadDaemonHealthOptions = {},
): Promise<DaemonHealth | null> {
  const read = options.read ?? ((file: string) => readFile(file, "utf8"));
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const platform = options.platform ?? process.platform;
  const retryWaits = platform === "win32" ? HEALTH_READ_RETRY_WAITS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      const parsed: unknown = JSON.parse(await read(path));
      // A file in another shape isn't a health record Nido can use.
      return isDaemonHealth(parsed) ? parsed : null;
    } catch (error) {
      const code = fileErrorCode(error);
      if (code === "ENOENT") return null;
      const waitMs = retryWaits[attempt];
      if (code !== "EPERM" || waitMs === undefined) throw error;
      await wait(waitMs);
    }
  }
}

export function readDaemonHealth(stateFolder: string): Promise<DaemonHealth | null> {
  return readDaemonHealthFile(daemonHealthPath(stateFolder));
}
