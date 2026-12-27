import { posix, resolve } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { NestCatalog } from "./catalog-items.js";
import type { CatalogEntry } from "./catalog-types.js";
import { pathAndAncestors } from "./hidden-rules.js";
import { isCollectionFolder, type CollectionFolders, type ListItemsFileSystem } from "./listing.js";
import type { PageHeadCache } from "./page-head-cache.js";

/**
 * Includes page folders, the one-file items of Collections, and their ancestors. Rebuild the set
 * whenever the catalog changes.
 */
export type PageFolders = ReadonlySet<string>;

export type PageFoldersOptions = {
  fs?: ListItemsFileSystem;
  /** Parsed page heads kept between reads, as listings keep them. */
  headCache?: PageHeadCache;
};

/**
 * The catalog omits storage form, so infer it from the extension. This misses Page folders named
 * like `notes.md`.
 */
export function isNidoPage(entry: CatalogEntry): boolean {
  return entry.kind === "page" && posix.extname(entry.path).toLowerCase() !== ".md";
}

/**
 * Uses the catalog, and the head of each page folder with Markdown files right inside it, the
 * Nest's top folder included, which says whether it is a Collection: its Markdown files are then
 * its items, and pages too. Listings apply hidden rules afterward. Trash and internal paths are
 * already excluded.
 */
export async function pageFolders(
  nestRoot: string,
  catalog: NestCatalog,
  options: PageFoldersOptions = {},
): Promise<PageFolders> {
  const paths = new Set<string>();
  const markdown: string[] = [];
  for (const entry of catalog.entries) {
    if (isNidoPage(entry)) {
      for (const path of pathAndAncestors(entry.path.split("/"))) paths.add(path);
    } else if (entry.kind === "page") {
      markdown.push(entry.path);
    }
  }
  const root = resolve(nestRoot);
  const fs = options.fs ?? nodeFileSystem;
  const known: CollectionFolders = new Map();
  for (const path of markdown) {
    const folder = posix.dirname(path);
    // Only a page folder or the Nest's top folder can be a Collection; the files right inside it
    // are its items.
    if (folder !== "." && !paths.has(folder)) continue;
    if (await isCollectionFolder(root, folder, fs, options.headCache, known)) paths.add(path);
  }
  return paths;
}
