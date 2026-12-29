import { createHash } from "node:crypto";
import { join, posix, sep } from "node:path";
import { fileLockPath, fileLockTakeoverPath } from "../filesystem/file-lock.js";
import { hashFile } from "./transfer-filesystem.js";
import type {
  ContentTransferSnapshot,
  TransferFileSystem,
  TransferSnapshotEntry,
} from "./transfer-types.js";

/** The most files a snapshot hashes at once. One at a time, a big folder's scan waited on each read. */
const HASH_CONCURRENCY = 16;

type FileEntry = Extract<TransferSnapshotEntry, { kind: "file" }>;

/** Fills in each entry's hash and size, at most `HASH_CONCURRENCY` files at a time. */
async function hashEntries(
  fs: TransferFileSystem,
  files: { entry: FileEntry; absolutePath: string }[],
): Promise<void> {
  let next = 0;
  let failed = false;
  const hashRest = async () => {
    for (let file = files[next++]; file && !failed; file = files[next++]) {
      try {
        const hashed = await hashFile(fs, file.absolutePath);
        file.entry.sha256 = hashed.sha256;
        file.entry.bytes = hashed.bytes;
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  // Every read finishes before an error is passed on, so no file is still open when the caller
  // goes on to change the tree.
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(HASH_CONCURRENCY, files.length) }, hashRest),
  );
  const rejected = results.find((result) => result.status === "rejected");
  if (rejected) throw rejected.reason;
}

function snapshotDigest(entries: TransferSnapshotEntry[]): string {
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

function domainPath(parent: string, name: string): string {
  return parent === "." ? name : posix.join(parent, name);
}

export function absoluteFromSnapshot(rootAbsolute: string, relativePath: string): string {
  return relativePath === "." ? rootAbsolute : join(rootAbsolute, ...relativePath.split("/"));
}

export function snapshotEntry(
  snapshot: ContentTransferSnapshot,
  path: string,
): TransferSnapshotEntry | undefined {
  return snapshot.entries.find((entry) => entry.path === path);
}

/** Distinguish a missing source from a child we couldn't read while scanning it. */
export class MissingTransferSource extends Error {}

export async function scanTransferSnapshot(
  fs: TransferFileSystem,
  absolutePath: string,
): Promise<ContentTransferSnapshot> {
  const root = await fs.stat(absolutePath);
  if (!root) throw new MissingTransferSource(`Transfer source does not exist: "${absolutePath}"`);
  if (root.kind === "symlink") throw new Error("Transfer source cannot be a filesystem symlink");
  if (root.kind !== "file" && root.kind !== "directory") {
    throw new Error("Transfer source contains an unsupported filesystem entry");
  }

  const entries: TransferSnapshotEntry[] = [];
  const files: { entry: FileEntry; absolutePath: string }[] = [];

  const visit = async (currentAbsolute: string, currentRelative: string): Promise<void> => {
    const stat = await fs.stat(currentAbsolute);
    if (!stat) throw new Error(`Transfer source changed during inspection: "${currentRelative}"`);
    if (stat.kind === "symlink") {
      throw new Error(`Transfer source tree contains a filesystem symlink: "${currentRelative}"`);
    }
    if (stat.kind === "file") {
      // Hashed once the whole tree is listed, many at a time.
      const entry: FileEntry = { path: currentRelative, kind: "file", sha256: "", bytes: 0 };
      entries.push(entry);
      files.push({ entry, absolutePath: currentAbsolute });
      return;
    }
    if (stat.kind !== "directory") {
      throw new Error(`Transfer source tree contains an unsupported entry: "${currentRelative}"`);
    }

    entries.push({ path: currentRelative, kind: "directory" });
    const names = (await fs.readdir(currentAbsolute)).slice().sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const childRelative = domainPath(currentRelative, name);
      if (name === ".nido") {
        throw new Error(
          `Protected .nido content cannot be transferred generically: "${childRelative}"`,
        );
      }
      await visit(join(currentAbsolute, name), childRelative);
    }
  };

  if (absolutePath.split(sep).includes(".nido")) {
    throw new Error("Protected .nido content cannot be transferred generically");
  }
  await visit(absolutePath, ".");
  await hashEntries(fs, files);
  const totalBytes = files.reduce((sum, file) => sum + file.entry.bytes, 0);
  return { kind: root.kind, entries, digest: snapshotDigest(entries), totalBytes };
}

/**
 * The snapshot digest of what's at `absolutePath` now, or null when it can't be scanned, such as
 * when it's gone or holds a symlink.
 */
export async function snapshotDigestAt(
  fs: TransferFileSystem,
  absolutePath: string,
): Promise<string | null> {
  return scanTransferSnapshot(fs, absolutePath).then(
    (snapshot) => snapshot.digest,
    () => null,
  );
}

export function snapshotsEqual(a: ContentTransferSnapshot, b: ContentTransferSnapshot): boolean {
  return a.digest === b.digest && JSON.stringify(a.entries) === JSON.stringify(b.entries);
}

/**
 * Whether what's at `absolutePath` is the snapshot. The files named in `edited`, by their snapshot
 * paths, may hold other bytes: a move's link step edits them.
 *
 * Ignore lock and takeover files for edited paths in both snapshots. Editing a file can remove a
 * stale lock that came with the folder.
 */
export async function verifySnapshotAt(
  fs: TransferFileSystem,
  absolutePath: string,
  expected: ContentTransferSnapshot,
  edited: ReadonlySet<string> = new Set(),
): Promise<boolean> {
  try {
    const found = await scanTransferSnapshot(fs, absolutePath);
    if (edited.size === 0) return snapshotsEqual(found, expected);
    const shape = (entry: TransferSnapshotEntry) =>
      entry.kind === "file" && edited.has(entry.path) ? { path: entry.path, kind: "file" } : entry;
    const locks = new Set(
      [...edited].flatMap((path) => [fileLockPath(path), fileLockTakeoverPath(path)]),
    );
    const comparable = (entries: TransferSnapshotEntry[]) =>
      JSON.stringify(entries.filter((entry) => !locks.has(entry.path)).map(shape));
    return comparable(found.entries) === comparable(expected.entries);
  } catch {
    return false;
  }
}

export async function scanExistingSourceRemainder(
  fs: TransferFileSystem,
  sourceRoot: string,
  original: ContentTransferSnapshot,
): Promise<ContentTransferSnapshot | null> {
  if (!(await fs.stat(sourceRoot))) return null;
  const current = await scanTransferSnapshot(fs, sourceRoot);
  const originalByPath = new Map(original.entries.map((entry) => [entry.path, entry]));
  for (const entry of current.entries) {
    const expected = originalByPath.get(entry.path);
    if (!expected || expected.kind !== entry.kind) {
      throw new Error(`Move recovery found unexpected source state: "${entry.path}"`);
    }
    if (entry.kind === "file" && (expected.kind !== "file" || entry.sha256 !== expected.sha256)) {
      throw new Error(`Move recovery found changed source content: "${entry.path}"`);
    }
  }
  return current;
}
