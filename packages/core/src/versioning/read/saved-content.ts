/** Finds a version by its ID, and reads a file as it was in a version. */
import { dirname } from "node:path";
import type { HistoryKind } from "../save-rules.js";
import type { VersioningReader } from "../versioning-context.js";
import { nestHistoryPaths } from "../versioning-paths.js";
import { isBelow } from "./folder-versions.js";
import { readObjects, readObjectSizes } from "./git-objects.js";
import type { SavedFile, SavedVersion } from "./saved-version.js";
import { assertCanOpen, readTwice, type NestVersions } from "./version-lookup.js";

export type FoundVersion = { version: SavedVersion; history: HistoryKind };

/** The versions whose ID begins like this. Several mean that `beginning` is too short. */
export function findVersions(versions: NestVersions, beginning: string): FoundVersion[] {
  if (!/^[0-9a-f]{4,40}$/iu.test(beginning)) return [];
  const start = beginning.toLowerCase();
  const kinds = ["main", "device-only"] as const;
  return kinds.flatMap((history) =>
    versions[history]
      .filter(({ id }) => id.startsWith(start))
      .map((version) => ({ version, history })),
  );
}

/** A version and the ones it goes back to, the newest first. */
export function* backFrom(versions: NestVersions, { version: { id }, history }: FoundVersion) {
  let wanted: string | undefined = id;
  for (const version of versions[history].toReversed()) {
    if (version.id !== wanted) continue;
    yield version;
    wanted = version.parents[0];
  }
}

/** A file as it was in a version, also when that version didn't change it. */
export function fileInVersion(
  versions: NestVersions,
  found: FoundVersion,
  path: string,
): SavedFile | null {
  for (const { files } of backFrom(versions, found)) {
    const here = files.filter((file) => file.path === path);
    const file = here.find(({ what }) => what !== "deleted");
    if (file) return file;
    if (here.length > 0 || files.some(({ from }) => from === path)) return null;
  }
  return null;
}

/** Whether a version has a file inside this folder. */
export function hasFolder(versions: NestVersions, found: FoundVersion, folder: string): boolean {
  /** Files that a newer version changed, moved or deleted. */
  const later = new Set<string>();
  for (const { files } of backFrom(versions, found)) {
    const isThere = files.some(
      ({ path, what }) => what !== "deleted" && isBelow(path, folder) && !later.has(path),
    );
    if (isThere) return true;
    for (const { path, from } of files) {
      later.add(path);
      if (from !== undefined) later.add(from);
    }
  }
  return false;
}

/** A link's content is the path it points to. */
export type SavedContent = { kind: "content"; bytes: Buffer } | { kind: "too-large"; size: number };

/** Reads what a saved file held, unless it's larger than `maxBytes`. */
export async function readSavedContent(
  { homePath, git }: VersioningReader,
  nestId: string,
  history: HistoryKind,
  { object }: Pick<SavedFile, "object">,
  maxBytes: number,
): Promise<SavedContent> {
  const paths = nestHistoryPaths(homePath, nestId);
  const { gitDir } = history === "main" ? paths.main : paths.deviceOnly;
  await assertCanOpen(homePath);
  return readTwice(dirname(gitDir), async () => {
    // Git's own size, because the whole content is in memory once it's read.
    const size = (await readObjectSizes(git, gitDir, [object])).get(object) ?? 0;
    if (size > maxBytes) return { kind: "too-large", size };
    const bytes = (await readObjects(git, gitDir, [object])).get(object) ?? Buffer.alloc(0);
    return { kind: "content", bytes };
  });
}
