import type { Database } from "bun:sqlite";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readInOrder } from "../entry-reads.js";
import { isPathInside } from "../transfer-path.js";
import { detailsRevision } from "../page-head-cache.js";
import { lookUpText, lookUpWords, type IndexedFile, type WordLookup } from "./lookup.js";
import { openWordIndexForSearch } from "./open.js";

/**
 * Returns null to fall back to direct search. On macOS, deleting an open index
 * can cause a SQLite error.
 */
async function inIndex<Found>(
  indexPath: string,
  lookUp: (db: Database) => Promise<Found | null>,
): Promise<Found | null> {
  const db = await openWordIndexForSearch(indexPath);
  if (!db) return null;
  try {
    return await lookUp(db);
  } catch (error) {
    if (!/^SQLITE_/u.test(fileErrorCode(error) ?? "")) throw error;
    return null;
  } finally {
    db.close();
  }
}

export const lookUpInIndex = (
  indexPath: string,
  query: { words: readonly string[]; phrase: readonly string[] },
  signal: AbortSignal,
): Promise<WordLookup | null> => inIndex(indexPath, (db) => lookUpWords(db, query, signal));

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

/** The indexed folder can contain the folder being searched. */
export type WordIndexPlace = { path: string; rootPath: string };

export type FileWithoutText = { kind: "no-match"; path: string } | { kind: "not-text" };

/**
 * Returns null if the index can't help with this query. Otherwise, the returned function
 * identifies files under `rootPath` that can't match. If it returns null, read the file.
 * For a Page folder, it checks `page.md`.
 */
export async function filesWithoutText(
  index: WordIndexPlace,
  rootPath: string,
  text: string,
  signal: AbortSignal,
): Promise<((path: string) => Promise<FileWithoutText | null>) | null> {
  if (!isPathInside(index.rootPath, rootPath)) return null;
  const lookup = await inIndex(index.path, (db) => lookUpText(db, text, signal));
  if (!lookup) return null;
  const { files, mayMatch } = lookup;
  const folder = relative(index.rootPath, rootPath).split(sep).join("/");
  return async (listed) => {
    const path = [listed, posix.join(listed, "page.md")].find((file) =>
      files.has(posix.join(folder, file)),
    );
    if (path === undefined) return null;
    const indexed = posix.join(folder, path);
    const file = files.get(indexed);
    if (!file || mayMatch.has(indexed)) return null;
    const absolutePath = join(rootPath, path);
    const details = await nodeFileSystem.describe(absolutePath).catch(() => null);
    if (!details || detailsRevision(details) !== file.stamp) return null;
    // Losing read access doesn't change the stamp. Let the caller report the file as unreadable.
    const isReadable = await access(absolutePath, constants.R_OK).then(
      () => true,
      () => false,
    );
    if (!isReadable) return null;
    return file.length === null ? { kind: "not-text" } : { kind: "no-match", path };
  };
}
