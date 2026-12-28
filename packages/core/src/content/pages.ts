import { basename } from "node:path";
import {
  classifyCatalogEntries,
  readNestCatalog,
  summarizeCatalogEntries,
  type CatalogItemsOptions,
} from "./catalog-items.js";
import type { ItemSummary, PageGroup, PageSortOrder } from "./content-contract.js";
import { pathAndAncestors } from "./hidden-rules.js";
import { compareByOrder, compareNames, DEFAULT_PAGE_SORT_ORDER, sortItems } from "./item-sort.js";
import type { PageFolders } from "./page-folders.js";

export type ListPagesOptions = CatalogItemsOptions & {
  /** `pages.sortOrder`. */
  sortOrder?: PageSortOrder;
  /** The Nest's name (`nestDisplayName`), the Nest top's heading; without it, its folder's name. */
  nestName?: string;
  /** Pages only: lists just the Nido Pages, from `pageFolders()` for the same catalog. */
  pagesOnly?: PageFolders;
};

/** `a/b/c` gives `a` and `a/b`. */
export function ancestorPaths(path: string): string[] {
  return pathAndAncestors(path.split("/")).slice(0, -1);
}

/** Adds `value` to the list at `key`. */
export function addTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The folders above a Page's top Page ancestor group it. */
export function groupPathOf(path: string, pagePaths: Set<string>): string {
  const ancestors = ancestorPaths(path);
  const topPage = ancestors.findIndex((ancestor) => pagePaths.has(ancestor));
  return (topPage >= 0 ? ancestors[topPage - 1] : ancestors.at(-1)) ?? ".";
}

/** A group's heading: its folder's real path, or the Nest's name for the Nest top. */
export function groupName(groupPath: string, nestName: string): string {
  return groupPath === "." ? nestName : groupPath;
}

/** Reverse sibling order only. The Nest root and each parent still precede their descendants. */
export function compareGroupPaths(
  a: string,
  b: string,
  direction: PageSortOrder["direction"] = "ascending",
): number {
  const sign = direction === "ascending" ? 1 : -1;
  const left = a === "." ? [] : a.split("/");
  const right = b === "." ? [] : b.split("/");
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = compareNames(left[index]!, right[index]!);
    if (order !== 0) return sign * order;
  }
  return left.length - right.length;
}

/** Page folders and files share a kind. Sort by name for Kind so descending order still works. */
const pageItemOrder = (order: PageSortOrder) => ({
  by: order.by === "kind" ? ("name" as const) : order.by,
  direction: order.direction,
  folders: "mixed" as const,
});

/** Name and kind use folder names. Date and size use each group's first visible Page. */
function orderGroups(groups: Map<string, ItemSummary[]>, order: PageSortOrder): string[] {
  const paths = [...groups.keys()];
  if (order.by === "name" || order.by === "kind") {
    return paths.sort((a, b) => compareGroupPaths(a, b, order.direction));
  }
  // Groups whose first Pages tie (a Page folder has no size) keep their folders' order.
  const compare = compareByOrder(pageItemOrder(order));
  return paths.sort(
    (a, b) =>
      compare(groups.get(a)![0]!, groups.get(b)![0]!) || compareGroupPaths(a, b, order.direction),
  );
}

/**
 * The group's Pages in tree order: siblings by `sortOrder`, each followed by the Pages inside it.
 */
function treeOrder(pages: ItemSummary[], sortOrder: PageSortOrder): ItemSummary[] {
  const paths = new Set(pages.map((page) => page.path));
  const children = new Map<string | null, ItemSummary[]>();
  for (const page of pages) {
    const parent = ancestorPaths(page.path).findLast((ancestor) => paths.has(ancestor)) ?? null;
    addTo(children, parent, page);
  }
  const ordered: ItemSummary[] = [];
  const visit = (parent: string | null) => {
    for (const page of sortItems(children.get(parent) ?? [], pageItemOrder(sortOrder))) {
      ordered.push(page);
      visit(page.path);
    }
  };
  visit(null);
  return ordered;
}

/**
 * The groups and the Pages in each follow `pages.sortOrder`. Pages the hidden-file rules hide are
 * left out unless the peek is on. Never writes.
 */
export async function listPagesByFolder(
  nestRoot: string,
  options: ListPagesOptions = {},
): Promise<PageGroup[]> {
  const catalog = options.catalog ?? (await readNestCatalog(nestRoot, options.fs));
  const { pagesOnly } = options;
  const pages = catalog.entries.filter(
    (entry) => entry.kind === "page" && (!pagesOnly || pagesOnly.has(entry.path)),
  );
  const shown = (await classifyCatalogEntries(nestRoot, catalog, pages, options)).filter(
    (item) => item.show,
  );
  // An unreadable page can appear as a plain folder, so exclude it from the page list.
  const summaries = (await summarizeCatalogEntries(nestRoot, shown, options)).filter(
    (item) => item.kind === "page",
  );

  const pagePaths = new Set(pages.map((entry) => entry.path));
  const groups = new Map<string, ItemSummary[]>();
  for (const page of summaries) {
    addTo(groups, groupPathOf(page.path, pagePaths), page);
  }
  const sortOrder = options.sortOrder ?? DEFAULT_PAGE_SORT_ORDER;
  // A Nest at a drive's root has no folder name; its path stands in.
  const nestName = options.nestName ?? (basename(nestRoot) || nestRoot);
  // Each group's Pages first, so a group is placed by the Page it shows first.
  const ordered = new Map(
    [...groups].map(([groupPath, pages]) => [groupPath, treeOrder(pages, sortOrder)]),
  );
  return orderGroups(ordered, sortOrder).map((groupPath) => ({
    groupPath,
    groupName: groupName(groupPath, nestName),
    pages: ordered.get(groupPath)!,
  }));
}
