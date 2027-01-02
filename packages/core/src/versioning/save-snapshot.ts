import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { renameReplacing } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { measureRegularFile, NotRegularFileError } from "../filesystem/regular-file.js";
import { GitCommandError } from "../git/git-errors.js";
import { DEFAULT_GIT_TIMEOUT_MS, withSignal, type GitRunner } from "../git/git-runner.js";
import { createId } from "../utils/id.js";
import { freeBytesAt, SPACE_TO_KEEP_BYTES, type FreeBytes } from "./disk-space.js";
import { HISTORY_BRANCH, syncBranch, syncObjectFolders } from "./history-store.js";
import { sameFileFacts, type FileFacts, type SaveWarning } from "./save-file-list.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";
import type { HistoryPaths } from "./versioning-paths.js";

export type SnapshotResult =
  | { status: "saved"; version: string; warnings: SaveWarning[] }
  | { status: "unchanged"; warnings: SaveWarning[] };

export type SnapshotInput = {
  git: GitRunner;
  history: HistoryPaths;
  /** Paths are relative to the Nest, or to the Home for its settings history. */
  workTree: string;
  /** The files this version holds, each as it was when the list was made. */
  wanted: ReadonlyMap<string, FileFacts>;
  /** Reuse the last saved contents of these paths without reading them again. */
  keep: (path: string) => boolean;
  /** A file as it is now, or null when it's gone or is no longer a file or a symlink. */
  describe: (path: string) => Promise<FileFacts | null>;
  now: Date;
  /** `freeBytesAt` when left out. */
  freeBytes?: FreeBytes | undefined;
  /**
   * Cancels everything before `write`. That one always runs to its end, or the caller couldn't
   * tell whether the version exists.
   */
  signal?: AbortSignal | undefined;
  /** How much of `wanted` was read so far. */
  onProgress?: ((files: number, bytes: number) => void) | undefined;
};

export type WriteOptions = {
  message: string;
  /** Writes a version even when no file differs from the last one. */
  evenIfUnchanged?: boolean;
};

/** Files read into Git, before there's a version of them. Always call `discard` in the end. */
export type PreparedSnapshot = {
  warnings: SaveWarning[];
  /** Gives these paths what the last version has for them, or nothing if it doesn't have them. */
  putBack: (isPutBack: (path: string) => boolean) => Promise<void>;
  /** Adds the last saved copies of these files from another history of the same Nest. */
  copyFrom: (other: HistoryPaths, paths: ReadonlySet<string>) => Promise<void>;
  /** The files the last version has and this one doesn't. */
  removedPaths: () => Promise<string[]>;
  write: (options: WriteOptions) => Promise<SnapshotResult>;
  /** Leaves the history as it was, unless `write` finished. */
  discard: () => Promise<void>;
};

const ZERO_ID = "0".repeat(40);
/** The tree of a version with no files, which every Git knows. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
// Each batch runs in one Git process. Limit the work per process so the timeout is useful,
// but keep batches large enough to avoid frequent process starts on Windows.
const BATCH_FILES = { min: 1000, max: 10_000 };
const BATCH_BYTES = { min: 100 * 1024 ** 2, max: 1024 ** 3 };
/** Progress is only known after a batch, so a large save that shows it gets about this many. */
const PROGRESS_STEPS = 50;
const WRITE_TIMEOUT_MS = 10 * 60_000;
/** How often a file that changed during the save is read again. */
const SETTLE_ROUNDS = 3;
/** With more than this to save, Git skips files that look the same as in the last version. */
const ALWAYS_READ_MAX_FILES = 1000;
const ALWAYS_READ_MAX_BYTES = 100 * 1024 ** 2;
const IDENTITY = { name: "Nido", email: "nido@nido.invalid" };

const nulList = (paths: string[]) => (paths.length > 0 ? `${paths.join("\0")}\0` : "");
const splitNul = (output: Buffer) => output.toString("utf8").split("\0").filter(Boolean);
const text = (output: Buffer) => output.toString("utf8").trim();

/** Git replaces ASCII control characters except tabs and newlines with `?` in error messages. */
function shownByGit(path: string): string {
  return path.replace(/\p{Cc}/gu, (character) =>
    character === "\t" || character === "\n" || character > "\x7f" ? character : "?",
  );
}

const STORAGE_FULL = /No space left on device|Disk quota exceeded/;

/**
 * Returns the source path as Git printed it, or null if Git reports a write failure
 * or doesn't identify the unreadable file.
 */
function unreadablePath(stderr: string): string | null {
  // Git reports read errors differently above its large file threshold (512 MB by default).
  const big = /^fatal: failed to read (?:\d+ bytes )?from '([\s\S]+)'(?:: [^']*)?\n$/m.exec(stderr);
  if (big) return big[1] ?? null;
  // A failed insert can mean a write failure. Only skip the file if Git also reports a read error.
  const unwritten = /failed to insert into database/.test(stderr);
  if (unwritten && !/^error: (?:read error|short read) while indexing /m.test(stderr)) return null;
  const marker = "fatal: Unable to process path ";
  const start = stderr.lastIndexOf(marker);
  return start < 0 ? null : stderr.slice(start + marker.length).replace(/\n$/, "");
}

/** Checks for read errors and short reads. A file can shrink before or during the read. */
async function stopsPartway(path: string, listedSize: number): Promise<boolean> {
  try {
    const { size, read } = await measureRegularFile(path);
    return read < Math.max(size, listedSize);
  } catch (error) {
    return !(error instanceof NotRegularFileError);
  }
}

/**
 * Each failed read of a large file can leave another temporary pack. The history lock
 * keeps other writers out, so it's safe to remove these packs.
 */
async function removeUnfinishedPacks(gitDir: string): Promise<void> {
  const folder = join(gitDir, "objects", "pack");
  for (const name of await readdir(folder).catch(() => [])) {
    if (name.startsWith("tmp_pack_")) await rm(join(folder, name), { force: true });
  }
}

type GitTarget = { gitDir: string; workTree: string; indexFile: string };

const batchSize = ({ min, max }: typeof BATCH_FILES, total: number) =>
  Math.min(max, Math.max(min, Math.ceil(total / PROGRESS_STEPS)));

function totalBytes(files: Iterable<[string, FileFacts | null]>): number {
  let bytes = 0;
  for (const [, facts] of files) bytes += facts?.size ?? 0;
  return bytes;
}

/**
 * Hash paths into the index in batches and return the paths Git couldn't read.
 * Git discards the whole batch on failure. Retry the paths before the unreadable one
 * separately so later failures won't make Git hash them again. Resume after the bad path.
 */
async function hashPaths(
  git: GitRunner,
  at: GitTarget,
  entries: [string, FileFacts | null][],
  onProgress: SnapshotInput["onProgress"],
): Promise<string[]> {
  const failed: string[] = [];
  // Runs of paths, each batched on its own.
  const runs = [entries.map(([path, facts]) => ({ path, size: facts?.size ?? 0 }))];
  let done = 0;
  let doneBytes = 0;
  const maxFiles = onProgress ? batchSize(BATCH_FILES, entries.length) : BATCH_FILES.max;
  const maxBytes = onProgress ? batchSize(BATCH_BYTES, totalBytes(entries)) : BATCH_BYTES.max;
  for (let run = runs.shift(); run !== undefined; run = runs.shift()) {
    if (run.length === 0) continue;
    let count = 0;
    let bytes = 0;
    for (const entry of run) {
      if (count === maxFiles || (count > 0 && bytes + entry.size > maxBytes)) break;
      bytes += entry.size;
      count += 1;
    }
    const batch = run.slice(0, count);
    const rest = run.slice(count);
    const result = await git.run(
      ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"],
      {
        ...at,
        input: nulList(batch.map((entry) => entry.path)),
        timeoutMs: WRITE_TIMEOUT_MS,
        okExitCodes: [0, 128],
        syncWrites: true,
      },
    );
    if (result.exitCode === 0) {
      done += batch.length;
      doneBytes += bytes;
      onProgress?.(done, doneBytes);
      runs.unshift(rest);
      continue;
    }
    const failure = new GitCommandError(
      "update-index",
      result.exitCode,
      result.stderr,
      WRITE_TIMEOUT_MS,
    );
    if (STORAGE_FULL.test(result.stderr)) throw failure;
    const shown = unreadablePath(result.stderr);
    const isShown = (entry: { path: string }) => shownByGit(entry.path) === shown;
    const index = batch.findIndex(isShown);
    if (index < 0) {
      // Git 2.56 can omit the path when it can't read a large file. Check the whole batch.
      const unreadable = new Set<string>();
      for (const { path, size } of batch) {
        if (await stopsPartway(join(at.workTree, path), size)) unreadable.add(path);
      }
      // If all files read successfully now, we can't tell which file to skip.
      if (unreadable.size === 0) throw failure;
      await removeUnfinishedPacks(at.gitDir);
      failed.push(...unreadable);
      runs.unshift([...batch.filter((entry) => !unreadable.has(entry.path)), ...rest]);
      continue;
    }
    await removeUnfinishedPacks(at.gitDir);
    // Retry paths that Git prints identically in separate batches to isolate the unreadable file.
    const second = batch.findIndex((entry, place) => place > index && isShown(entry));
    if (second > 0) {
      runs.unshift(batch.slice(0, second), [...batch.slice(second), ...rest]);
      continue;
    }
    failed.push(batch[index]?.path ?? "");
    runs.unshift(batch.slice(0, index), [...batch.slice(index + 1), ...rest]);
  }
  return failed;
}

function isQuickToRead(files: ReadonlyMap<string, FileFacts>): boolean {
  if (files.size > ALWAYS_READ_MAX_FILES) return false;
  return totalBytes(files) <= ALWAYS_READ_MAX_BYTES;
}

/**
 * The size of the wanted files that differ from the index. Git first compares the content of files
 * that only look changed, such as after the index was built again. It writes no objects.
 */
async function changedBytes(
  git: GitRunner,
  at: GitTarget,
  wanted: ReadonlyMap<string, FileFacts>,
): Promise<number> {
  const run = { ...at, timeoutMs: WRITE_TIMEOUT_MS };
  await git.run(["update-index", "-q", "--refresh"], { ...run, okExitCodes: [0, 1] });
  const inIndex = new Set(splitNul((await git.run(["ls-files", "-z"], run)).stdout));
  const args = ["diff-files", "--name-only", "-z"];
  const changed = new Set(splitNul((await git.run(args, run)).stdout));
  let bytes = 0;
  for (const [path, { size }] of wanted) {
    if (!inIndex.has(path) || changed.has(path)) bytes += size;
  }
  return bytes;
}

/** Call it before anything is written. When the free space isn't known, there's room. */
async function assertRoom(
  git: GitRunner,
  at: GitTarget,
  wanted: ReadonlyMap<string, FileFacts>,
  freeBytes: FreeBytes,
): Promise<void> {
  const path = dirname(at.gitDir);
  const free = await freeBytes(path);
  if (free === null) return;
  const fits = (bytes: number) => free - bytes >= SPACE_TO_KEEP_BYTES;
  let all = 0;
  for (const { size } of wanted.values()) all += size;
  // Usually there's room for every file, and Git doesn't have to look which ones changed.
  if (fits(all)) return;
  const needed = await changedBytes(git, at, wanted);
  if (fits(needed)) return;
  throw new VersioningError("storage-full", { path, detail: `${needed} to save, ${free} free` });
}

/**
 * Makes Git read these files even if they look the same as in the last version. Git compares sizes
 * and whole seconds, and on Windows nothing else, so it can miss a file that replaced another.
 *
 * Git also needs the work tree here. When it writes the index, it marks other files that changed
 * right after a save, so it reads those again too.
 */
async function forgetFileTimes(
  git: GitRunner,
  at: GitTarget,
  paths: ReadonlyMap<string, unknown>,
): Promise<void> {
  // `<mode> <object> <stage>\t<path>`, which `--index-info` takes back without the file's times.
  const entries = splitNul((await git.run(["ls-files", "-s", "-z"], at)).stdout).filter((entry) =>
    paths.has(entry.slice(entry.indexOf("\t") + 1)),
  );
  if (entries.length === 0) return;
  await git.run(["update-index", "-z", "--index-info"], { ...at, input: nulList(entries) });
}

/**
 * Return false if the index is missing. Preserve its modification time when copying it.
 * Git rechecks files as new as the index. A newer timestamp on the copy could hide a
 * same-size edit made just after the last save.
 */
async function copyIndex(from: string, to: string): Promise<boolean> {
  try {
    const { atimeMs, mtimeMs } = await stat(from);
    await copyFile(from, to);
    // Whole seconds: rounding down only makes Git read more files again.
    await utimes(to, Math.floor(atimeMs / 1000), Math.floor(mtimeMs / 1000));
    return true;
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

/**
 * Check the trailing checksum ourselves because Git can read an index without verifying it.
 * Then ask Git to read the index without writing, so a full disk can't look like corruption.
 */
async function indexIsSound(git: GitRunner, gitDir: string, indexFile: string): Promise<boolean> {
  const index = await readFile(indexFile);
  const checksum = createHash("sha1").update(index.subarray(0, -20)).digest();
  if (!checksum.equals(index.subarray(-20))) return false;
  try {
    await git.run(["ls-files", "-z"], { gitDir, indexFile });
    return true;
  } catch (error) {
    if (error instanceof GitCommandError && typeof error.exitCode === "number") return false;
    throw error;
  }
}

/** Removes every index file but `keep`. They can all be rebuilt, so a failure doesn't matter. */
async function removeOtherIndexes(indexBase: string, keep: string): Promise<void> {
  const folder = dirname(indexBase);
  const names = await readdir(folder).catch(() => []);
  for (const name of names) {
    if (!name.startsWith(`${basename(indexBase)}.`) || name === basename(keep)) continue;
    await rm(join(folder, name), { force: true }).catch(() => undefined);
  }
}

/**
 * Hold the history lock while saving `wanted`. Skip unchanged versions unless
 * `evenIfUnchanged` is set.
 */
export async function saveSnapshot(input: SnapshotInput & WriteOptions): Promise<SnapshotResult> {
  const prepared = await prepareSnapshot(input);
  try {
    return await prepared.write(input);
  } finally {
    await prepared.discard();
  }
}

/**
 * Reads the files for a version without writing it, so the caller can check first that nothing
 * moved meanwhile. Hold the history lock from here until `discard`.
 */
export async function prepareSnapshot(input: SnapshotInput): Promise<PreparedSnapshot> {
  const { history, signal } = input;
  const git = withSignal(input.git, signal);
  // Work on a separate index so an interrupted save can leave only its own copy behind.
  // The next save starts from the last saved version and ignores those unfinished changes.
  const indexFile = `${history.indexBase}.save-${createId()}`;
  const indexOf = (version: string) => `${history.indexBase}.${version}`;
  const bare = { gitDir: history.gitDir, indexFile };
  const at = { ...bare, workTree: input.workTree };
  const warnings: SaveWarning[] = [];
  const storagePath = dirname(history.gitDir);
  let last = "";
  const discard = () => rm(indexFile, { force: true }).catch(() => undefined);
  const keepIndexFor = async (version: string) => {
    await renameReplacing(nodeFileSystem, indexFile, indexOf(version)).catch(() => undefined);
    await removeOtherIndexes(history.indexBase, indexOf(version));
  };

  try {
    last = text(
      (await git.run(["for-each-ref", "--format=%(objectname)", HISTORY_BRANCH], bare)).stdout,
    );
    await removeOtherIndexes(history.indexBase, indexOf(last));
    if (last !== "") {
      let ready = await copyIndex(indexOf(last), indexFile);
      if (ready && !(await indexIsSound(git, history.gitDir, indexFile))) {
        await rm(indexFile, { force: true });
        await rm(indexOf(last), { force: true });
        ready = false;
      }
      if (!ready) await git.run(["read-tree", last], bare);
      else if (isQuickToRead(input.wanted)) {
        await forgetFileTimes(git, at, input.wanted);
      }
    }

    await assertRoom(git, at, input.wanted, input.freeBytes ?? freeBytesAt);

    // Hash, then look at every file again. One that changed meanwhile is hashed again.
    const kept = new Set<string>();
    const gone = new Set<string>();
    let pending: [string, FileFacts | null][] = [...input.wanted];
    for (let round = 0; round < SETTLE_ROUNDS && pending.length > 0; round += 1) {
      if (round > 0) await forgetFileTimes(git, at, new Map(pending));
      const failed = new Set(
        await hashPaths(git, at, pending, round === 0 ? input.onProgress : undefined),
      );
      const next: [string, FileFacts | null][] = [];
      for (const [path, facts] of pending) {
        const current = await input.describe(path);
        if (failed.has(path)) {
          if (current === null) {
            gone.add(path);
          } else {
            kept.add(path);
            warnings.push({ path, reason: "unreadable" });
          }
        } else if (!sameFileFacts(current, facts)) {
          next.push([path, current]);
        }
      }
      pending = next;
    }
    for (const [path] of pending) warnings.push({ path, reason: "changing" });

    // Make the index match the list: drop what's no longer wanted, unless it's kept.
    const inIndex = new Set(splitNul((await git.run(["ls-files", "-z"], bare)).stdout));
    const stale = [...inIndex].filter(
      (path) => (!input.wanted.has(path) || gone.has(path)) && !kept.has(path) && !input.keep(path),
    );
    if (stale.length > 0) {
      await git.run(["update-index", "--force-remove", "-z", "--stdin"], {
        ...at,
        input: nulList(stale),
      });
    }
    // A file that's there but didn't reach the index has a name Git refuses to store.
    for (const path of input.wanted.keys()) {
      if (inIndex.has(path) || kept.has(path) || gone.has(path)) continue;
      if ((await input.describe(path)) !== null) warnings.push({ path, reason: "unstorable-name" });
    }
  } catch (error) {
    await discard();
    throw versioningFailure(error, storagePath);
  }

  async function putBack(isPutBack: (path: string) => boolean): Promise<void> {
    try {
      const now = splitNul((await git.run(["ls-files", "-z"], bare)).stdout).filter(isPutBack);
      const listed =
        last === "" ? [] : splitNul((await git.run(["ls-tree", "-r", "-z", last], bare)).stdout);
      const saved = listed.filter((entry) => isPutBack(entry.slice(entry.indexOf("\t") + 1)));
      // All removals first, because a file can now be where the last version has a folder.
      const removals = now.map((path) => `0 ${ZERO_ID}\t${path}`);
      await git.run(["update-index", "-z", "--index-info"], {
        ...at,
        input: nulList([...removals, ...saved]),
      });
    } catch (error) {
      throw versioningFailure(error, storagePath);
    }
  }

  async function copyFrom(other: HistoryPaths, paths: ReadonlySet<string>): Promise<void> {
    if (paths.size === 0) return;
    try {
      const { gitDir } = other;
      const listed = splitNul(
        (await git.run(["ls-tree", "-r", "-z", HISTORY_BRANCH], { gitDir })).stdout,
      );
      // `<mode> blob <object>\t<path>`
      const entries = listed.filter((entry) => paths.has(entry.slice(entry.indexOf("\t") + 1)));
      const objects = entries.map((entry) => entry.split(/[ \t]/, 3)[2] ?? "");
      // Git writes the pack straight into this history, so large files don't pass through memory.
      // It holds only these files, and nothing else of the other history.
      const pack = join(history.gitDir, "objects", "pack");
      await mkdir(pack, { recursive: true });
      await git.run(["pack-objects", "-q", join(pack, "pack")], {
        gitDir,
        input: `${objects.join("\n")}\n`,
        timeoutMs: WRITE_TIMEOUT_MS,
        syncWrites: true,
      });
      await git.run(["update-index", "-z", "--index-info"], { ...at, input: nulList(entries) });
    } catch (error) {
      throw versioningFailure(error, storagePath);
    }
  }

  async function removedPaths(): Promise<string[]> {
    if (last === "") return [];
    try {
      const args = ["diff-index", "--cached", "--no-renames", "--diff-filter=D", "--name-only"];
      return splitNul((await git.run([...args, "-z", last], bare)).stdout);
    } catch (error) {
      throw versioningFailure(error, storagePath);
    }
  }

  async function write({ message, evenIfUnchanged }: WriteOptions): Promise<SnapshotResult> {
    try {
      return await writeVersion(message, evenIfUnchanged ?? false);
    } catch (error) {
      throw versioningFailure(error, storagePath);
    }
  }

  async function writeVersion(message: string, evenIfUnchanged: boolean): Promise<SnapshotResult> {
    const { git } = input;
    const synced = { ...bare, syncWrites: true, timeoutMs: WRITE_TIMEOUT_MS };
    const tree = text((await git.run(["write-tree"], synced)).stdout);
    const seconds = Math.floor(input.now.getTime() / 1000);
    const identity = {
      GIT_AUTHOR_NAME: IDENTITY.name,
      GIT_AUTHOR_EMAIL: IDENTITY.email,
      GIT_AUTHOR_DATE: `${seconds} +0000`,
      GIT_COMMITTER_NAME: IDENTITY.name,
      GIT_COMMITTER_EMAIL: IDENTITY.email,
      GIT_COMMITTER_DATE: `${seconds} +0000`,
    };
    const readTip = async () =>
      text(
        (await git.run(["for-each-ref", "--format=%(objectname) %(tree)", HISTORY_BRANCH], bare))
          .stdout,
      );
    // Compare-and-swap. If the branch moved since it was read, read it again and try once more.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const tip = await readTip();
      const [parent, parentTree = EMPTY_TREE] = tip === "" ? [] : tip.split(" ");
      // By default, skip the first version too if there are no files.
      if (tree === parentTree && !evenIfUnchanged) {
        if (parent) await keepIndexFor(parent);
        return { status: "unchanged", warnings };
      }
      const version = text(
        (
          await git.run(["commit-tree", tree, ...(parent ? ["-p", parent] : [])], {
            gitDir: history.gitDir,
            input: message,
            env: identity,
            syncWrites: true,
          })
        ).stdout,
      );
      await syncObjectFolders(history.gitDir);
      const moved = await git.run(["update-ref", HISTORY_BRANCH, version, parent ?? ZERO_ID], {
        gitDir: history.gitDir,
        okExitCodes: [0, 128],
        syncWrites: true,
      });
      if (moved.exitCode === 0) {
        await syncBranch(history.gitDir);
        await keepIndexFor(version);
        return { status: "saved", version, warnings };
      }
      // Check the branch itself. Git reports the same error when another writer moves the
      // branch and when a killed Git process leaves a lock behind without moving it.
      if ((await readTip()) === tip) {
        throw new GitCommandError(
          "update-ref",
          moved.exitCode,
          moved.stderr,
          DEFAULT_GIT_TIMEOUT_MS,
        );
      }
    }
    throw new VersioningError("history-moved", { path: history.gitDir });
  }

  return { warnings, putBack, copyFrom, removedPaths, write, discard };
}
