/** Reads the versions of a Nest from its lookup files, and from Git what those don't have yet. */
import { dirname } from "node:path";
import { fileErrorCode, isPermissionError } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readRecordText } from "../../filesystem/regular-file.js";
import type { GitRunner } from "../../git/git-runner.js";
import { HISTORY_BRANCH, openHistoryForReading } from "../history-store.js";
import type { HistoryKind } from "../save-rules.js";
import type { VersioningReader } from "../versioning-context.js";
import { systemAccountName, VersioningError, versioningFailure } from "../versioning-errors.js";
import {
  historyFolders,
  nestHistoryPaths,
  type LookedUpHistoryPaths,
} from "../versioning-paths.js";
import { parseLookup, type SavedVersion } from "./saved-version.js";
import { listVersionIds, readVersionsFromGit, type VersionId } from "./versions-from-git.js";

/** The versions in each history, the oldest first. A version always comes after its parents. */
export type NestVersions = Record<HistoryKind, SavedVersion[]>;

/** The newest version's Git ID, or null when there's none. */
export async function newestVersion(git: GitRunner, gitDir: string): Promise<string | null> {
  const args = ["for-each-ref", "--format=%(objectname)", HISTORY_BRANCH];
  return (await git.run(args, { gitDir })).stdout.toString("utf8").trim() || null;
}

/**
 * The versions that a lookup file ending with `last` doesn't have yet. Null when it can't go on
 * from there: the branch was set back, or an older history was joined.
 */
export async function versionsSince(
  git: GitRunner,
  gitDir: string,
  tip: string,
  last: string,
  limit?: number,
): Promise<VersionId[] | null> {
  if (last === tip) return [];
  const newer = await listVersionIds(git, gitDir, tip, { after: last, limit }).catch(() => null);
  if (newer === null || newer.some(({ parents }) => parents.length !== 1)) return null;
  // With a limit, the first one can be missing. The caller gives up on so many anyway.
  const isComplete = newer[0]?.parents[0] === last || newer.length === limit;
  return isComplete ? newer : null;
}

async function readHistory(
  git: GitRunner,
  { gitDir, lookupFile }: LookedUpHistoryPaths,
): Promise<SavedVersion[]> {
  // The file first: read after the branch, it could already hold a newer version.
  const text = await readRecordText(nodeFileSystem, lookupFile).catch(() => null);
  if ((await nodeFileSystem.stat(gitDir)) === null) return [];
  const tip = await newestVersion(git, gitDir).catch(async (error: unknown) => {
    // It says what's wrong with a damaged history.
    await openHistoryForReading(git, gitDir);
    throw error;
  });
  if (tip === null) return [];
  const known = text === null ? null : parseLookup(text);
  const last = known?.at(-1);
  const newer = last ? await versionsSince(git, gitDir, tip, last.id) : null;
  const versions = known && newer ? known : [];
  const missing = newer ?? (await listVersionIds(git, gitDir, tip));
  for await (const group of readVersionsFromGit(git, gitDir, missing)) {
    for (const version of group) versions.push(version);
  }
  return versions;
}

/**
 * Packing and saving can remove a file of Git's just when it's read. The content is then somewhere
 * else, so reading once more finds it.
 */
export async function readTwice<Result>(storagePath: string, read: () => Promise<Result>) {
  try {
    return await read().catch(read);
  } catch (error) {
    throw versioningFailure(error, storagePath);
  }
}

export async function assertCanOpen(homePath: string): Promise<void> {
  const { nests } = historyFolders(homePath);
  try {
    await nodeFileSystem.readdir(nests);
  } catch (error) {
    const account = systemAccountName();
    if (isPermissionError(error))
      throw new VersioningError("versions-private", { path: nests, account });
    if (fileErrorCode(error) === "ENOENT")
      throw new VersioningError("versions-missing", { path: nests });
    throw versioningFailure(error, nests);
  }
}

/** The main history only knows how many files became device-only. The other one has their names. */
function markMovedToDeviceOnly({ main, "device-only": deviceOnly }: NestVersions): void {
  const present = new Set<string>();
  let next = 0;
  for (const version of main) {
    if (version.movedToDeviceOnly === undefined) continue;
    for (let other = deviceOnly[next]; other; other = deviceOnly[(next += 1)]) {
      if (other.time > version.time && other.save !== version.save) break;
      for (const { path, what, from } of other.files) {
        if (from !== undefined) present.delete(from);
        if (what === "deleted") present.delete(path);
        else present.add(path);
      }
    }
    for (const file of version.files) {
      if (file.what === "deleted" && !file.left && present.has(file.path)) {
        file.left = "moved-to-device-only";
      }
    }
  }
}

/**
 * Every version of a Nest. It writes nothing, and works while the monitor saves or packs. A Nest
 * that was never saved has none. `versions-private` and `versions-missing` say that this account
 * can't open the Home's histories, or that the Home has none.
 */
export async function readNestVersions(
  { homePath, git }: VersioningReader,
  nestId: string,
): Promise<NestVersions> {
  const paths = nestHistoryPaths(homePath, nestId);
  await assertCanOpen(homePath);
  const read = (history: LookedUpHistoryPaths) =>
    readTwice(dirname(history.gitDir), () => readHistory(git, history));
  const [main, deviceOnly] = await Promise.all([read(paths.main), read(paths.deviceOnly)]);
  const versions: NestVersions = { main, "device-only": deviceOnly };
  markMovedToDeviceOnly(versions);
  return versions;
}
