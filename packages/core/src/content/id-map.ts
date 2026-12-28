import { resolve } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readNestCatalog, type CatalogItemsFileSystem, type NestCatalog } from "./catalog-items.js";
import { loadIdentityRecords, recordEntryKind } from "./item-identity-records.js";
import { addTo } from "./pages.js";

/**
 * Each ID's owner, as a Nest-relative path. A copied item carries its original's ID, so every copy
 * but the owner is listed without one.
 */
export type IdMap = ReadonlyMap<string, string>;

export type BuildIdMapOptions = {
  /** Walk the Nest instead of trusting the catalog, for Markdown it hasn't caught up with. */
  fresh?: boolean;
  /** The Nest's items from a walk the caller already did, used in place of a fresh one. */
  catalog?: NestCatalog;
  fs?: CatalogItemsFileSystem;
};

/**
 * A missing item returns `null`. Permission denial returns `undefined` so the ID keeps its path
 * in case the item is still there.
 */
async function describeIfAllowed(fs: CatalogItemsFileSystem, path: string) {
  try {
    return await fs.describe(path);
  } catch (error) {
    if (isPermissionError(error)) return undefined;
    throw error;
  }
}

/** The copy with the earliest birthtime, else the lexically first path. */
async function earliestCopy(
  nestRoot: string,
  paths: string[],
  fs: CatalogItemsFileSystem,
): Promise<string> {
  const born = new Map<string, number>();
  for (const path of paths) {
    const details = await describeIfAllowed(fs, resolve(nestRoot, path));
    // 0 when the file system doesn't record it.
    born.set(path, (details && details.birthtimeMs) || Number.POSITIVE_INFINITY);
  }
  // Two unknown birthtimes give NaN, which falls through to the path.
  return [...paths].sort((a, b) => born.get(a)! - born.get(b)! || a.localeCompare(b))[0]!;
}

/**
 * Uses the catalog's items that are still there, then the active records, which win for their
 * paths. An ID at several paths belongs to the one path the catalog has for it, else to the
 * earliest copy. Never writes.
 */
export async function buildIdMap(
  nestRoot: string,
  options: BuildIdMapOptions = {},
): Promise<IdMap> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  // The catalog index can be stale, so an ID's path counts only while it is there.
  const indexed = (await readNestCatalog(root, fs)).entries;
  const there = await Promise.all(
    indexed.map((entry) => !entry.id || describeIfAllowed(fs, resolve(root, entry.path))),
  );
  const catalogEntries = indexed.filter((_, index) => there[index] !== null);
  const entries =
    options.catalog?.entries ??
    (options.fresh ? (await readNestCatalog(root, fs, { fresh: true })).entries : catalogEntries);

  const idAt = new Map<string, string>();
  const kindAt = new Map<string, string>();
  for (const entry of entries) {
    kindAt.set(entry.path, entry.kind);
    if (entry.id) idAt.set(entry.path, entry.id);
  }
  // As in the scan, a record counts only for the kind of entry it was made for.
  for (const record of await loadIdentityRecords(root, fs)) {
    const kind = kindAt.get(record.path);
    if (record.status !== "active") continue;
    if (kind === undefined || kind === recordEntryKind(record.kind))
      idAt.set(record.path, record.id);
  }

  const pathsOf = new Map<string, string[]>();
  for (const [path, id] of idAt) addTo(pathsOf, id, path);
  const catalogPathsOf = new Map<string, string[]>();
  for (const entry of catalogEntries) if (entry.id) addTo(catalogPathsOf, entry.id, entry.path);

  const owners = new Map<string, string>();
  for (const [id, paths] of pathsOf) {
    const catalogPaths = catalogPathsOf.get(id) ?? [];
    const owner =
      paths.length === 1
        ? paths[0]!
        : catalogPaths.length === 1 && paths.includes(catalogPaths[0]!)
          ? catalogPaths[0]!
          : await earliestCopy(root, paths, fs);
    owners.set(id, owner);
  }
  return owners;
}
