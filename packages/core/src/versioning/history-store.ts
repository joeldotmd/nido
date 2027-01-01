import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { nodeFileSystem as fs } from "../filesystem/filesystem.js";
import { takeProcessLock } from "../filesystem/process-lock.js";
import { GitCommandError } from "../git/git-errors.js";
import { DEFAULT_GIT_TIMEOUT_MS, type GitRunner } from "../git/git-runner.js";
import {
  ensureOwnFile,
  ensureOwnFolder,
  ensureOwnText,
  PRIVATE_FOLDER,
  READABLE_FILE,
  READABLE_FOLDER,
} from "./own-access.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";
import type { HistoryLockPaths } from "./versioning-paths.js";

/** Every history has one branch. */
export const HISTORY_BRANCH = "refs/heads/main";

/**
 * Written to each history's `info/attributes`. It outranks every `.gitattributes` file in the
 * Nest, so no filter runs and content is stored byte for byte.
 */
export const HISTORY_ATTRIBUTES = "* -text -filter -ident -eol -working-tree-encoding -crlf\n";

// Longer than any single Git command may run.
const STALE_GIT_LOCK_MS = 15 * 60_000;

export type OpenedHistory = {
  status: "opened" | "created";
  /** Where a damaged history was moved to. It's never deleted. */
  setAside: string | null;
};

/** `2026-11-10T09:30:00.000Z` as `20261110T093000Z`, for a folder name. */
function timeStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}

async function setHistoryAside(gitDir: string, now: Date): Promise<string> {
  const base = `${gitDir}.damaged-${timeStamp(now)}`;
  let target = base;
  for (let count = 2; (await fs.stat(target)) !== null; count += 1) target = `${base}-${count}`;
  await fs.rename(gitDir, target);
  return target;
}

/**
 * Git reports "not a git repository" both for missing parts and for access errors.
 * Check for missing parts or a `HEAD` that names no branch. Let read errors propagate
 * so we never move a history aside just because we lack permission to read it.
 */
async function lacksHistoryParts(gitDir: string): Promise<boolean> {
  for (const file of ["HEAD", "config"]) {
    if ((await fs.stat(join(gitDir, file)))?.kind !== "file") return true;
  }
  for (const folder of ["objects", "refs"]) {
    if ((await fs.stat(join(gitDir, folder)))?.kind !== "directory") return true;
    await fs.readdir(join(gitDir, folder));
  }
  return !(await fs.readText(join(gitDir, "HEAD"))).startsWith("ref: refs/heads/");
}

/**
 * Checks the newest commit and every tree it references. Damage to file contents goes
 * undetected because this check skips blobs.
 */
async function assertNewestVersionOpens(git: GitRunner, gitDir: string): Promise<void> {
  const run = { gitDir, okExitCodes: [0, 1, 128] };
  const newest = await git.run(["ls-tree", "-r", "-d", HISTORY_BRANCH], run);
  if (newest.exitCode === 0) return;
  // An empty history has no branch. An unreadable branch can produce a warning even on exit 0.
  const branch = await git.run(["for-each-ref", HISTORY_BRANCH], run);
  if (branch.exitCode === 0 && branch.stdout.length === 0 && branch.stderr === "") return;
  const failure = versioningFailure(
    new GitCommandError("ls-tree", newest.exitCode, newest.stderr, DEFAULT_GIT_TIMEOUT_MS),
    dirname(gitDir),
  );
  // Preserve specific errors such as denied access, which tells us nothing about damage.
  if (failure instanceof VersioningError && failure.code !== "git-failed") throw failure;
  throw new VersioningError("history-damaged", { path: gitDir, detail: newest.stderr });
}

async function writeAttributes(gitDir: string): Promise<void> {
  await ensureOwnFolder(join(gitDir, "info"), READABLE_FOLDER);
  await ensureOwnText(join(gitDir, "info", "attributes"), HISTORY_ATTRIBUTES);
}

/**
 * Build the history in a private folder so no other account can edit `config` during setup.
 * Move it into place only when complete so a crash leaves no partial history at `gitDir`.
 */
async function createHistory(git: GitRunner, gitDir: string): Promise<void> {
  const staging = `${gitDir}.new`;
  await rm(staging, { recursive: true, force: true });
  await ensureOwnFolder(staging, PRIVATE_FOLDER);
  try {
    const staged = join(staging, "history.git");
    const init = [
      "init",
      "-q",
      "--bare",
      "--template=",
      "--initial-branch=main",
      // Keep histories compatible even if Git 3.0 changes the default object format.
      "--object-format=sha1",
      // Set this at initialization. Git applies it only to files it creates afterward.
      // Other accounts should have read access only, regardless of umask or inherited access lists.
      "--shared=0644",
    ];
    // syncBranch needs a file under `refs/heads/`. Git before 2.45 ignores this setting.
    await git.run(init, { gitDir: staged, env: { GIT_DEFAULT_REF_FORMAT: "files" } });
    await writeAttributes(staged);
    // Git leaves these files unsynced. An empty `HEAD` would cause Core to set the history aside.
    for (const name of ["HEAD", "config"]) await fs.syncFile(join(staged, name));
    await fs.syncFolder(join(staged, "refs"));
    await fs.syncFolder(staged);
    await fs.rename(staged, gitDir);
    await fs.syncFolder(dirname(gitDir));
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Sync every object folder before moving the branch. Git leaves directory entries unsynced,
 * and this save may reuse objects from an interrupted save.
 */
export async function syncObjectFolders(gitDir: string): Promise<void> {
  const objects = join(gitDir, "objects");
  for (const name of await fs.readdir(objects)) {
    if (!/^[0-9a-f]{2}$|^pack$/.test(name)) continue;
    try {
      await fs.syncFolder(join(objects, name));
    } catch (error) {
      // A cleanup that outlived its monitor removes folders that got empty.
      if (!isMissingPathError(error)) throw error;
    }
  }
  await fs.syncFolder(objects);
}

/** Sync the folder after updating the branch. Git before 2.36 also needs the file synced. */
export async function syncBranch(gitDir: string): Promise<void> {
  const branch = join(gitDir, HISTORY_BRANCH);
  await fs.syncFile(branch);
  await fs.syncFolder(dirname(branch));
}

/** Moving the branch locks the branch, `HEAD` and the packed refs. A killed Git can leave any. */
async function clearGitLocks(gitDir: string, staleBefore: number): Promise<void> {
  for (const name of ["refs/heads/main.lock", "HEAD.lock", "packed-refs.lock"]) {
    const lockFile = join(gitDir, name);
    const details = await fs.describe?.(lockFile);
    if (!details) continue;
    if ((details.mtimeMs ?? Infinity) > staleBefore) {
      throw new VersioningError("save-busy", { path: lockFile });
    }
    await fs.remove(lockFile);
  }
}

/**
 * Remove all Git locks left by interrupted processes, regardless of age. Call only at
 * monitor startup, when none of its Git processes can still be running.
 */
export async function removeGitLocks(gitDir: string): Promise<void> {
  try {
    await clearGitLocks(gitDir, Infinity);
  } catch (error) {
    throw versioningFailure(error, dirname(gitDir));
  }
}

/**
 * Call with the history lock held. Create the history if missing. If the path isn't a folder,
 * required parts are missing, or `HEAD` names no branch, move the original aside and start fresh.
 * Leave the history in place if Git rejects its config or can't read the newest commit or
 * any of its trees. Report damage unless a specific error, such as denied access, explains it.
 *
 * `onSetAside` gets the new place as soon as a history was moved, because a later step can fail.
 */
export async function openHistory(
  git: GitRunner,
  gitDir: string,
  now: Date = new Date(),
  onSetAside?: (path: string) => void,
): Promise<OpenedHistory> {
  try {
    const found = await fs.stat(gitDir);
    let damaged = found !== null && found.kind !== "directory";
    if (found?.kind === "directory") {
      await ensureOwnFolder(gitDir, READABLE_FOLDER);
      await clearGitLocks(gitDir, now.getTime() - STALE_GIT_LOCK_MS);
      damaged = await lacksHistoryParts(gitDir);
      if (!damaged) {
        // Check ownership before running Git because `config` can tell Git to run programs.
        await ensureOwnFile(join(gitDir, "config"));
        await assertNewestVersionOpens(git, gitDir);
        await writeAttributes(gitDir);
        return { status: "opened", setAside: null };
      }
    }
    const setAside = damaged ? await setHistoryAside(gitDir, now) : null;
    if (setAside !== null) onSetAside?.(setAside);
    await createHistory(git, gitDir);
    return { status: "created", setAside };
  } catch (error) {
    throw versioningFailure(error, dirname(gitDir));
  }
}

/** Checks a history before reading it, and changes nothing. */
export async function openHistoryForReading(
  git: GitRunner,
  gitDir: string,
): Promise<"opened" | "absent"> {
  try {
    const found = await fs.stat(gitDir);
    if (found === null) return "absent";
    if (found.kind !== "directory" || (await lacksHistoryParts(gitDir))) {
      throw new VersioningError("history-damaged", { path: gitDir });
    }
    await assertNewestVersionOpens(git, gitDir);
    return "opened";
  } catch (error) {
    throw versioningFailure(error, dirname(gitDir));
  }
}

/**
 * Runs `work` while holding a history's lock. A lock that can't be read counts as held: a process
 * we can't check may be writing the history.
 */
export async function withHistoryLock<Result>(
  { lockFile, stateDir }: HistoryLockPaths,
  options: { timeoutMs?: number; signal?: AbortSignal },
  work: () => Promise<Result>,
): Promise<Result> {
  let release: (() => Promise<void>) | null;
  try {
    if (stateDir !== undefined) await ensureOwnFolder(stateDir, READABLE_FOLDER);
    release = await takeProcessLock(lockFile, {
      ...options,
      fs,
      unreadable: "held",
      mode: READABLE_FILE,
    });
  } catch (error) {
    throw versioningFailure(error, dirname(stateDir ?? lockFile));
  }
  if (release === null) throw new VersioningError("save-busy", { path: lockFile });
  try {
    return await work();
  } finally {
    await release();
  }
}
