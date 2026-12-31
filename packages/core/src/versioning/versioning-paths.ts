import { join } from "node:path";
import { isValidUuidv7 } from "../utils/id.js";
import { VersioningError } from "./versioning-errors.js";

export type HistoryPaths = {
  gitDir: string;
  /** Index filename prefix. The suffix identifies the saved version. */
  indexBase: string;
};

/** The lookup file says which files each version changed. It's derived from the history. */
export type LookedUpHistoryPaths = HistoryPaths & { lookupFile: string };

/** Omit `stateDir` for the Home so locking preserves the privacy settings on `home/`. */
export type HistoryLockPaths = { lockFile: string; stateDir?: string };

export type NestHistoryPaths = {
  main: LookedUpHistoryPaths;
  /** Holds the folders that never leave this device. It's never pushed. */
  deviceOnly: LookedUpHistoryPaths;
  lock: Required<HistoryLockPaths>;
};

export type HomeHistoryPaths = { settings: HistoryPaths; lock: HistoryLockPaths };

export function versioningRoot(homePath: string): string {
  return join(homePath, ".nido", "versioning");
}

/** The folders that hold saved versions. Only the monitor's account can open them by default. */
export function historyFolders(homePath: string): { nests: string; home: string } {
  const root = versioningRoot(homePath);
  return { nests: join(root, "nests"), home: join(root, "home") };
}

/**
 * The folder is named after the Nest's ID, so a moved or renamed Nest keeps its history. Throws
 * for anything but a UUIDv7, because the ID could otherwise lead out of the folder.
 */
export function nestHistoryPaths(homePath: string, nestId: string): NestHistoryPaths {
  if (!isValidUuidv7(nestId)) throw new VersioningError("nest-invalid", { detail: nestId });
  const { nests } = historyFolders(homePath);
  const stateDir = join(nests, nestId);
  return {
    main: {
      gitDir: join(nests, `${nestId}.git`),
      indexBase: join(stateDir, "main.index"),
      lookupFile: join(stateDir, "lookup.jsonl"),
    },
    deviceOnly: {
      gitDir: join(nests, `${nestId}.device.git`),
      indexBase: join(stateDir, "device.index"),
      lookupFile: join(stateDir, "lookup-device.jsonl"),
    },
    lock: { lockFile: join(stateDir, "history.lock"), stateDir },
  };
}

export function homeHistoryPaths(homePath: string): HomeHistoryPaths {
  const { home } = historyFolders(homePath);
  return {
    settings: { gitDir: join(home, "settings.git"), indexBase: join(home, "settings.index") },
    lock: { lockFile: join(home, "history.lock") },
  };
}
