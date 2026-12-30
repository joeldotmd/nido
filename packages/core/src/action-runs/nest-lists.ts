import { readNestCatalog, type CatalogItemsOptions } from "../content/catalog-items.js";
import { pageFolders, type PageFolders } from "../content/page-folders.js";
import type { NestActionContext } from "./context.js";

type NestLists = Pick<CatalogItemsOptions, "hidden" | "catalog" | "headCache"> & {
  pagesOnly?: PageFolders;
};

// Reuse the same catalog for the page filter and the listing.
export async function nestLists(
  { nestRoot, hidden, keptLists }: NestActionContext,
  pagesOnly = false,
): Promise<NestLists> {
  if (keptLists) {
    const { headCache } = keptLists;
    const catalog = await keptLists.catalog();
    if (!pagesOnly) return { hidden, headCache, catalog };
    return { hidden, headCache, catalog, pagesOnly: await keptLists.pageFolders(catalog) };
  }
  if (!pagesOnly) return { hidden };
  const catalog = await readNestCatalog(nestRoot);
  return { hidden, catalog, pagesOnly: await pageFolders(nestRoot, catalog) };
}
