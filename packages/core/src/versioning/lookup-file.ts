/** Writes the lookup files. Only the monitor does, and everything in them can be read from Git. */
import { chmod, open, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { renameReplacing } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { nodeFileSystem as fs } from "../filesystem/filesystem.js";
import { appendRegularFile, readRecordText } from "../filesystem/regular-file.js";
import { withSignal, type GitRunner } from "../git/git-runner.js";
import { withHistoryLock } from "./history-store.js";
import { assertOwnHistory } from "./housekeeping.js";
import { ensureOwnFile, READABLE_FILE } from "./own-access.js";
import { lookupLine, parseLookup } from "./read/saved-version.js";
import { newestVersion, versionsSince } from "./read/version-lookup.js";
import { listVersionIds, readVersionsFromGit, type VersionId } from "./read/versions-from-git.js";
import type { VersioningContext } from "./versioning-context.js";
import { versioningFailure } from "./versioning-errors.js";
import { nestHistoryPaths, type LookedUpHistoryPaths } from "./versioning-paths.js";

/** A save adds up to this many missing versions. More wait for `repairLookups`. */
const ADD_LIMIT = 100;
const TAIL_BYTES = 64 * 1024;
const NEWLINE = 0x0a;

/** The ID in the last line, without reading the whole file. Null when that line can't be used. */
async function lastVersionIn(path: string): Promise<string | null> {
  const handle = await open(path, "r").catch((error: unknown) => {
    if (isMissingPathError(error)) return null;
    throw error;
  });
  if (handle === null) return null;
  try {
    const { size } = await handle.stat();
    for (let length = TAIL_BYTES; ; length *= 4) {
      const start = Math.max(0, size - length);
      const tail = Buffer.alloc(size - start);
      await handle.read(tail, 0, tail.length, start);
      if (tail.at(-1) !== NEWLINE) return null;
      const lineStart = tail.lastIndexOf(NEWLINE, -2) + 1;
      if (lineStart === 0 && start > 0) continue;
      const line: unknown = JSON.parse(tail.toString("utf8", lineStart));
      const id = typeof line === "object" && line !== null && "id" in line ? line.id : null;
      return typeof id === "string" && /^[0-9a-f]{40}$/.test(id) ? id : null;
    }
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  } finally {
    await handle.close();
  }
}

async function append(
  git: GitRunner,
  { gitDir, lookupFile }: LookedUpHistoryPaths,
  versions: readonly VersionId[],
): Promise<void> {
  if (versions.length === 0) return;
  await ensureOwnFile(lookupFile);
  for await (const group of readVersionsFromGit(git, gitDir, versions)) {
    await appendRegularFile(lookupFile, group.map(lookupLine).join(""));
  }
}

/** Readers see the old file until the new one is complete, and so does a canceled build. */
async function build(
  git: GitRunner,
  { gitDir, lookupFile }: LookedUpHistoryPaths,
  versions: readonly VersionId[],
): Promise<void> {
  const unfinished = `${lookupFile}.new`;
  await rm(unfinished, { force: true });
  try {
    await fs.writeTextExclusive(unfinished, "", READABLE_FILE);
    // Restores read permissions the umask may have removed.
    await chmod(unfinished, READABLE_FILE);
    for await (const group of readVersionsFromGit(git, gitDir, versions)) {
      await appendRegularFile(unfinished, group.map(lookupLine).join(""));
    }
    await renameReplacing(fs, unfinished, lookupFile);
  } finally {
    await rm(unfinished, { force: true }).catch(() => undefined);
  }
}

/**
 * Adds a history's newest versions to its lookup file. Call it with the history lock held. It
 * gives false when the whole file has to be built again and that would take long.
 */
export async function addToLookup(git: GitRunner, history: LookedUpHistoryPaths): Promise<boolean> {
  const { gitDir, lookupFile } = history;
  const tip = await newestVersion(git, gitDir);
  if (tip === null) return true;
  const limit = ADD_LIMIT + 1;
  const last = await lastVersionIn(lookupFile);
  const newer = last && (await versionsSince(git, gitDir, tip, last, limit));
  const versions = newer || (await listVersionIds(git, gitDir, tip, { limit }));
  if (versions.length > ADD_LIMIT) return false;
  await (newer ? append : build)(git, history, versions);
  return true;
}

async function isUpToDate({ lookupFile }: LookedUpHistoryPaths, tip: string): Promise<boolean> {
  const text = await readRecordText(fs, lookupFile).catch(() => null);
  return text !== null && text.endsWith("\n") && parseLookup(text)?.at(-1)?.id === tip;
}

/**
 * Checks both lookup files of a Nest from the first line to the last, and builds one again if it's
 * missing, damaged or behind. A canceled run leaves the old file.
 */
export async function repairLookups(
  context: VersioningContext,
  nestId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { homePath } = context;
  const { lock, main, deviceOnly } = nestHistoryPaths(homePath, nestId);
  const git = withSignal(context.git, signal);
  await withHistoryLock(lock, { signal }, async () => {
    for (const history of [main, deviceOnly]) {
      const { gitDir } = history;
      try {
        if ((await fs.stat(gitDir)) === null) continue;
        await assertOwnHistory(gitDir);
        const tip = await newestVersion(git, gitDir);
        if (tip === null || (await isUpToDate(history, tip))) continue;
        await build(git, history, await listVersionIds(git, gitDir, tip));
      } catch (error) {
        throw versioningFailure(error, dirname(gitDir));
      }
    }
  });
}
