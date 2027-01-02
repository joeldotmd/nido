import { posix, resolve } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readAllContentHistory } from "./catalog-state.js";
import type { ItemFacts, ItemSummary } from "./content-contract.js";
import { isCollectionItem } from "./fields/collection-run.js";
import type { HiddenRules } from "./hidden-rules.js";
import type { IdMap } from "./id-map.js";
import { findItemByPath, findItemsByPath, type ItemLookupFileSystem } from "./item-lookup.js";
import { listItems } from "./listing.js";
import type { PageHeadCache } from "./page-head-cache.js";
import { readTrashForPaths, trashedAtPathAmong } from "./trash-read.js";
import { ContentInspectError } from "./types.js";

export type ReadItemFactsOptions = {
  /** The Nest's ID owners, to follow an item that moved away from its path. */
  idMap: IdMap;
  /** Which of a Collection's items to leave out of its count, as its view does. */
  hidden?: HiddenRules;
  headCache?: PageHeadCache;
  fs?: ItemLookupFileSystem;
};

/**
 * What cards and tooltips show for items asked for by path, all in one read: each item as it is
 * now, with a Collection's number of items. When nothing is at a path, the item that was last there
 * answers from where it moved in this Nest, or says what the trash holds. A path outside the Nest
 * answers as one with nothing there, and null means it couldn't be read. Nothing gets an ID.
 */
export async function readItemFacts(
  nestRoot: string,
  paths: readonly string[],
  options: ReadItemFactsOptions,
): Promise<Map<string, ItemFacts | null>> {
  const root = resolve(nestRoot);
  const asked = [...new Set(paths)];
  const { items: found } = await findItemsByPath(root, asked, { fs: options.fs });
  const facts = new Map<string, ItemFacts | null>();
  // The content history and the trash are read at most once, and only when something is gone.
  let lastIds: Promise<Map<string, string>> | null = null;
  let trash: ReturnType<typeof readTrashForPaths> | null = null;
  for (const path of asked) {
    try {
      const summary =
        found.get(path) ??
        (await presentAt(root, path, options)) ??
        (await movedFrom(root, path, await (lastIds ??= idsLastAt(root, options.fs)), options));
      if (summary) {
        facts.set(path, { summary, ...(await countItems(root, summary, options)) });
        continue;
      }
      const rows = await (trash ??= readTrashForPaths(root));
      const trashed = await trashedAtPathAmong(root, rows, posix.normalize(path));
      facts.set(path, { missing: true, ...trashed });
    } catch {
      facts.set(path, null);
    }
  }
  return facts;
}

/** The item at `path`, or null with nothing there. Finds what the batch skips, such as `.git`. */
async function presentAt(
  root: string,
  path: string,
  { idMap, headCache, fs }: ReadItemFactsOptions,
): Promise<ItemSummary | null> {
  try {
    return await findItemByPath(root, path, { idMap, headCache, fs });
  } catch (error) {
    if (error instanceof ContentInspectError) return null;
    throw error;
  }
}

/** Each path in the content history with the ID of the item last there. */
async function idsLastAt(
  root: string,
  fs: ItemLookupFileSystem = nodeFileSystem,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const { id, path, fromPath } of await readAllContentHistory(root, fs)) {
    if (id === undefined) continue;
    if (fromPath !== undefined) ids.set(fromPath, id);
    if (path !== undefined) ids.set(path, id);
  }
  return ids;
}

/** The item last at `path`, where it is now in this Nest, or null when it has no ID or is gone. */
async function movedFrom(
  root: string,
  path: string,
  lastIds: ReadonlyMap<string, string>,
  options: ReadItemFactsOptions,
): Promise<ItemSummary | null> {
  const id = lastIds.get(posix.normalize(path));
  const now = id === undefined ? undefined : options.idMap.get(id);
  if (now === undefined) return null;
  const summary = await presentAt(root, now, options);
  return summary?.id === id ? summary : null;
}

/** A Collection's number of items, or nothing for any other item or one that can't be listed. */
async function countItems(
  root: string,
  summary: ItemSummary,
  { hidden, headCache, fs }: ReadItemFactsOptions,
): Promise<{ itemCount?: number }> {
  // A project that's also a Collection shows as a project.
  if (summary.collectionLayout === undefined || summary.role === "project") return {};
  const listing = await listItems(root, summary.path, { hidden, headCache, fs }).catch(() => null);
  return listing === null ? {} : { itemCount: listing.items.filter(isCollectionItem).length };
}
