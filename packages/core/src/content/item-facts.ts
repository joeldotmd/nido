import { posix, resolve } from "node:path";
import { isInternal } from "./catalog-items.js";
import type { ItemFacts, ItemSummary } from "./content-contract.js";
import { countCollectionItems } from "./fields/collection-run.js";
import type { HiddenRules } from "./hidden-rules.js";
import type { IdMap } from "./id-map.js";
import { findItemByPath, findItemsByPath, type ItemLookupFileSystem } from "./item-lookup.js";
import { createLastItemIndex, type LastItemIndex } from "./last-items.js";
import type { PageHeadCache } from "./page-head-cache.js";
import { createTrashedIdIndex, type TrashedIdIndex } from "./trash-id-index.js";
import { readTrashForPaths, trashedAtPathAmong, trashedForEntry } from "./trash-read.js";
import { ContentInspectError } from "./types.js";

export type ReadItemFactsOptions = {
  /** The Nest's ID owners, so that a copy comes without the ID of its original. */
  idMap: IdMap;
  /** Which of a Collection's items to leave out of its count, as its view does. */
  hidden?: HiddenRules;
  headCache?: PageHeadCache;
  /** Pass the same ones every time, so that the history and the trash aren't read again. */
  lastItems?: LastItemIndex;
  trashedIds?: TrashedIdIndex;
  fs?: ItemLookupFileSystem;
};

/** The item at a path now, null with nothing there, or that it couldn't be read. */
type Present = ItemSummary | null | "unreadable";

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
  const { lastItems = createLastItemIndex(), trashedIds = createTrashedIdIndex() } = options;
  const asked = [...new Set(paths)];
  const present = await presentAt(root, asked, options);
  const gone = asked.filter((path) => present.get(path) === null);

  // Read only when something is gone. When the history can't be read, only the trash can answer.
  const history = gone.length > 0 ? await lastItems.movedFrom(root).catch(() => null) : null;
  const movedFrom = new Map(
    gone.flatMap((path) => {
      const at = posix.normalize(path).replace(/\/$/u, "");
      // The history has a Page under its folder's path, never under its `page.md`.
      const item = history?.get(at) ?? history?.get(at.replace(/\/page\.md$/u, ""));
      return item ? [[path, { ...item }]] : [];
    }),
  );
  const newPaths = [...new Set([...movedFrom.values()].map((item) => item.path))];
  const moved = await presentAt(root, newPaths, options);

  let trash: ReturnType<typeof readTrashForPaths> | null = null;
  const trashedFor = async (path: string) => {
    const item = movedFrom.get(path);
    const held = item ? await trashedIds.findIn(root, item.id) : null;
    // A copy can have the same ID, so the entry also has to hold the item from its last path.
    if (held && held.path === item?.path) return trashedForEntry(held);
    return trashedAtPathAmong(
      root,
      await (trash ??= readTrashForPaths(root)),
      posix.normalize(path),
    );
  };

  const facts = new Map<string, ItemFacts | null>();
  for (const path of asked) {
    try {
      let summary = present.get(path) ?? null;
      const item = movedFrom.get(path);
      if (item) {
        const there = moved.get(item.path) ?? null;
        // The files can be newer than the history, so another item may be there by now.
        if (there === "unreadable" || there?.id === item.id) summary = there;
      }
      if (summary === "unreadable") facts.set(path, null);
      else if (summary) facts.set(path, { summary, ...(await countItems(root, summary, options)) });
      else {
        const trashed = await trashedFor(path);
        facts.set(path, trashed || history ? { missing: true, ...trashed } : null);
      }
    } catch {
      facts.set(path, null);
    }
  }
  return facts;
}

/** What is at each of `paths`, reading the Nest's ID records once for all but a few odd paths. */
async function presentAt(
  root: string,
  paths: readonly string[],
  { idMap, headCache, fs }: ReadItemFactsOptions,
): Promise<Map<string, Present>> {
  const { items } = await findItemsByPath(root, paths, { idMap, fs });
  const present = new Map<string, Present>(items);
  for (const path of paths) {
    if (present.has(path)) continue;
    // The batch skips what is in `.git` or `.nido`, and doesn't say why it skipped a path.
    const found = findItemByPath(root, path, { idMap, headCache, fs });
    present.set(
      path,
      await found.catch((error: unknown) =>
        error instanceof ContentInspectError ? null : "unreadable",
      ),
    );
  }
  return present;
}

/** A Collection's number of items, or nothing for any other item or one that can't be listed. */
async function countItems(
  root: string,
  { path, collectionLayout, role }: ItemSummary,
  { hidden, fs }: ReadItemFactsOptions,
): Promise<{ itemCount?: number }> {
  // A project that's also a Collection shows as a project.
  if (collectionLayout === undefined || role === "project" || isInternal(path)) return {};
  const itemCount = await countCollectionItems(root, path, { hidden, fs }).catch(() => null);
  return itemCount === null ? {} : { itemCount };
}
