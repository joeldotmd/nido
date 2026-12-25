import { fileErrorCode } from "./file-errors.js";
import { nodeFileSystem, type FileSystem } from "./filesystem.js";
import { nidoTempName } from "./nest-exclusions.js";
import { createId } from "../utils/id.js";

export type AtomicWriteFileSystem = Pick<FileSystem, "writeText" | "rename" | "remove"> &
  Pick<Partial<FileSystem>, "writeTextExclusive">;

export type AtomicWriteOptions = {
  /**
   * The permission bits the temp file is created with, so no other account can read it before
   * `prepareTemp` gives it its final mode. Needs `writeTextExclusive`.
   */
  tempMode?: number;
  /** Runs once the temp file is written, before any rename, with its path. Throwing cancels. */
  prepareTemp?: (tempPath: string) => Promise<void>;
  /**
   * Runs after the temp file is written, just before each rename attempt, with the temp file's
   * path. Throwing cancels the write.
   */
  beforeRename?: (tempPath: string) => Promise<void>;
  /** Only Windows retries a refused rename. Defaults to this system. */
  platform?: NodeJS.Platform;
  /** Waits before a rename retry. Tests pass their own so they don't sleep. */
  wait?: (ms: number) => Promise<void>;
};

// Windows refuses to replace a file while a virus scanner, indexer, sync client or editor has it
// open. They usually let go within milliseconds, so retry up to seven times over 1.27s.
const RENAME_RETRY_WAITS_MS = [10, 20, 40, 80, 160, 320, 640];
const FILE_IN_USE_CODES: ReadonlySet<string | undefined> = new Set(["EPERM", "EBUSY", "EACCES"]);

/**
 * Writes a temp file next to the target and renames it over the target, so readers see the old
 * file or the new one, never a partial write. On Windows, a rename refused because the target is in
 * use is retried for just over a second. The temp file is removed when any step fails.
 */
export async function writeTextAtomic(
  fs: AtomicWriteFileSystem,
  targetPath: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const tempPath = nidoTempName(targetPath, createId());
  try {
    if (fs.writeTextExclusive) {
      await fs.writeTextExclusive(tempPath, content, options.tempMode);
    } else if (options.tempMode !== undefined) {
      throw new Error("The file system can't create a file with a mode");
    } else {
      await fs.writeText(tempPath, content);
    }
    await options.prepareTemp?.(tempPath);
    await renameReplacing(fs, tempPath, targetPath, options);
  } catch (error) {
    await fs.remove(tempPath).catch(() => undefined);
    throw error;
  }
}

/**
 * On Windows, a rename refused because `to` is in use is retried for just over a second.
 * `beforeRename` runs again before each attempt.
 */
export async function renameReplacing(
  fs: Pick<FileSystem, "rename">,
  from: string,
  to: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const platform = options.platform ?? process.platform;
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; ; attempt += 1) {
    await options.beforeRename?.(from);
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const waitMs = RENAME_RETRY_WAITS_MS[attempt];
      const inUse = platform === "win32" && FILE_IN_USE_CODES.has(fileErrorCode(error));
      if (!inUse || waitMs === undefined) throw error;
      await wait(waitMs);
    }
  }
}

/** `writeTextAtomic` on the real file system, for apps that don't pass their own. */
export function writeTextFileAtomic(
  targetPath: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  return writeTextAtomic(nodeFileSystem, targetPath, content, options);
}
