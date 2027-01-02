import { join, relative, resolve, sep } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { nestDisplayName } from "../nests/nest-details.js";
import { isInternal, type CatalogItemsFileSystem } from "./catalog-items.js";
import { loadRegisteredNests, type RegisteredNest } from "./catalog-home.js";
import { readContentHistory } from "./catalog-state.js";
import type { ItemDetails, ItemLastSeen, ItemSummary } from "./content-contract.js";
import { detailsOnce, readInOrder } from "./entry-reads.js";
import { hasGitMarker } from "./git-repository.js";
import { buildIdMap, type IdMap } from "./id-map.js";
import { inspectContent } from "./inspect.js";
import {
  isOldIdRecordsError,
  loadIdentityRecords,
  oldIdRecordsError,
} from "./item-identity-records.js";
import { listedItem, recordIds, type CollectionFolders, type RecordIds } from "./listing.js";
import { ancestorPaths } from "./pages.js";
import type { PageHeadCache } from "./page-head-cache.js";
import { stopAfter } from "./search-stop.js";
import { ContentInspectError } from "./types.js";
import { requireTransferFs, type ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import { isPathInside } from "./transfer-path.js";
import { listTransferTransactionIds, peekTransferTransaction } from "./transfer-state.js";

export type ItemLookupFileSystem = CatalogItemsFileSystem;

/** An item no Nest has: where it was last seen, or all null when no Nest knows the ID. */
export type MissingItem = { missing: true } & (
  ItemLastSeen | { nestId: null; lastKnownPath: null; nearestExistingParent: null }
);

export type FindItemByIdOptions = {
  /** ID maps by Nest ID, kept between calls. A missing or rebuilt map is stored here. */
  idMaps?: Map<string, IdMap>;
  /** A Nest's ID map built from its files, not the index. Defaults to a fresh walk. */
  freshIdMap?: (nest: RegisteredNest) => Promise<IdMap>;
  headCache?: PageHeadCache;
  fs?: ItemLookupFileSystem;
  /**
   * Refreshes a Nest's catalog. Called once, on a miss, for the Nest whose record says the item is
   * still there, as after a file in a Git repository is renamed on disk. A refresh that fails
   * changes nothing.
   */
  refresh?: (nest: RegisteredNest) => Promise<unknown>;
};

/**
 * Looks up a Nest-relative path without assigning an ID. Items inside `.nido` and `.git` always
 * have null IDs.
 */
export async function findItemByPath(
  nestRoot: string,
  path: string,
  options: Omit<FindItemByIdOptions, "idMaps"> & { idMap?: IdMap } = {},
): Promise<ItemSummary> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);
  const entry = await inspectContent(root, path, { fs, isRepositoryRoot });
  const ids = await recordIds(root, fs);
  const item = await listedItem(root, { entry }, ids, fs, options.headCache, options.idMap);
  if (!item) throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
  return isInternal(entry.path) ? { ...item.summary, id: null } : item.summary;
}

/**
 * Reads the Nest's ID records once for the whole batch. Returns the same summaries as
 * `findItemByPath` for readable paths outside `.git` and `.nido`. Skips all other paths.
 * `notLookedUp` counts paths whose lookups didn't finish before the time limit.
 */
export async function findItemsByPath(
  nestRoot: string,
  paths: readonly string[],
  options: { maxTimeMs?: number; idMap?: IdMap; fs?: ItemLookupFileSystem } = {},
): Promise<{ items: Map<string, ItemSummary>; notLookedUp: number }> {
  // Most paths share parent folders, so reuse their file details.
  const fs = detailsOnce(options.fs ?? nodeFileSystem);
  const root = resolve(nestRoot);
  const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);
  const items = new Map<string, ItemSummary>();
  let notLookedUp = paths.length;
  if (paths.length === 0) return { items, notLookedUp };
  const stop = stopAfter({ maxTimeMs: options.maxTimeMs });
  const collectionFolders: CollectionFolders = new Map();
  const lookUp = async (ids: RecordIds, path: string) => {
    if (stop.signal.aborted) return;
    let summary: ItemSummary | undefined;
    try {
      const entry = await inspectContent(root, path, { fs, isRepositoryRoot });
      const item = await listedItem(
        root,
        { entry },
        ids,
        fs,
        undefined,
        options.idMap,
        collectionFolders,
      );
      if (item && !isInternal(entry.path)) summary = item.summary;
    } catch {
      // A file may have moved or its permissions may have changed since the search.
    }
    // A lookup can finish after the caller gets the results. Leave the returned map unchanged.
    if (stop.signal.aborted) return;
    if (summary) items.set(path, summary);
    notLookedUp -= 1;
  };
  try {
    const ids = await stop.orStop(recordIds(root, fs));
    if (ids) await stop.orStop(readInOrder(root, paths, (path) => lookUp(ids, path)));
    return { items, notLookedUp };
  } finally {
    stop.clear();
  }
}

/** Where `id` was last seen: any record for it, else the newest history event for it. */
async function lastKnownPath(
  nestRoot: string,
  id: string,
  fs: ItemLookupFileSystem,
): Promise<string | null> {
  const record = (await loadIdentityRecords(nestRoot, fs)).find((candidate) => candidate.id === id);
  if (record) return record.path;
  const events = await readContentHistory(nestRoot, { id, limit: 1 }, fs);
  return events.at(-1)?.path ?? null;
}

async function nearestExistingParent(
  nestRoot: string,
  path: string,
  fs: ItemLookupFileSystem,
): Promise<string> {
  for (const parent of ancestorPaths(path).reverse()) {
    if ((await fs.stat(join(nestRoot, parent)))?.kind === "directory") return parent;
  }
  return ".";
}

async function summaryAt(
  nestRoot: string,
  path: string,
  options: FindItemByIdOptions,
): Promise<ItemSummary | null> {
  try {
    return await findItemByPath(nestRoot, path, options);
  } catch (error) {
    if (error instanceof ContentInspectError && error.code === "not-found") return null;
    // A move can remove `page.md` or its parent after lookup finds the folder.
    const code = fileErrorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/**
 * The ID map can still point to the source after a move. Collect matching destinations in this
 * Nest, oldest first, because different pages can reuse the same path. If a record can't be read,
 * return the paths collected so far.
 */
async function pathsAfterUnfinishedMoves(
  nestRoot: string,
  path: string,
  fs: ItemLookupFileSystem,
): Promise<string[]> {
  const paths: string[] = [];
  const root = resolve(nestRoot);
  const at = resolve(root, path);
  try {
    const transferFs = fs as unknown as ExecutableTransferFileSystem;
    requireTransferFs(transferFs);
    for (const transferId of await listTransferTransactionIds(transferFs, root)) {
      const tx = await peekTransferTransaction(transferFs, root, transferId);
      if (tx?.operation !== "move") continue;
      const source = resolve(tx.sourceRootPath, tx.sourcePath);
      const target = resolve(tx.targetRootPath, tx.targetPath);
      if (!isPathInside(root, target) || !isPathInside(source, at)) continue;
      paths.push(
        relative(root, join(target, relative(source, at)))
          .split(sep)
          .join("/") || ".",
      );
    }
  } catch {
    // If the move records are unreadable, continue the normal ID lookup.
  }
  return paths;
}

/**
 * Retry misses with fresh maps before returning the last known location. Skip maps already
 * checked. Only the optional refresh can write.
 */
export async function findItemById(
  homePath: string,
  id: string,
  options: FindItemByIdOptions = {},
): Promise<ItemDetails | MissingItem> {
  const fs = options.fs ?? nodeFileSystem;
  const idMaps = options.idMaps ?? new Map<string, IdMap>();
  const freshIdMap =
    options.freshIdMap ??
    ((nest: RegisteredNest) => buildIdMap(nest.rootPath, { fresh: true, fs }));
  let nests = await loadRegisteredNests(homePath, fs);
  let refused: RegisteredNest | null = null;
  // Track the maps this call checked because another lookup can replace shared maps between
  // passes.
  const asked = new Map<string, IdMap>();

  for (const fresh of [false, true]) {
    for (const nest of nests) {
      try {
        let idMap = fresh ? await freshIdMap(nest) : idMaps.get(nest.id);
        // The first pass already asked this very map.
        if (fresh && idMap === asked.get(nest.id)) continue;
        idMap ??= await buildIdMap(nest.rootPath, { fs });
        idMaps.set(nest.id, idMap);
        if (!fresh) asked.set(nest.id, idMap);
        const path = idMap.get(id);
        const summary = path ? await summaryAt(nest.rootPath, path, { ...options, fs }) : null;
        // A stale map can name a path that now holds another item.
        if (path && summary?.id === id)
          return { nestId: nest.id, summary, ancestorPaths: ancestorPaths(path) };
        // The move may have removed the original file. Check the ID at the destination before
        // reporting the item missing.
        if (path && summary?.id !== id) {
          for (const moved of await pathsAfterUnfinishedMoves(nest.rootPath, path, fs)) {
            const there = await summaryAt(nest.rootPath, moved, { ...options, fs });
            if (there?.id === id)
              return { nestId: nest.id, summary: there, ancestorPaths: ancestorPaths(moved) };
          }
        }
      } catch (error) {
        if (!isOldIdRecordsError(error)) throw error;
        // Skip this Nest on subsequent passes and keep looking in the others.
        refused ??= nest;
        nests = nests.filter((other) => other !== nest);
      }
    }
  }

  const refreshed = await findAfterRefresh(nests, id, { ...options, fs, idMaps });
  if (refreshed) return refreshed;

  for (const nest of nests) {
    const path = await lastKnownPath(nest.rootPath, id, fs);
    if (path) {
      const parent = await nearestExistingParent(nest.rootPath, path, fs);
      return { missing: true, nestId: nest.id, lastKnownPath: path, nearestExistingParent: parent };
    }
  }
  // The skipped Nest may have the ID. Report the record error if no other Nest recognizes it.
  if (refused) throw oldIdRecordsError(await nestDisplayName(refused, fs));
  return { missing: true, nestId: null, lastKnownPath: null, nearestExistingParent: null };
}

/** `id` found again once `refresh` brings the catalog of the Nest whose record holds it up to date. */
async function findAfterRefresh(
  nests: RegisteredNest[],
  id: string,
  options: FindItemByIdOptions & { fs: ItemLookupFileSystem; idMaps: Map<string, IdMap> },
): Promise<ItemDetails | null> {
  const { refresh, fs, idMaps } = options;
  if (!refresh) return null;
  for (const nest of nests) {
    const records = await loadIdentityRecords(nest.rootPath, fs);
    if (!records.some((record) => record.id === id && record.status === "active")) continue;
    try {
      await refresh(nest);
    } catch {
      return null;
    }
    const idMap = await buildIdMap(nest.rootPath, { fs });
    idMaps.set(nest.id, idMap);
    const path = idMap.get(id);
    const summary = path ? await summaryAt(nest.rootPath, path, options) : null;
    return path && summary?.id === id
      ? { nestId: nest.id, summary, ancestorPaths: ancestorPaths(path) }
      : null;
  }
  return null;
}
