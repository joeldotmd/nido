import { join, posix, resolve } from "node:path";
import { isMissingPathError, isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystemDetails } from "../filesystem/filesystem.js";
import {
  classifyCatalogEntries,
  readNestCatalog,
  summarizeCatalogEntries,
  type CatalogItemsFileSystem,
  type ClassifiedEntry,
  type NestCatalog,
} from "./catalog-items.js";
import { entryKindForFile } from "./catalog-scan.js";
import type { CatalogEntryKind } from "./catalog-types.js";
import type { ItemSummary, NameSearchResult, SortOrder } from "./content-contract.js";
import { readInOrder } from "./entry-reads.js";
import { walkFiles, type FileWalk, type FileWalkFileSystem, type WalkStop } from "./file-walk.js";
import { hasGitMarker } from "./git-repository.js";
import { DEFAULT_HIDDEN_RULES, type HiddenRules } from "./hidden-rules.js";
import { inspectContent } from "./inspect.js";
import { compareByOrder, compareNames, DEFAULT_SORT_ORDER, sortItems } from "./item-sort.js";
import { matchesItemTypes } from "./item-types.js";
import { listedItem, type CollectionFolders } from "./listing.js";
import {
  CATALOG_KINDS,
  DEFAULT_LIMIT,
  findItemsByName,
  folded,
  matchRank,
  type NameSearchOptions,
} from "./name-search.js";
import { pathPattern, type PatternProblem } from "./path-pattern.js";
import { ContentInspectError } from "./types.js";

export type ItemSearchPlace =
  | { nest: string }
  | {
      folder: string;
      /** Cancellation stops new reads and keeps matches already found. */
      signal?: AbortSignal;
      /** Limits the listing to 100,000 entries by default. `limit` caps the matches returned. */
      maxEntries?: number;
    };

export type ItemSearchQuery = { name: string } | { pattern: string; caseSensitive: boolean };

export type ItemSearchOptions = Omit<NameSearchOptions, "pagesOnly" | "fs"> & {
  fs?: CatalogItemsFileSystem & FileWalkFileSystem;
};

export type ItemSearch =
  | (NameSearchResult & {
      status: "found";
      /** Nest searches report zero because the catalog doesn't count unreadable folders. */
      unreadable: number;
      /** A folder search can stop early even if the results fit within `limit`. */
      stopped: WalkStop | null;
    })
  | { status: "invalid-pattern"; problem: PatternProblem };

/** For folders outside a Nest, which have no settings. */
export const FOLDER_HIDDEN_RULES: HiddenRules = { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true };

/** Check the result count after each batch because several types share a catalog kind. */
const TYPE_READS = 200;

type Match = { entry: ClassifiedEntry; rank: number };

type Summarize = (entries: ClassifiedEntry[]) => Promise<ItemSummary[]>;

type MatchReading = {
  byName: boolean;
  limit: number;
  summarize: Summarize;
  signal?: AbortSignal;
};

/**
 * Search by partial name or path pattern. A Nest search uses its catalog.
 * A folder search reads the filesystem directly and returns items without IDs.
 */
export async function findItems(
  place: ItemSearchPlace,
  query: ItemSearchQuery,
  options: ItemSearchOptions = {},
): Promise<ItemSearch> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`Unable to search. Result limit ${limit} must be a positive integer.`);
  }
  if ("nest" in place && "name" in query) {
    const found = await findItemsByName(place.nest, query.name, options);
    return { status: "found", ...found, unreadable: 0, stopped: null };
  }
  if ("name" in query && query.name.trim() === "") {
    return { status: "found", items: [], truncated: false, unreadable: 0, stopped: null };
  }
  const rank = queryRank(query);
  if (rank.status === "invalid-pattern") return rank;
  const { rankOf } = rank;

  const byName = "name" in query;
  const { root, matches, summarize, unreadable, stopped } = await matchItems(
    place,
    rankOf,
    options,
  );
  const signal = "nest" in place ? undefined : place.signal;
  const { canceled, ...found } = await readMatches(
    root,
    matches,
    { byName, limit, summarize, signal },
    options,
  );
  return { status: "found", ...found, unreadable, stopped: canceled ? "signal" : stopped };
}

type ItemMatches = {
  root: string;
  matches: Match[];
  summarize: Summarize;
  unreadable: number;
  stopped: WalkStop | null;
};

/** Match visible paths before reading file contents. */
async function matchItems(
  place: ItemSearchPlace,
  rankOf: (path: string) => number | null,
  options: ItemSearchOptions,
): Promise<ItemMatches> {
  const ranked = (entries: ClassifiedEntry[]): Match[] =>
    entries.flatMap((entry) => {
      const rank = rankOf(entry.entry.path);
      return rank === null ? [] : [{ entry, rank }];
    });
  if ("nest" in place) {
    const { nest } = place;
    const catalog = options.catalog ?? (await readNestCatalog(nest, options.fs));
    const matching = catalog.entries.filter((entry) => rankOf(entry.path) !== null);
    const shown = (await classifyCatalogEntries(nest, catalog, matching, options)).filter(
      (item) => item.show,
    );
    const summarize: Summarize = (entries) => summarizeCatalogEntries(nest, entries, options);
    return { root: nest, matches: ranked(shown), summarize, unreadable: 0, stopped: null };
  }

  const { folder, signal, maxEntries } = place;
  const walk = await walkFiles(folder, ".", {
    hidden: options.hidden ?? FOLDER_HIDDEN_RULES,
    git: options.git,
    signal,
    maxEntries,
    fs: options.fs,
  });
  const summarize: Summarize = (entries) => summarizeFolderItems(folder, entries, options, signal);
  return {
    root: folder,
    matches: ranked(folderItems(walk)),
    summarize,
    unreadable: walk.unreadable,
    stopped: walk.stopped,
  };
}

export type ItemFiles =
  | {
      status: "found";
      root: string;
      /** Item paths in tree order. A page folder represents its own `page.md`. */
      paths: string[];
      unreadable: number;
      stopped: WalkStop | null;
    }
  | { status: "invalid-pattern"; problem: PatternProblem };

/**
 * Applies the filters from `findItems` without limiting the number of results. A null query
 * includes all visible items except ordinary folders and symlinks.
 */
export async function findItemFiles(
  place: ItemSearchPlace,
  query: ItemSearchQuery | null,
  options: Omit<ItemSearchOptions, "limit" | "sortOrder"> = {},
): Promise<ItemFiles> {
  const rank = queryRank(query);
  if (rank.status === "invalid-pattern") return rank;
  let nestUnreadable = 0;
  if ("nest" in place) {
    const catalog = options.catalog ?? (await readNestCatalog(place.nest, options.fs));
    options = { ...options, catalog };
    nestUnreadable = await countUnreadableFolders(place.nest, catalog, options);
  }
  const { root, matches, summarize, unreadable, stopped } = await matchItems(
    place,
    rank.rankOf,
    options,
  );
  const types = options.types ?? [];
  const kinds = new Set(types.map((type) => CATALOG_KINDS[type]));
  const files = matches
    .map(({ entry }) => entry)
    .filter(({ entry: { kind } }) => kind !== "container" && kind !== "symlink")
    .filter(({ entry: { kind } }) => types.length === 0 || kinds.has(kind));
  // Only a page's contents show whether it's a project or a single Markdown file.
  const unclear = types.includes("page") || types.length === 0 ? [] : files.filter(isPage);
  const kept = new Set(
    (unclear.length > 0 ? await summarize(unclear) : [])
      .filter((item) => matchesItemTypes(item, types))
      .map(({ path }) => path),
  );
  const paths = files
    .filter((file) => unclear.length === 0 || !isPage(file) || kept.has(file.entry.path))
    .map(({ entry }) => entry.path)
    .sort(byTree);
  return { status: "found", root, paths, unreadable: unreadable + nestUnreadable, stopped };
}

/**
 * Unreadable folders look empty in the catalog, so check only folders with no listed children.
 */
async function countUnreadableFolders(
  nest: string,
  catalog: NestCatalog,
  options: ItemSearchOptions,
): Promise<number> {
  const fs = options.fs ?? nodeFileSystem;
  const parents = new Set(catalog.entries.map(({ path }) => posix.dirname(path)));
  const empty = catalog.entries.filter(
    ({ kind, path }) => kind === "container" && !parents.has(path),
  );
  const shown = (await classifyCatalogEntries(nest, catalog, empty, options))
    .filter(({ show }) => show)
    .map(({ entry }) => entry.path);
  const denied = await readInOrder(nest, shown, (path) =>
    fs.readdir(join(nest, path)).then(() => false, isPermissionError),
  );
  return denied.filter(Boolean).length;
}

const isPage = ({ entry }: ClassifiedEntry) => entry.kind === "page";

/** Sort separators before filename characters so `a/b` precedes `a.md`, as in `walkFiles`. */
function byTree(a: string, b: string): number {
  const [left, right] = [a.replaceAll("/", "\0"), b.replaceAll("/", "\0")];
  return left < right ? -1 : left > right ? 1 : 0;
}

type QueryRank =
  | { status: "ready"; rankOf: (path: string) => number | null }
  | { status: "invalid-pattern"; problem: PatternProblem };

function queryRank(query: ItemSearchQuery | null): QueryRank {
  if (query === null) return { status: "ready", rankOf: () => 0 };
  if ("pattern" in query) {
    const pattern = pathPattern(query.pattern, query);
    if (pattern.status === "invalid") return { ...pattern, status: "invalid-pattern" };
    return { status: "ready", rankOf: (path) => (pattern.matches(path) ? 0 : null) };
  }
  const wanted = folded(query.name.trim());
  return {
    status: "ready",
    rankOf: (path) => (wanted === "" ? null : matchRank(posix.basename(path), wanted)),
  };
}

/** A page folder represents one item. Its `page.md` must stay out of the results. */
function folderItems(walk: FileWalk): ClassifiedEntry[] {
  const isPageFile = ({ path, kind }: FileWalk["entries"][number]) =>
    kind === "file" && posix.basename(path) === "page.md";
  const pages = new Set(walk.entries.filter(isPageFile).map(({ path }) => posix.dirname(path)));
  const kindOf = ({ path, kind }: FileWalk["entries"][number]): CatalogEntryKind => {
    if (kind === "symlink") return "symlink";
    if (kind === "file") return entryKindForFile(path);
    return pages.has(path) ? "page" : "container";
  };
  return walk.entries
    .filter((entry) => !isPageFile(entry))
    .map((entry) => ({
      entry: { path: entry.path, kind: kindOf(entry), status: "present" },
      hidden: entry.hidden,
      show: true,
    }));
}

async function readMatches(
  root: string,
  matches: Match[],
  { byName, limit, summarize, signal }: MatchReading,
  options: ItemSearchOptions,
): Promise<NameSearchResult & { canceled: boolean }> {
  const types = options.types ?? [];
  const sortOrder = options.sortOrder ?? DEFAULT_SORT_ORDER;
  const kinds = new Set(types.map((type) => CATALOG_KINDS[type]));
  const wanted =
    types.length > 0 ? matches.filter(({ entry }) => kinds.has(entry.entry.kind)) : matches;
  const ordered = byName
    ? wanted.sort(
        (a, b) =>
          a.rank - b.rank ||
          compareNames(posix.basename(a.entry.entry.path), posix.basename(b.entry.entry.path)),
      )
    : await inOrder(root, wanted, sortOrder, options, signal);

  const ranks = new Map(ordered.map(({ entry, rank }) => [entry.entry.path, rank]));
  // Pages and Projects share a catalog kind. Check for one more item of the
  // requested type before reporting that the list was cut short.
  const enough = types.length > 0 ? limit + 1 : limit;
  const found: ItemSummary[] = [];
  let next = 0;
  let canceled = false;
  while (!canceled && found.length < enough && next < ordered.length) {
    const count = types.length > 0 ? TYPE_READS : enough - found.length;
    const read = await summarize(ordered.slice(next, next + count).map(({ entry }) => entry));
    found.push(...read.filter((item) => matchesItemTypes(item, types)));
    next += count;
    canceled = signal?.aborted ?? false;
  }
  const items = found.slice(0, limit);
  return {
    items: [0, 1, 2].flatMap((rank) =>
      sortItems(
        items.filter((item) => ranks.get(item.path) === rank),
        sortOrder,
      ),
    ),
    truncated: found.length > limit || (types.length === 0 && next < ordered.length),
    canceled,
  };
}

/** Sort all pattern matches before applying the limit. Name and kind need no extra file details. */
async function inOrder(
  root: string,
  matches: Match[],
  order: SortOrder,
  options: ItemSearchOptions,
  signal?: AbortSignal,
): Promise<Match[]> {
  const fs = options.fs ?? nodeFileSystem;
  const needsDetails = order.by !== "name" && order.by !== "kind";
  const detailsOf = async (path: string): Promise<FileSystemDetails | null> => {
    try {
      return await fs.describe(join(root, path));
    } catch (error) {
      if (isPermissionError(error)) return null;
      throw error;
    }
  };
  const sortable = await readInOrder(root, matches, async (match) => {
    const { path, kind } = match.entry.entry;
    const details = needsDetails && !signal?.aborted ? await detailsOf(path) : null;
    // The catalog can't distinguish a page folder named `notes.md` from a file of that name.
    const isFile = kind !== "page" || entryKindForFile(path) === "page";
    return {
      match,
      kind,
      name: posix.basename(path),
      pageRepresentation: isFile ? undefined : ("page-container" as const),
      size: details?.size === undefined ? null : Number(details.size),
      modifiedAt: new Date(details?.mtimeMs ?? 0).toISOString(),
      createdAt: details?.birthtimeMs ? new Date(details.birthtimeMs).toISOString() : null,
    };
  });
  const compare = compareByOrder(order);
  return sortable
    .sort((a, b) => compare(a, b) || compareNames(a.name, b.name))
    .map(({ match }) => match);
}

/** An item can disappear or become unreadable between listing and inspection. */
async function summarizeFolderItems(
  folder: string,
  entries: ClassifiedEntry[],
  options: ItemSearchOptions,
  signal?: AbortSignal,
): Promise<ItemSummary[]> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(folder);
  const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);
  const collectionFolders: CollectionFolders = new Map();
  const items: ItemSummary[] = [];
  for (const { entry, hidden } of entries) {
    if (signal?.aborted) break;
    try {
      const found = await inspectContent(root, entry.path, {
        fs,
        isRepositoryRoot,
        unreadableAsFolder: true,
      });
      const item = await listedItem(
        root,
        { entry: found, hidden },
        new Map(),
        fs,
        options.headCache,
        undefined,
        collectionFolders,
      );
      // A page can declare an ID, but only a Nest can confirm it.
      if (item) items.push({ ...item.summary, id: null });
    } catch (error) {
      if (error instanceof ContentInspectError) continue;
      if (!isPermissionError(error) && !isMissingPathError(error)) throw error;
    }
  }
  return items;
}
