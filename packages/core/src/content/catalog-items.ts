import { posix, resolve } from "node:path";
import { ZodError } from "zod";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isInternalPath } from "../filesystem/nest-exclusions.js";
import type { CatalogScanFileSystem } from "./catalog-scan.js";
import { catalogIndexReadPath } from "./catalog-location.js";
import { loadCatalogIndex } from "./catalog-state.js";
import { readNestInParallel } from "./catalog-parallel-read.js";
import type { CatalogEntry } from "./catalog-types.js";
import type { ItemSummary } from "./content-contract.js";
import { gitIgnoreLookup } from "./git-ignore-lookup.js";
import {
  hasGitMarker,
  nodeGitRepositoryService,
  type GitRepositoryService,
} from "./git-repository.js";
import { classifyHidden, DEFAULT_HIDDEN_RULES, type HiddenRules } from "./hidden-rules.js";
import { inspectContent } from "./inspect.js";
import {
  listedItem,
  recordIds,
  type CollectionFolders,
  type ListItemsFileSystem,
} from "./listing.js";
import type { PageHeadCache } from "./page-head-cache.js";
import { ContentInspectError } from "./types.js";

export type CatalogItemsFileSystem = ListItemsFileSystem & CatalogScanFileSystem;

export type CatalogItemsOptions = {
  /** Which items to hide. Defaults to `DEFAULT_HIDDEN_RULES`. */
  hidden?: HiddenRules;
  /** Parsed Page heads kept between calls. Without one, every Page head is read. */
  headCache?: PageHeadCache;
  /** The Nest's items, when the caller already has them. Without it, the list reads the index or walks. */
  catalog?: NestCatalog;
  fs?: CatalogItemsFileSystem;
  git?: GitRepositoryService;
};

export type ClassifiedEntry = {
  entry: CatalogEntry;
  hidden: ItemSummary["hidden"];
  /** Nothing hides it, or the peek is on. */
  show: boolean;
};

export type NestCatalog = {
  /** The present items, without the Nest top and anything inside `.nido` or `.git`. */
  entries: CatalogEntry[];
  /** The Nest-relative folders that hold a `.git`. */
  repositories: string[];
  /** Nest-relative paths of folders whose contents couldn't be read. Only a disk scan reports them. */
  unreadable?: string[];
};

/** Whether `path` is inside `.nido` or `.git`. */
export function isInternal(path: string): boolean {
  return isInternalPath(path);
}

/** The catalog index, or null when it is missing or malformed: it is derived, so rebuildable. */
async function readableIndex(nestRoot: string, fs: CatalogItemsFileSystem) {
  try {
    return await loadCatalogIndex(nestRoot, fs);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof ZodError) return null;
    throw error;
  }
}

/**
 * Reads the index, or the Nest's folders when the index is unusable or `fresh` asks. That read can
 * reuse cached Page heads. The index may list items that have gone; they're dropped when
 * summarized.
 */
export async function readNestCatalog(
  nestRoot: string,
  fs: CatalogItemsFileSystem = nodeFileSystem,
  { fresh = false, headCache }: { fresh?: boolean; headCache?: PageHeadCache } = {},
): Promise<NestCatalog> {
  const index = fresh ? null : await readableIndex(nestRoot, fs);
  const { entries: all, unreadable } = index
    ? { entries: index.entries, unreadable: [] }
    : await readNestInParallel(nestRoot, fs, headCache);
  const present = all.filter((entry) => entry.status === "present");
  return {
    entries: present.filter((entry) => entry.path !== "." && !isInternal(entry.path)),
    repositories: present
      .filter((entry) => posix.basename(entry.path) === ".git")
      .map((entry) => posix.dirname(entry.path))
      .filter((path) => path !== "."),
    unreadable: unreadable.filter((path) => !isInternal(path)),
  };
}

/** How the rules show each entry, asking Git only about these entries. */
export async function classifyCatalogEntries(
  nestRoot: string,
  catalog: NestCatalog,
  entries: CatalogEntry[],
  options: Pick<CatalogItemsOptions, "hidden" | "git">,
): Promise<ClassifiedEntry[]> {
  const rules = options.hidden ?? DEFAULT_HIDDEN_RULES;
  const isIgnored = gitIgnoreLookup(
    resolve(nestRoot),
    catalog.repositories,
    options.git ?? nodeGitRepositoryService,
    () =>
      catalog.entries.some(
        ({ kind, path }) =>
          kind === "file" &&
          (path === ".gitignore" || path.endsWith("/.gitignore")) &&
          !catalog.repositories.some((repository) => path.startsWith(`${repository}/`)),
      ),
  );
  const classified: ClassifiedEntry[] = [];
  for (const entry of entries) {
    const gitIgnored = await isIgnored(entry.path);
    const { show, reason } = classifyHidden(entry.path, rules, {
      gitIgnored,
      implementation: false,
    });
    classified.push({ entry, hidden: { gitIgnored, revealedBy: reason }, show });
  }
  return classified;
}

/**
 * Return summaries in entry order. Skip items that have disappeared since the catalog was written.
 * Stop once `most` summaries pass `matches`.
 */
export async function summarizeCatalogEntries(
  nestRoot: string,
  entries: ClassifiedEntry[],
  options: Pick<CatalogItemsOptions, "headCache" | "fs">,
  {
    matches = () => true,
    most = Infinity,
  }: { matches?: (item: ItemSummary) => boolean; most?: number } = {},
): Promise<ItemSummary[]> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);
  const ids = await recordIds(root, fs);
  const collectionFolders: CollectionFolders = new Map();
  const summaries: ItemSummary[] = [];
  for (const { entry, hidden } of entries) {
    if (summaries.length >= most) break;
    let item;
    try {
      const discovered = await inspectContent(root, entry.path, {
        fs,
        isRepositoryRoot,
        unreadableAsFolder: true,
      });
      item = await listedItem(
        root,
        { entry: discovered, hidden },
        ids,
        fs,
        options.headCache,
        undefined,
        collectionFolders,
      );
    } catch (error) {
      if (error instanceof ContentInspectError || isPermissionError(error)) continue;
      throw error;
    }
    if (item && matches(item.summary)) summaries.push(item.summary);
  }
  return summaries;
}
