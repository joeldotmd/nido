import { createHash } from "node:crypto";
import { join, posix, resolve } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isInternal } from "./catalog-items.js";
import type { ItemListing, ItemSummary, SortOrder } from "./content-contract.js";
import { hasGitMarker, type GitRepositoryService } from "./git-repository.js";
import type { HiddenRules } from "./hidden-rules.js";
import type { IdMap } from "./id-map.js";
import { inspectContent } from "./inspect.js";
import { DEFAULT_SORT_ORDER, sortItems } from "./item-sort.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { itemSummary } from "./item-summary.js";
import {
  detailsRevision,
  headFrom,
  readPageHead,
  type PageHead,
  type PageHeadCache,
} from "./page-head-cache.js";
import type { PageFolders } from "./page-folders.js";
import { opensInternal, readFolder, type ListContentOptions } from "./traversal.js";
import { ContentInspectError, type DiscoveryEntry } from "./types.js";

export type ListItemsFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "readdir" | "readByteChunks"
> &
  Required<Pick<FileSystem, "describe">>;

export type ListItemsOptions = Pick<
  ListContentOptions,
  "includeSystem" | "includeRepositoryInternal"
> & {
  /** Which items to hide. Defaults to `DEFAULT_HIDDEN_RULES`. */
  hidden?: HiddenRules;
  sortOrder?: SortOrder;
  /** The Nest's ID owners. With it, a copy that isn't its ID's owner is listed without the ID. */
  idMap?: IdMap;
  /** Parsed Page heads kept between listings. Without one, every Page head is read. */
  headCache?: PageHeadCache;
  /**
   * Lists only Pages and the folders that lead to one. Pass `pageFolders()` for the Nest's
   * current catalog. `hiddenCount` then counts only those.
   */
  pagesOnly?: PageFolders;
  fs?: ListItemsFileSystem;
  git?: GitRepositoryService;
};

export type ListedItem = { summary: ItemSummary; revision: string };

export type ListedEntry = { entry: DiscoveryEntry; hidden?: ItemSummary["hidden"] };

/** Paths to the IDs in the active identity records, with whether each is a Page's record. */
export type RecordIds = Map<string, { id: string; page: boolean }>;

/** Folders' paths to whether each is a Collection, so a listing or a search reads each once. */
export type CollectionFolders = Map<string, Promise<boolean>>;

/**
 * A folder counts as a Collection only if its `page.md` is a readable regular file
 * with `collection:` under `nido:`. Return false on read errors so one unreadable
 * `page.md` never prevents searching, listing, or opening files beside it.
 */
export function isCollectionFolder(
  root: string,
  folder: string,
  fs: ListItemsFileSystem,
  headCache: PageHeadCache | undefined,
  known: CollectionFolders,
): Promise<boolean> {
  const seen = known.get(folder);
  if (seen) return seen;
  const read = (async () => {
    const pagePath = join(root, folder, "page.md");
    const details = await fs.describe(pagePath);
    if (details?.kind !== "file") return false;
    return (await readPageHead(pagePath, details, fs, headCache)).collectionLayout !== null;
  })().catch(() => false);
  known.set(folder, read);
  return read;
}

/**
 * Reads one item's details and, for a page, its head. A one-file page also reads whether its
 * folder is a Collection, which gives it a title. Null when the item went away after the folder
 * was read. With `keepLocked`, a permission error leaves the page in the list without
 * the title or ID from its frontmatter.
 */
export async function listedItem(
  root: string,
  { entry, hidden }: ListedEntry,
  ids: RecordIds,
  fs: ListItemsFileSystem,
  headCache: PageHeadCache | undefined,
  idMap?: IdMap,
  collectionFolders: CollectionFolders = new Map(),
  { keepLocked = false }: { keepLocked?: boolean } = {},
): Promise<ListedItem | null> {
  const details = await fs.describe(join(root, entry.path));
  if (!details) return null;
  let revision = detailsRevision(details);
  let head: PageHead | undefined;
  if ("kind" in entry && entry.kind === "page") {
    const pagePath = join(root, entry.pagePath);
    const pageDetails =
      entry.representation === "page-container" ? await fs.describe(pagePath) : details;
    if (!pageDetails) return null;
    // A Page folder's revision changes when its page.md does.
    if (pageDetails !== details) revision += `|${detailsRevision(pageDetails)}`;
    head = await readPageHead(pagePath, pageDetails, fs, headCache).catch((error: unknown) => {
      if (keepLocked && isPermissionError(error)) return headFrom("", true);
      throw error;
    });
  }
  const inCollection =
    "kind" in entry &&
    entry.kind === "page" &&
    entry.representation === "standalone-markdown" &&
    (await isCollectionFolder(root, posix.dirname(entry.path), fs, headCache, collectionFolders));
  // A Page's record is for a Page only, and any other record for anything else.
  const record = ids.get(entry.path);
  const recordId = record && record.page === (head !== undefined) ? record.id : undefined;
  const summary = itemSummary({ entry, details, head, inCollection, recordId, hidden, idMap });
  return { summary, revision };
}

/** Paths to IDs, from the active records in `.nido/content/`. */
export async function recordIds(root: string, fs: ListItemsFileSystem): Promise<RecordIds> {
  return new Map(
    (await loadIdentityRecords(root, fs))
      .filter((record) => record.status === "active")
      .map((record) => [record.path, { id: record.id, page: record.kind === "page" }]),
  );
}

/**
 * Lists the folder and the items the hidden-file rules show, without writing. Marks repositories
 * by their `.git` alone and asks Git only for ignored paths. A folder inside `.nido` or `.git` is
 * listed only when `includeSystem` or `includeRepositoryInternal` opens it, and its items keep the
 * path form, so every `id` is null.
 */
export async function listItems(
  nestRoot: string,
  path: string,
  options: ListItemsOptions = {},
): Promise<ItemListing> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);

  const parentEntry = await inspectContent(root, path, { fs, isRepositoryRoot });
  const internal = isInternal(parentEntry.path);
  if (internal && !opensInternal(parentEntry.path, options)) {
    throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
  }
  const isFolder =
    "kind" in parentEntry &&
    (parentEntry.kind === "container" ||
      (parentEntry.kind === "page" && parentEntry.representation === "page-container"));
  if (!isFolder) {
    throw new ContentInspectError("not-traversable", `Content path is not a folder: "${path}"`);
  }

  const ids: RecordIds = internal ? new Map() : await recordIds(root, fs);
  const { headCache } = options;
  const idMap = internal ? undefined : options.idMap;
  // Inside `.nido` and `.git`, items keep the path form.
  const collectionFolders: CollectionFolders = new Map();
  const listedAt = async (entry: ListedEntry, from: ListItemsFileSystem) => {
    const item = await listedItem(root, entry, ids, from, headCache, idMap, collectionFolders, {
      keepLocked: true,
    });
    if (!item || !internal) return item;
    return { ...item, summary: { ...item.summary, id: null } };
  };
  const parent = await listedAt({ entry: parentEntry }, fs);
  if (!parent) {
    throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
  }
  const { pagesOnly } = options;
  const { entries: listed, hiddenCount } = await readFolder(
    root,
    path,
    {
      fs,
      isRepositoryRoot,
      hidden: options.hidden,
      includeSystem: options.includeSystem,
      includeRepositoryInternal: options.includeRepositoryInternal,
      git: options.git,
    },
    listedAt,
    pagesOnly && ((entryPath) => pagesOnly.has(entryPath)),
  );

  const revision = createHash("sha256");
  for (const item of [parent, ...listed]) {
    // The ID too, so a new identity record changes the revision.
    revision.update(`${item.summary.path}\t${item.revision}\t${item.summary.id ?? ""}\n`);
  }
  return {
    parent: parent.summary,
    items: sortItems(
      listed.map((item) => item.summary),
      options.sortOrder ?? DEFAULT_SORT_ORDER,
    ),
    hiddenCount,
    revision: revision.digest("hex"),
  };
}
