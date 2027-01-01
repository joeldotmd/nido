import { stat } from "node:fs/promises";
import { fileErrorCode, readSettings, settingsFilePath } from "@nido/core";
import type { FreeBytes } from "@nido/core/versioning";
import {
  ensureDeviceIdentity,
  openVersioning,
  prepareHistoryFolders,
  takeWriterLock,
  type VersioningContext,
} from "@nido/core/versioning-write";

/** How often it tries again to become the one that saves, or to open the histories. */
const RETRY_MS = 60_000;

const READABLE_KEY = "versionHistory.readableByOtherAccounts";

export type HistoryHomeState =
  /** Another monitor saves, or may be saving. It also writes the status, so leave that alone. */
  | { status: "not-ours" }
  | { status: "failed"; code: string }
  | { status: "ready"; context: VersioningContext };

export type HistoryHome = {
  /** Takes `writer.lock` and opens the histories, unless that's done. Follows the Home's setting. */
  check(): Promise<HistoryHomeState>;
  /** Lets go of `writer.lock`. Call it once nothing is being saved anymore. */
  close(): Promise<void>;
};

/** Changes whenever the file does. Null when it can't be found. */
export async function fileStamp(path: string): Promise<string | null> {
  try {
    const { mtimeNs, ctimeNs, size, ino } = await stat(path, { bigint: true });
    return [mtimeNs, ctimeNs, size, ino].join(":");
  } catch {
    return null;
  }
}

/** The code of an error for the status file. Its message can hold paths, so it's left out. */
export function historyFailureCode(error: unknown): string {
  const code = fileErrorCode(error);
  // Version history's own codes are words. A system code, such as EIO, means nothing to users.
  return code === undefined || /^E[A-Z0-9]+$/.test(code) ? "failed" : code;
}

export function createHistoryHome(options: {
  homePath: string;
  stateFolder: string;
  now: () => Date;
  clock: () => number;
  freeBytes?: FreeBytes | undefined;
}): HistoryHome {
  const { homePath, stateFolder, now, clock, freeBytes } = options;
  let release: (() => Promise<void>) | null = null;
  let state: HistoryHomeState = { status: "not-ours" };
  let retryAt = -Infinity;
  let settingsStamp: string | null | undefined;
  let readableByOtherAccounts = false;
  let isClosed = false;

  /** Keeps the last known value while the settings can't be read. */
  const readAccess = async (): Promise<boolean> => {
    const { status, values, issues } = await readSettings(homePath);
    const isUsable = status !== "invalid" && !issues.some(({ key }) => key === READABLE_KEY);
    return isUsable ? values[READABLE_KEY] : readableByOtherAccounts;
  };

  const followSetting = async () => {
    const stamp = await fileStamp(settingsFilePath(homePath));
    if (stamp === settingsStamp) return;
    const readable = await readAccess();
    if (readable !== readableByOtherAccounts) {
      await prepareHistoryFolders(homePath, { readableByOtherAccounts: readable });
      readableByOtherAccounts = readable;
    }
    settingsStamp = stamp;
  };

  const open = async (): Promise<HistoryHomeState> => {
    const device = await ensureDeviceIdentity(stateFolder, { now });
    release ??= await takeWriterLock(homePath, device);
    if (!release) return { status: "not-ours" };
    if (isClosed) {
      await release();
      return { status: "not-ours" };
    }
    settingsStamp = await fileStamp(settingsFilePath(homePath));
    readableByOtherAccounts = await readAccess();
    const context = await openVersioning(homePath, {
      device,
      now,
      readableByOtherAccounts,
      freeBytes,
    });
    return { status: "ready", context };
  };

  return {
    async check() {
      if (state.status === "ready") {
        // Tried again at the next check. It doesn't stop saving.
        await followSetting().catch(() => undefined);
        return state;
      }
      if (isClosed || clock() < retryAt) return state;
      retryAt = clock() + RETRY_MS;
      try {
        state = await open();
      } catch (error) {
        state = release
          ? { status: "failed", code: historyFailureCode(error) }
          : { status: "not-ours" };
      }
      return state;
    },
    async close() {
      isClosed = true;
      state = { status: "not-ours" };
      await release?.();
      release = null;
    },
  };
}
