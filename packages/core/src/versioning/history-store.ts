import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { nodeFileSystem as fs } from "../filesystem/filesystem.js";
import { takeProcessLock } from "../filesystem/process-lock.js";
import type { GitRunner } from "../git/git-runner.js";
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
 * Whether the folder plainly isn't a history: a part is missing, or `HEAD` doesn't name a branch.
 * A part that's there and can't be read throws, so we never take a history we aren't allowed to
 * read for a folder that isn't one. Git itself says "not a git repository" for both.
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

async function assertGitOpens(git: GitRunner, gitDir: string): Promise<void> {
  const check = await git.run(["rev-parse", "--git-dir"], { gitDir, okExitCodes: [0, 128] });
  if (check.exitCode === 0) return;
  throw new VersioningError("history-damaged", { path: gitDir, detail: check.stderr });
}

async function writeAttributes(gitDir: string): Promise<void> {
  await ensureOwnFolder(join(gitDir, "info"), READABLE_FOLDER);
  await ensureOwnText(join(gitDir, "info", "attributes"), HISTORY_ATTRIBUTES);
}

/**
 * Prepares the history in a closed folder and moves it into place when it's complete. A crash
 * leaves no half-made history, and no other account can write `config` before Git closes it.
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
      // Git 3.0 may change its default, and histories must stay joinable.
      "--object-format=sha1",
      // Others may read, never write, whatever the umask or an inherited access list says. Git
      // only applies this to what it creates afterwards, so it can't be set later.
      "--shared=0644",
    ];
    await git.run(init, { gitDir: staged });
    await writeAttributes(staged);
    await fs.rename(staged, gitDir);
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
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
 * Removes the lock files a killed Git left in a history, however young. Only for the monitor's
 * start, when none of its Git processes can still be running.
 */
export async function removeGitLocks(gitDir: string): Promise<void> {
  try {
    await clearGitLocks(gitDir, Infinity);
  } catch (error) {
    throw versioningFailure(error, dirname(gitDir));
  }
}

/**
 * Opens a history for saving, creating it when there is none. Call it while holding the history's
 * lock. Anything that plainly isn't a history is moved aside, and a new one takes its place. A
 * history that Git can't open for another reason stays where it is and is reported as damaged.
 */
export async function openHistory(
  git: GitRunner,
  gitDir: string,
  now: Date = new Date(),
): Promise<OpenedHistory> {
  try {
    const found = await fs.stat(gitDir);
    let damaged = found !== null && found.kind !== "directory";
    if (found?.kind === "directory") {
      await ensureOwnFolder(gitDir, READABLE_FOLDER);
      await clearGitLocks(gitDir, now.getTime() - STALE_GIT_LOCK_MS);
      damaged = await lacksHistoryParts(gitDir);
      if (!damaged) {
        // Before Git runs, because `config` can name programs.
        await ensureOwnFile(join(gitDir, "config"));
        await assertGitOpens(git, gitDir);
        await writeAttributes(gitDir);
        return { status: "opened", setAside: null };
      }
    }
    const setAside = damaged ? await setHistoryAside(gitDir, now) : null;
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
    await assertGitOpens(git, gitDir);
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
