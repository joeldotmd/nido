import { join } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readInOrder } from "../entry-reads.js";
import { detailsRevision } from "../page-head-cache.js";
import { lookUpWords, type IndexedFile, type WordLookup } from "./lookup.js";
import { openWordIndexForSearch } from "./open.js";

/**
 * Returns null to fall back to direct search. On macOS, deleting an open index
 * can cause a SQLite error.
 */
export async function lookUpInIndex(
  indexPath: string,
  query: { words: readonly string[]; phrase: readonly string[] },
  signal: AbortSignal,
): Promise<WordLookup | null> {
  const db = await openWordIndexForSearch(indexPath);
  if (!db) return null;
  try {
    return await lookUpWords(db, query, signal);
  } catch (error) {
    if (!/^SQLITE_/u.test(fileErrorCode(error) ?? "")) throw error;
    return null;
  } finally {
    db.close();
  }
}

/**
 * A null entry means the caller must read the file, for example if its stamp changed
 * or the match is uncertain. Use paths from the Nest listing so a forged index entry
 * can't point outside the Nest.
 */
export async function unchangedTexts(
  { files, unsure }: WordLookup,
  rootPath: string,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<(IndexedFile | null)[]> {
  return readInOrder(rootPath, paths, async (path) => {
    const file = files.get(path);
    if (!file || unsure.has(path) || signal.aborted) return null;
    const details = await nodeFileSystem.describe(join(rootPath, path)).catch(() => null);
    return details && detailsRevision(details) === file.stamp ? file : null;
  });
}
