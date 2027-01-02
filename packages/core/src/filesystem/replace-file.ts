import { createHash } from "node:crypto";
import {
  writeTextAtomic,
  type AtomicWriteFileSystem,
  type AtomicWriteOptions,
} from "./atomic-write.js";
import { takeFileLock } from "./file-lock.js";
import type { FileSystem } from "./filesystem.js";

export type ReplaceFileSystem = AtomicWriteFileSystem &
  Required<Pick<FileSystem, "describe" | "chmod" | "chown" | "syncFile" | "writeTextExclusive">> &
  Pick<FileSystem, "readBytes" | "readByteChunks" | "linkExclusive">;

export type ReplaceFileErrorCode =
  /** Something other than a regular file is at the path: a folder, a symlink or a device. */
  | "not-a-file"
  /** The file is gone, or no longer holds the bytes the caller read. */
  | "changed"
  /** The file is marked read-only, and the caller didn't say to write anyway. */
  | "read-only";

export class ReplaceFileError extends Error {
  constructor(
    readonly code: ReplaceFileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ReplaceFileError";
  }
}

export type ReplaceFileOptions = Pick<AtomicWriteOptions, "platform" | "wait"> & {
  /** Replace a read-only file too. It stays read-only. */
  writeAnyway?: boolean;
};

/**
 * Check mode bits because root can bypass permission checks. Windows exposes its read-only mark
 * here too.
 */
export function isReadOnlyMode(mode: number | undefined): boolean {
  return mode !== undefined && (mode & 0o222) === 0;
}

const BOM = [0xef, 0xbb, 0xbf];

/** The BOM `replaceFileText` writes back for a file read as `read`: "\uFEFF" or "". */
export function leadingBom(read: Uint8Array): string {
  return BOM.every((byte, index) => read[index] === byte) ? "\uFEFF" : "";
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fileSha256(fs: ReplaceFileSystem, path: string): Promise<string> {
  if (!fs.readByteChunks) {
    if (!fs.readBytes) throw new Error("The file system can't read file bytes");
    return sha256(await fs.readBytes(path));
  }
  const hash = createHash("sha256");
  for await (const chunk of fs.readByteChunks(path)) hash.update(chunk);
  return hash.digest("hex");
}

type Kept = "both" | "group" | "neither";

/** If ownership transfer fails, try preserving just the group. The writer may belong to it. */
async function keepOwnerAndGroup(
  fs: ReplaceFileSystem,
  tempPath: string,
  owner: number | undefined,
  group: number | undefined,
): Promise<Kept> {
  if (owner === undefined || group === undefined) return "both";
  const tried = (to: number) =>
    fs.chown(tempPath, to, group).then(
      () => true,
      () => false,
    );
  if (await tried(owner)) return "both";
  // -1 leaves the temp file this account's own.
  return (await tried(-1)) ? "group" : "neither";
}

/**
 * Clear set-ID bits when ownership changes. If the group changes too, cap its permissions at those
 * available to others.
 */
function keptMode(mode: number, kept: Kept): number {
  let next = mode & 0o7777;
  if (kept !== "both") next &= ~0o6000;
  if (kept === "neither") next = (next & ~0o070) | (next & 0o070 & ((next & 0o007) << 3));
  return next;
}

/**
 * Pass the bytes the caller read and the edited text without a BOM. The file keeps its BOM and
 * mode, and its owner and group where the system allows; where it doesn't, the save still goes
 * through and the mode gives no account more than it had. Line endings are the caller's to keep:
 * `text` is written as given, so they stay only when it's an edit of the text read. The temp file
 * is private and flushed before the swap. Throws `not-a-file` for anything but a regular file,
 * `read-only` unless `writeAnyway`, and `changed` when the file is gone or no longer holds those
 * bytes at a swap. A short lock beside the file covers the check and the swap, so another
 * process's swap can't fall in between; one that still holds it after a few seconds is `changed`.
 */
export async function replaceFileText(
  fs: ReplaceFileSystem,
  path: string,
  text: string,
  read: Uint8Array,
  options: ReplaceFileOptions = {},
): Promise<void> {
  const before = await fs.describe(path);
  if (!before) throw new ReplaceFileError("changed", "The file is gone");
  if (before.kind !== "file") throw new ReplaceFileError("not-a-file", "Not a regular file");
  const { writeAnyway = false, ...atomic } = options;
  const refuseReadOnly = (mode: number | undefined) => {
    if (!writeAnyway && isReadOnlyMode(mode)) {
      throw new ReplaceFileError("read-only", "The file is read-only");
    }
  };
  refuseReadOnly(before.mode);
  const expected = sha256(read);
  // Windows refuses to rename over a read-only file, so writing anyway lifts the mark first.
  const lift = writeAnyway && (options.platform ?? process.platform) === "win32";
  let lifted: number | undefined;
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Held from the check to the rename, so another process's swap can't fall in between.
  let letGo: (() => Promise<void>) | undefined;

  try {
    await writeTextAtomic(fs, path, leadingBom(read) + text, {
      ...atomic,
      // Private until it gets the file's own mode: no other account reads the new text early.
      tempMode: 0o600,
      prepareTemp: async (tempPath) => {
        // Before the mode: giving a file away can clear its set-user and set-group bits.
        const kept = await keepOwnerAndGroup(fs, tempPath, before.owner, before.group);
        // Flushed before the mode, which may stop this account opening it.
        await fs.syncFile(tempPath);
        if (before.mode !== undefined) await fs.chmod(tempPath, keptMode(before.mode, kept));
      },
      beforeRename: async () => {
        if (!letGo) {
          const taken = await takeFileLock(fs, path, wait, options.platform);
          if (!taken) throw new ReplaceFileError("changed", "Another write to the file is running");
          letGo = taken;
        }
        const now = await fs.describe(path);
        if (now?.kind !== "file" || (await fileSha256(fs, path)) !== expected) {
          throw new ReplaceFileError("changed", "The file changed while it was written");
        }
        refuseReadOnly(now.mode);
        if (lift && now.mode !== undefined && isReadOnlyMode(now.mode)) {
          lifted = now.mode & 0o7777;
          await fs.chmod(path, lifted | 0o200);
        }
      },
    });
  } catch (error) {
    // The file wasn't replaced: put its read-only mark back.
    if (lifted !== undefined) await fs.chmod(path, lifted).catch(() => undefined);
    throw error;
  } finally {
    await letGo?.();
  }
}
