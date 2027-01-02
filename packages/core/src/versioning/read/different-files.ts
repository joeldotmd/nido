/** Finds every file that differs between two versions of a Nest, in both of its histories. */
import { dirname } from "node:path";
import type { GitRunner } from "../../git/git-runner.js";
import type { HistoryKind } from "../save-rules.js";
import type { VersioningReader } from "../versioning-context.js";
import { nestHistoryPaths } from "../versioning-paths.js";
import {
  changedFiles,
  countObjects,
  type FileChange,
  type FileSide,
  NO_CONTENT,
} from "./changed-files.js";
import { isBelow } from "./folder-versions.js";
import { backFrom, type FoundVersion } from "./saved-content.js";
import { assertCanOpen, readTwice, type NestVersions } from "./version-lookup.js";
import { listFiles, type RawSide, withItemIds } from "./versions-from-git.js";

export type StoredFile = FileSide & { history: HistoryKind };

/** Null when that version has no such file. */
export type DifferentFile = { before: StoredFile | null; after: StoredFile | null };

/** The version that a history had when `found` was saved, or null when it had none yet. */
function versionThen(
  versions: NestVersions,
  { version, history }: FoundVersion,
  wanted: HistoryKind,
): string | null {
  if (history === wanted) return version.id;
  const { save, time } = version;
  const newest = versions[wanted].at(-1);
  if (!newest) return null;
  // Nido's own versions first: a joined history can have been written at the same time.
  const own = [...backFrom(versions, { version: newest, history: wanted })];
  // The two versions of one save aren't written at exactly the same time.
  const same = save === undefined ? undefined : own.find((one) => one.save === save);
  const isThen = (one: { time: string }) => one.time <= time;
  return (same ?? own.find(isThen) ?? versions[wanted].findLast(isThen))?.id ?? null;
}

type ListedFile = RawSide & { history: HistoryKind };
type Stored = { gitDir: string; version: string | null };

/** All files of the Nest then. A file in both histories counts once, as in the main one. */
async function filesThen(
  git: GitRunner,
  stored: Readonly<Record<HistoryKind, Stored>>,
): Promise<Map<string, ListedFile>> {
  const files = new Map<string, ListedFile>();
  for (const history of ["device-only", "main"] as const) {
    const { gitDir, version } = stored[history];
    if (version === null) continue;
    for (const file of await listFiles(git, gitDir, version)) {
      files.set(file.path, { ...file, history });
    }
  }
  return files;
}

async function addItemIds(
  git: GitRunner,
  stored: Readonly<Record<HistoryKind, Stored>>,
  files: readonly ListedFile[],
): Promise<Map<string, StoredFile>> {
  const found = new Map<string, StoredFile>();
  for (const history of ["device-only", "main"] as const) {
    const { gitDir, version } = stored[history];
    const own = files.filter((file) => file.history === history);
    if (version === null || own.length === 0) continue;
    for (const file of await withItemIds(git, gitDir, version, own)) {
      found.set(file.path, { ...file, history });
    }
  }
  return found;
}

function storedAt(
  homePath: string,
  nestId: string,
  versions: NestVersions,
  found: FoundVersion,
): Record<HistoryKind, Stored> {
  const paths = nestHistoryPaths(homePath, nestId);
  return {
    main: { gitDir: paths.main.gitDir, version: versionThen(versions, found, "main") },
    "device-only": {
      gitDir: paths.deviceOnly.gitDir,
      version: versionThen(versions, found, "device-only"),
    },
  };
}

/** The files that a folder had then, in both histories, with Git's ID for their content by path. */
export async function listFolderFiles(
  { homePath, git }: VersioningReader,
  nestId: string,
  versions: NestVersions,
  found: FoundVersion,
  folder: string,
): Promise<Map<string, string>> {
  await assertCanOpen(homePath);
  return readTwice(dirname(nestHistoryPaths(homePath, nestId).main.gitDir), async () => {
    const files = await filesThen(git, storedAt(homePath, nestId, versions, found));
    const inFolder = [...files.values()].filter(({ path }) => isBelow(path, folder));
    return new Map(inFolder.map(({ path, object }) => [path, object]));
  });
}

/**
 * Sorted by path. A move shows as one file when the item's ID or exactly equal content proves it.
 * Any other move is a deleted and an added file.
 */
export async function listDifferentFiles(
  { homePath, git }: VersioningReader,
  nestId: string,
  versions: NestVersions,
  before: FoundVersion,
  after: FoundVersion,
): Promise<DifferentFile[]> {
  const paths = nestHistoryPaths(homePath, nestId);
  await assertCanOpen(homePath);
  return readTwice(dirname(paths.main.gitDir), async () => {
    const storedBefore = storedAt(homePath, nestId, versions, before);
    const storedAfter = storedAt(homePath, nestId, versions, after);
    const allBefore = await filesThen(git, storedBefore);
    const allAfter = await filesThen(git, storedAfter);
    const without = (files: Map<string, ListedFile>, others: Map<string, ListedFile>) =>
      [...files.values()].filter(({ path, object, link }) => {
        const other = others.get(path);
        return other?.object !== object || other.link !== link;
      });
    const old = await addItemIds(git, storedBefore, without(allBefore, allAfter));
    const current = await addItemIds(git, storedAfter, without(allAfter, allBefore));

    const removed = [...old.values()].filter(({ path }) => !current.has(path));
    const added = [...current.values()].filter(({ path }) => !old.has(path));
    const [countsBefore, countsAfter] = [countObjects(removed), countObjects(added)];
    const onlyRemoved = new Map(
      removed
        .filter(({ object }) => object !== NO_CONTENT && countsBefore.get(object) === 1)
        .map((file) => [file.object, file]),
    );
    const moves = added.flatMap((file): FileChange[] => {
      const from = countsAfter.get(file.object) === 1 ? onlyRemoved.get(file.object) : undefined;
      return from ? [{ before: from, after: file, isMove: true }] : [];
    });
    const isMoved = new Set(moves.flatMap(({ before, after }) => [before, after]));
    const others = [...new Set([...old.keys(), ...current.keys()])]
      .map((path) => ({ before: old.get(path) ?? null, after: current.get(path) ?? null }))
      .filter((one) => !isMoved.has(one.before) && !isMoved.has(one.after))
      .map((one): FileChange => ({ ...one, isMove: false }));
    return changedFiles([...moves, ...others]).map(({ path, from, what }) => ({
      before: what === "added" ? null : (old.get(from ?? path) ?? null),
      after: what === "deleted" ? null : (current.get(path) ?? null),
    }));
  });
}
