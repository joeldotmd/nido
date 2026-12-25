import {
  classifyCatalogEntries,
  readNestCatalog,
  summarizeCatalogEntries,
  type CatalogItemsOptions,
} from "./catalog-items.js";
import type { ProjectList, SortOrder } from "./content-contract.js";
import { sortItems } from "./item-sort.js";

// Projects are a flat list, so only the sort order's name rule applies.
const BY_NAME: SortOrder = { by: "name", direction: "ascending", folders: "mixed" };

/**
 * Reads only Page heads and sorts Projects by name. Projects the hidden-file rules hide go in
 * `hidden` unless the peek is on. Never writes.
 */
export async function listProjects(
  nestRoot: string,
  options: CatalogItemsOptions = {},
): Promise<ProjectList> {
  const catalog = options.catalog ?? (await readNestCatalog(nestRoot, options.fs));
  const pages = catalog.entries.filter((entry) => entry.kind === "page");
  const classified = await classifyCatalogEntries(nestRoot, catalog, pages, options);
  const hiddenPaths = new Set(
    classified.filter((item) => !item.show).map((item) => item.entry.path),
  );
  const projects = sortItems(
    (await summarizeCatalogEntries(nestRoot, classified, options)).filter(
      (item) => item.role === "project",
    ),
    BY_NAME,
  );
  return {
    items: projects.filter((item) => !hiddenPaths.has(item.path)),
    hidden: projects.filter((item) => hiddenPaths.has(item.path)),
  };
}
