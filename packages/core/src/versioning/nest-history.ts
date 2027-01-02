/** What a Nest's version history is doing. Reading it never starts Git. */
import { join, posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readNestIdAndName, readNestMetadata } from "../nests/nest-details.js";
import { readHistoryState } from "./history-state.js";
import { type HistoryStatus, readHistoryStatus } from "./history-status.js";
import { missingFolder } from "./save-file-list.js";
import { LIMITED_SAVE_MAX_PATHS } from "./changed-paths.js";
import {
  parseVersionHistorySettings,
  type SettingWarning,
  type VersionHistorySettings,
} from "./version-history-settings.js";
import { type HistoryWriter, readHistoryWriter } from "./writer-lock.js";

export type NestHistoryFacts = {
  nestId: string;
  nestName: string;
  /** Check `enabled` first: a Nest that was turned off keeps its last `status`. */
  settings: VersionHistorySettings;
  warnings: SettingWarning[];
  /** When `nest.json` last changed, in milliseconds. */
  settingsChangedAt: number;
  /** Null before the monitor wrote one. */
  status: HistoryStatus | null;
  writer: HistoryWriter;
  /** The private folder a pause is about. The status never holds its name. */
  missingPrivateFolder: string | null;
  /**
   * Repositories in the Nest that are left to their own Git. Null when this account can't open the
   * histories, or before the first version. The status then still has their number.
   */
  repositories: string[] | null;
  /** What the monitor can't read. Null when this account can't open the histories. */
  unread: {
    paths: string[];
    /** False when one stands for a whole folder, or when the monitor left some out. */
    isEveryFile: boolean;
  } | null;
};

/** Null when `nest.json` can't be read. */
export async function readNestHistory(
  homePath: string,
  nestRoot: string,
): Promise<NestHistoryFacts | null> {
  const nest = await readNestIdAndName(nestRoot);
  const metadata = await readNestMetadata(nestRoot);
  if (!nest || !metadata) return null;
  const { settings, warnings } = parseVersionHistorySettings(metadata.versionHistory);
  const status = await readHistoryStatus(homePath, nest.id);
  const state = await readHistoryState(homePath, nest.id);
  const isFolderMissing = status?.pause?.code === "private-folder-missing";
  const file = await nodeFileSystem.describe(join(nestRoot, ".nido", "nest.json"));
  return {
    nestId: nest.id,
    nestName: nest.name,
    settings,
    warnings,
    settingsChangedAt: file?.mtimeMs ?? 0,
    status,
    writer: await readHistoryWriter(homePath),
    missingPrivateFolder: isFolderMissing ? await missingFolder(nestRoot, settings) : null,
    repositories:
      state?.repositories.filter((path) => settings.repositories.get(path) !== "save-files") ??
      null,
    unread: state && {
      paths: state.unread,
      isEveryFile: await isEveryFile(nestRoot, state.unread),
    },
  };
}

async function isEveryFile(nestRoot: string, paths: readonly string[]): Promise<boolean> {
  if (paths.length >= LIMITED_SAVE_MAX_PATHS) return false;
  for (const path of paths) {
    // A folder whose rules can't be read is left out as a whole.
    if (posix.basename(path) === ".gitignore") return false;
    const found = await nodeFileSystem
      .describe(join(nestRoot, ...path.split("/")))
      .catch(() => null);
    if (found?.kind !== "file") return false;
  }
  return true;
}
