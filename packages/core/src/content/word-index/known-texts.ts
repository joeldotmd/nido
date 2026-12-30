import { join } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readInOrder } from "../entry-reads.js";
import { detailsRevision } from "../page-head-cache.js";
import { lookUpWords, type IndexedFile } from "./lookup.js";
import { openWordIndexForSearch } from "./open.js";

export type KnownText = Pick<IndexedFile, "title" | "length" | "counts">;

/**
 * The caller reads any file missing from this map. A changed stamp or an uncertain match
 * means we need the file itself.
 */
export async function knownTexts(
  indexPath: string,
  rootPath: string,
  query: { words: readonly string[]; phrase: readonly string[] },
  { paths, signal }: { paths: readonly string[]; signal: AbortSignal },
): Promise<Map<string, KnownText>> {
  const known = new Map<string, KnownText>();
  const db = await openWordIndexForSearch(indexPath);
  if (!db) return known;
  try {
    const found = await lookUpWords(db, query, signal);
    if (!found) return known;
    // Use paths from the Nest listing so a forged row can't direct reads outside the Nest.
    const listed = paths.filter((path) => found.files.has(path) && !found.unsure.has(path));
    const stamps = await readInOrder(rootPath, listed, async (path) => {
      if (signal.aborted) return null;
      const details = await nodeFileSystem.describe(join(rootPath, path)).catch(() => null);
      return details && detailsRevision(details);
    });
    for (const [index, path] of listed.entries()) {
      const file = found.files.get(path);
      if (file && file.stamp === stamps[index]) known.set(path, file);
    }
    return known;
  } catch (error) {
    if (!/^SQLITE_/u.test(fileErrorCode(error) ?? "")) throw error;
    return new Map();
  } finally {
    db.close();
  }
}
