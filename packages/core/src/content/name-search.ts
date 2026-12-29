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
import { isWithin } from "./link-rewrite.js";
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
  /** Return only folders and pages stored as folders. */
  canContain?: boolean;
  /** Leave out the item at this path and everything in it. */
  outside?: string;
  /**
   * Finds only Pages and the folders that lead to one. Pass `pageFolders()` for the same catalog.
   * A Page is found by its title as well as its name.
   */
  pagesOnly?: PageFolders;
};

export const DEFAULT_LIMIT = 200;

/**
 * Maximum number of pages to check in parallel when identifying single-file pages or reading page
 * headers.
 */
const PAGE_READS = 64;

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
  const run = limiter(PAGE_READS);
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
 * Exclude single-file pages because they can't hold items. Check the file type without reading the
 * contents.
 */
async function withoutFilePages(
  nestRoot: string,
  entries: ClassifiedEntry[],
  options: NameSearchOptions,
): Promise<ClassifiedEntry[]> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const run = limiter(PAGE_READS);
  const kept = await Promise.all(
    entries.map(({ entry }) =>
      run(async () => {
        if (entry.kind !== "page") return true;
        try {
          return (await fs.describe(join(root, entry.path)))?.kind !== "file";
        } catch (error) {
          if (isPermissionError(error)) return true;
          throw error;
        }
      }),
    ),
  );
  return entries.filter((_, index) => kept[index]);
}

/**
 * Match names regardless of case or accents. Apply hidden-file rules, exclude the contents of
 * `.nido` and `.git`, and sort each rank by `sortOrder`. By default, read only the returned items.
 * With `types` or `canContain`, read candidates in rank order. Stop after one extra match so the
 * caller knows whether more results are available. With `pagesOnly`, use the better of the title
 * and name matches to rank each page. Never write to disk.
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
  const { pagesOnly, outside } = options;
  const candidates = catalog.entries.filter(
    ({ path }) =>
      (!pagesOnly || pagesOnly.has(path)) && (outside === undefined || !isWithin(outside, path)),
  );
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
  const { canContain = false } = options;
  const narrowed = types.length > 0 || canContain;
  // The catalog alone can't distinguish projects from other pages. Check the page header before
  // counting a match toward the limit.
  const kinds = new Set(types.map((type) => CATALOG_KINDS[type]));
  const mayMatch = ({ kind }: CatalogEntry) =>
    (types.length === 0 || kinds.has(kind)) &&
    (!canContain || kind === "container" || kind === "page");
  let read = narrowed ? ranked.filter(({ entry }) => mayMatch(entry)) : ranked.slice(0, limit);
  if (canContain) read = await withoutFilePages(nestRoot, read, options);
  const matching = await summarizeCatalogEntries(nestRoot, read, options, {
    matches: (item) => matchesItemTypes(item, types) && (!canContain || item.canContain),
    most: limit + 1,
  });
  const summaries = matching.slice(0, limit);
  const sortOrder = options.sortOrder ?? DEFAULT_SORT_ORDER;
  return {
    items: [0, 1, 2].flatMap((rank) =>
      sortItems(
        summaries.filter((item) => rankOf(item) === rank),
        sortOrder,
      ),
    ),
    truncated: (narrowed ? matching.length : shown.length) > limit,
  };
}
