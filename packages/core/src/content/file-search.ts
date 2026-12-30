import { join, posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readInOrder } from "./entry-reads.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import { namedDotfiles, pathFilter, type PatternProblem } from "./path-pattern.js";
import { stopAfter } from "./search-stop.js";

export type FindFilesQuery = {
  /** Match paths relative to `folder`. */
  pattern: string;
  /** Exclude matching paths and all descendants of matching folders. */
  exclude?: readonly string[];
  /** Apply case sensitivity to both `pattern` and `exclude`. */
  caseSensitive: boolean;
};

export type FindFilesOptions = Pick<
  WalkFilesOptions,
  "hidden" | "git" | "signal" | "maxEntries"
> & {
  maxResults: number;
  maxTimeMs?: number;
};

/** The `entries` limit counts files, folders, and symlinks. */
export type FileSearchCut = "signal" | "time" | "entries" | "results";

export type FileSearch =
  | {
      status: "found";
      /** Paths are relative to the root and include `page.md` for pages. */
      files: { path: string; size: number }[];
      unreadableFolders: number;
      cutBy: FileSearchCut | null;
    }
  | { status: "invalid-pattern"; pattern: string; problem: PatternProblem };

/** Skips symlinks and checks file sizes only after applying the result limit. */
export async function findFiles(
  rootPath: string,
  folder: string,
  { pattern, exclude, caseSensitive }: FindFilesQuery,
  { hidden, git, signal, maxEntries, maxResults, maxTimeMs }: FindFilesOptions,
): Promise<FileSearch> {
  const filter = pathFilter({ include: [pattern], exclude, caseSensitive });
  if (filter.status === "invalid") return { ...filter, status: "invalid-pattern" };
  const stop = stopAfter({ signal, maxTimeMs });
  try {
    const walk = await walkFiles(rootPath, folder, {
      hidden,
      git,
      maxEntries,
      signal: stop.signal,
      namedDotfiles: namedDotfiles([pattern], { caseSensitive }),
    });
    const found = walk.entries.filter(({ kind, path }) => kind === "file" && filter.matches(path));
    const paths = found.slice(0, maxResults).map(({ path }) => posix.join(folder, path));
    const files = await readInOrder(rootPath, paths, async (path) => {
      const details = await nodeFileSystem.describe(join(rootPath, path));
      return details ? [{ path, size: Number(details.size) }] : [];
    });
    const stopped = walk.stopped === "limit" ? "entries" : walk.stopped && stop.reason();
    return {
      status: "found",
      files: files.flat(),
      unreadableFolders: walk.unreadable,
      cutBy: found.length > maxResults ? "results" : stopped,
    };
  } finally {
    stop.clear();
  }
}
