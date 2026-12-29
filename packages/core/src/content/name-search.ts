import { join, posix, resolve } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  classifyCatalogEntries,
  readNestCatalog,
  summarizeCatalogEntries,
  type CatalogItemsOptions,
  type ClassifiedEntry,
} from "./catalog-items.js";
import { limiter } from "./catalog-parallel-read.js";
import type { CatalogEntry, CatalogEntryKind } from "./catalog-types.js";
import type { NameSearchResult, SortOrder } from "./content-contract.js";
import { compareNames, DEFAULT_SORT_ORDER, sortItems } from "./item-sort.js";
import { matchesItemTypes, type ItemType } from "./item-types.js";
import type { PageFolders } from "./page-folders.js";
import { readPageHead } from "./page-head-cache.js";
import { titleFromName } from "./page-title.js";

export type NameSearchOptions = CatalogItemsOptions & {
  /** `explorer.sortOrder`, used within each match quality. */
  sortOrder?: SortOrder;
  /** At most this many items. Defaults to 200. */
  limit?: number;
  /** Only items of these types, as `--type` asks; every item when empty. */
  types?: readonly ItemType[];
  /**
   * Finds only Pages and the folders that lead to one. Pass `pageFolders()` for the same catalog.
   * A Page is found by its title as well as its name.
   */
  pagesOnly?: PageFolders;
};

export const DEFAULT_LIMIT = 200;

/** The most Page heads a Pages search reads at once. */
const TITLE_READS = 64;

/** The catalog kind each type's items have, so a search by type reads only those. */
export const CATALOG_KINDS: Record<ItemType, CatalogEntryKind> = {
  page: "page",
  project: "page",
  markdown: "page",
  folder: "container",
  file: "file",
  reference: "reference",
};

/** Lower case, without accents, so `Résumé` matches `resume`. */
export function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Pass a folded query. Exact names or stems rank 0, prefixes 1, and substrings 2. Other names
 * return null.
 */
export function matchRank(name: string, query: string): number | null {
  const foldedName = folded(name);
  const extension = posix.extname(foldedName);
  const stem = extension ? foldedName.slice(0, -extension.length) : foldedName;
  if (stem === query) return 0;
  return textRank(foldedName, query);
}

/** `matchRank` for a folded text that has no extension, such as a Page's title. */
function textRank(text: string, query: string): number | null {
  if (text === query) return 0;
  if (text.startsWith(query)) return 1;
  return text.includes(query) ? 2 : null;
}

/**
 * The titles of the pages among `entries`: page folders, and the one-file items that a pages-only
 * set holds. Use the name as a fallback title even if the page disappears during the search.
 */
async function pageTitles(
  nestRoot: string,
  entries: CatalogEntry[],
  options: NameSearchOptions,
): Promise<Map<string, string>> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const run = limiter(TITLE_READS);
  const titles = await Promise.all(
    entries
      .filter((entry) => entry.kind === "page")
      .map((entry) =>
        run(async (): Promise<[string, string]> => {
          const name = posix.basename(entry.path);
          let named = titleFromName(posix.basename(name, posix.extname(name)));
          try {
            const found = await fs.describe(join(root, entry.path));
            // The name can't tell: a page folder may be named like `notes.md`.
            const folder = found?.kind === "directory";
            if (folder) named = titleFromName(name);
            const pagePath = folder ? join(root, entry.path, "page.md") : join(root, entry.path);
            const details = folder ? await fs.describe(pagePath) : found;
            if (details?.kind !== "file") return [entry.path, named];
            const head = await readPageHead(pagePath, details, fs, options.headCache);
            return [entry.path, head.title ?? named];
          } catch (error) {
            if (isPermissionError(error)) return [entry.path, named];
            throw error;
          }
        }),
      ),
  );
  return new Map(titles);
}

/**
 * Matches names ignoring case and accents, sorted by `sortOrder` within each rank. Hidden-file
 * rules apply, and nothing inside `.nido` or `.git` is returned. Only the returned items are read,
 * but `types` reads every match of those kinds, and `pagesOnly` reads every Page's head to rank a
 * Page by the better of its title and name. Never writes.
 */
export async function findItemsByName(
  nestRoot: string,
  query: string,
  options: NameSearchOptions = {},
): Promise<NameSearchResult> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`Name search limit must be a positive whole number, not ${limit}`);
  }
  const wanted = folded(query.trim());
  if (wanted === "") return { items: [], truncated: false };
  const catalog = options.catalog ?? (await readNestCatalog(nestRoot, options.fs));
  const ranks = new Map<string, number>();
  const { pagesOnly } = options;
  const candidates = pagesOnly
    ? catalog.entries.filter((entry) => pagesOnly.has(entry.path))
    : catalog.entries;
  const titles = pagesOnly
    ? await pageTitles(nestRoot, candidates, options)
    : new Map<string, string>();
  const matches = candidates.filter((entry) => {
    const title = titles.get(entry.path);
    const found = [
      matchRank(posix.basename(entry.path), wanted),
      title === undefined ? null : textRank(folded(title), wanted),
    ].filter((rank) => rank !== null);
    if (found.length === 0) return false;
    ranks.set(entry.path, Math.min(...found));
    return true;
  });
  const rankOf = (item: { path: string }) => ranks.get(item.path)!;
  const shown = (await classifyCatalogEntries(nestRoot, catalog, matches, options)).filter(
    (item) => item.show,
  );

  const byQuality = (a: ClassifiedEntry, b: ClassifiedEntry) =>
    rankOf(a.entry) - rankOf(b.entry) ||
    compareNames(posix.basename(a.entry.path), posix.basename(b.entry.path));
  const ranked = shown.sort(byQuality);
  const types = options.types ?? [];
  // Only a Page's head tells a Project, so with types every match of their kinds is read before
  // the limit.
  const kinds = new Set(types.map((type) => CATALOG_KINDS[type]));
  const read =
    types.length > 0 ? ranked.filter(({ entry }) => kinds.has(entry.kind)) : ranked.slice(0, limit);
  const matching = (await summarizeCatalogEntries(nestRoot, read, options)).filter((item) =>
    matchesItemTypes(item, types),
  );
  const summaries = matching.slice(0, limit);
  const sortOrder = options.sortOrder ?? DEFAULT_SORT_ORDER;
  return {
    items: [0, 1, 2].flatMap((rank) =>
      sortItems(
        summaries.filter((item) => rankOf(item) === rank),
        sortOrder,
      ),
    ),
    truncated: (types.length > 0 ? matching.length : shown.length) > limit,
  };
}
