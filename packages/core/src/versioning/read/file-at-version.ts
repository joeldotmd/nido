/** Finds the file that a path means in a version, also when the item was somewhere else then. */
import type { HistoryKind } from "../save-rules.js";
import { findItemVersions, type FileVersion } from "./item-versions.js";
import { isLive } from "./nest-steps.js";
import { fileInVersion, hasFolder, type FoundVersion } from "./saved-content.js";
import type { SavedFile } from "./saved-version.js";
import type { NestVersions } from "./version-lookup.js";

export type FileLookup =
  | { kind: "file"; file: SavedFile; history: HistoryKind }
  /** A folder without a page. */
  | { kind: "folder" }
  /** `lastVersion` is the newest one before it that changed the item and still has it. */
  | { kind: "none"; lastVersion: string | null };

/** People name a page in folder form by its folder. */
const namedBy = (path: string) => [path, `${path}/page.md`];

function followed(versions: NestVersions, path: string, id?: string): FileVersion[] {
  const item = findItemVersions(versions, { path, id });
  return item?.kind === "file" ? item.versions : [];
}

/**
 * The file at this path in the version. Without one, it follows the item that has the path now, or
 * had it last, back to where it was then. The other history can have that file.
 */
export function findFileAt(versions: NestVersions, found: FoundVersion, path: string): FileLookup {
  for (const name of namedBy(path)) {
    const file = fileInVersion(versions, found, name);
    if (file) return { kind: "file", file, history: found.history };
  }
  if (hasFolder(versions, found, path)) return { kind: "folder" };

  const { id, save, time } = found.version;
  for (const name of namedBy(path)) {
    const item = followed(versions, name);
    // The two versions of one save aren't written at exactly the same time.
    const until = item.findIndex(
      ({ version }) =>
        version.id === id || (save !== undefined && version.save === save) || version.time <= time,
    );
    const state = item[until];
    if (!state) continue;
    if (isLive(state)) return { kind: "file", file: state.file, history: state.history };
    const last = item.slice(until).find(isLive);
    return { kind: "none", lastVersion: last?.version.id ?? null };
  }
  return { kind: "none", lastVersion: null };
}

/** Where the newest version has the item, or null when it was deleted. */
export function newestPath(versions: NestVersions, path: string, id?: string): string | null {
  for (const name of namedBy(path)) {
    const [newest] = followed(versions, name, id);
    if (newest) return isLive(newest) ? newest.file.path : null;
  }
  return null;
}
