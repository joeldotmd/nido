/** Finds a version by its ID, and reads a file as it was in a version. */
import { dirname } from "node:path";
import type { HistoryKind } from "../save-rules.js";
import type { VersioningReader } from "../versioning-context.js";
import { nestHistoryPaths } from "../versioning-paths.js";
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

/** A file as it was in a version, also when that version didn't change it. */
export function fileInVersion(
  versions: NestVersions,
  { version: { id }, history }: FoundVersion,
  path: string,
): SavedFile | null {
  let wanted: string | undefined = id;
  for (const version of versions[history].toReversed()) {
    if (version.id !== wanted) continue;
    const here = version.files.filter((file) => file.path === path);
    const file = here.find(({ what }) => what !== "deleted");
    if (file) return file;
    if (here.length > 0 || version.files.some(({ from }) => from === path)) return null;
    wanted = version.parents[0];
  }
  return null;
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
