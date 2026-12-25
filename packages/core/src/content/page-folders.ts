import { posix } from "node:path";
import type { NestCatalog } from "./catalog-items.js";
import type { CatalogEntry } from "./catalog-types.js";
import { pathAndAncestors } from "./hidden-rules.js";

/** Includes Page folders and their ancestors. Rebuild the set whenever the catalog changes. */
export type PageFolders = ReadonlySet<string>;

/**
 * The catalog omits storage form, so infer it from the extension. This misses Page folders named
 * like `notes.md`.
 */
export function isNidoPage(entry: CatalogEntry): boolean {
  return entry.kind === "page" && posix.extname(entry.path).toLowerCase() !== ".md";
}

/**
 * Uses only the catalog. Listings apply hidden rules afterward. Trash and internal paths are
 * already excluded.
 */
export function pageFolders(catalog: NestCatalog): PageFolders {
  const paths = new Set<string>();
  for (const entry of catalog.entries) {
    if (isNidoPage(entry)) {
      for (const path of pathAndAncestors(entry.path.split("/"))) paths.add(path);
    }
  }
  return paths;
}
