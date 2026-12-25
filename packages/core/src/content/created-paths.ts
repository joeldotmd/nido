import type { FileSystem } from "../filesystem/filesystem.js";
import { fileErrorCode } from "../filesystem/file-errors.js";

type RecordedFileSystem = Pick<FileSystem, "stat" | "writeText" | "mkdir" | "readdir" | "remove"> &
  Pick<
    Partial<FileSystem>,
    "writeTextExclusive" | "mkdirExclusive" | "removeFile" | "removeDirectory"
  >;

/**
 * Record what gets made, in order. Include a failed write to a free path, since it may leave part
 * of a file, but not one refused with `EEXIST`: that file is someone else's.
 */
export function recordCreatedPaths<T extends RecordedFileSystem>(
  fs: T,
): { fs: T; created: string[] } {
  const created: string[] = [];
  const write =
    <A extends unknown[]>(run: (path: string, ...rest: A) => Promise<void>) =>
    async (path: string, ...rest: A) => {
      const isNew = (await fs.stat(path)) === null;
      try {
        await run(path, ...rest);
      } catch (error) {
        if (isNew && fileErrorCode(error) !== "EEXIST") created.push(path);
        throw error;
      }
      if (isNew) created.push(path);
    };
  const makeDirectory = (run: (path: string) => Promise<void>) => async (path: string) => {
    await run(path);
    created.push(path);
  };
  const recorded: T = {
    ...fs,
    mkdir: makeDirectory((path) => fs.mkdir(path)),
    writeText: write((path, text: string) => fs.writeText(path, text)),
    ...(fs.mkdirExclusive && {
      mkdirExclusive: makeDirectory((path) => fs.mkdirExclusive!(path)),
    }),
    ...(fs.writeTextExclusive && {
      writeTextExclusive: write((path, text: string, mode?: number) =>
        fs.writeTextExclusive!(path, text, mode),
      ),
    }),
  };
  return { fs: recorded, created };
}

/**
 * Remove the newest first, and a folder only once it's empty, so nothing another writer put in it
 * is lost. Returns the error codes of what couldn't be removed. A path already gone isn't one.
 */
export async function removeCreatedPaths(
  fs: RecordedFileSystem,
  created: readonly string[],
): Promise<string[]> {
  const failed: string[] = [];
  for (const path of [...created].reverse()) {
    try {
      const found = await fs.stat(path);
      if (found === null) continue;
      if (found.kind === "directory") {
        if (fs.removeDirectory) await fs.removeDirectory(path);
        // `remove` takes everything inside too: only an empty folder goes this way.
        else if ((await fs.readdir(path)).length === 0) await fs.remove(path);
        else failed.push("ENOTEMPTY");
      } else {
        await (fs.removeFile ? fs.removeFile(path) : fs.remove(path));
      }
    } catch (error) {
      failed.push(fileErrorCode(error) ?? "unknown");
    }
  }
  return failed;
}
