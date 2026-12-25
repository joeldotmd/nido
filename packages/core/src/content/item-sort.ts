import type { ItemSummary, PageSortOrder, SortOrder } from "./content-contract.js";
import { fileExtension } from "./media-types.js";

export const DEFAULT_SORT_ORDER: SortOrder = {
  by: "name",
  direction: "ascending",
  folders: "first",
};

export const DEFAULT_PAGE_SORT_ORDER: PageSortOrder = { by: "name", direction: "ascending" };

type SortableItem = Pick<
  ItemSummary,
  "kind" | "name" | "modifiedAt" | "createdAt" | "size" | "pageRepresentation"
>;

// Natural order, so `file2` comes before `file10`, ignoring case and accents.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Natural order, with ties broken by the plain name so the order is stable. */
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Page folders count as folders, so they sort with plain folders. */
function isFolder(item: SortableItem): boolean {
  return item.kind === "container" || item.pageRepresentation === "page-container";
}

const FILE_RANK = 2;

function kindRank(item: SortableItem): number {
  if (item.kind === "page") return 0;
  if (item.kind === "container") return 1;
  return FILE_RANK;
}

/** The value `by` sorts on, or null when the item has none. */
function sortValue(item: SortableItem, by: SortOrder["by"]): string | number | null {
  if (by === "modified") return item.modifiedAt;
  if (by === "created") return item.createdAt;
  if (by === "size") return item.size;
  return null;
}

/** Compares on the chosen key only; 0 when it can't tell the items apart. */
function compareKey(a: SortableItem, b: SortableItem, by: SortOrder["by"]): number {
  if (by === "name") return compareNames(a.name, b.name);
  if (by === "kind") {
    const rank = kindRank(a) - kindRank(b);
    if (rank !== 0 || kindRank(a) !== FILE_RANK) return rank;
    return compareNames(fileExtension(a.name), fileExtension(b.name));
  }
  const left = sortValue(a, by);
  const right = sortValue(b, by);
  if (left === null || right === null) return 0;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Items without the chosen value (no birthtime, or a folder's size) go last in both directions. */
function compareMissing(a: SortableItem, b: SortableItem, by: SortOrder["by"]): number {
  if (by !== "created" && by !== "size") return 0;
  const aMissing = sortValue(a, by) === null;
  const bMissing = sortValue(b, by) === null;
  return aMissing === bMissing ? 0 : aMissing ? 1 : -1;
}

function compareFolders(a: SortableItem, b: SortableItem, folders: SortOrder["folders"]): number {
  if (folders === "mixed" || isFolder(a) === isFolder(b)) return 0;
  const folderFirst = isFolder(a) ? -1 : 1;
  return folders === "first" ? folderFirst : -folderFirst;
}

/**
 * Sorts a copy. Direction affects only the chosen key. Folder grouping, missing values last, and
 * name tie-breaking stay fixed.
 */
export function sortItems<T extends SortableItem>(items: T[], order: SortOrder): T[] {
  const compare = compareByOrder(order);
  return [...items].sort((a, b) => compare(a, b) || compareNames(a.name, b.name));
}

/** Returns zero on ties so callers can supply their own tie-breaker. */
export function compareByOrder(order: SortOrder) {
  const sign = order.direction === "ascending" ? 1 : -1;
  return (a: SortableItem, b: SortableItem): number =>
    compareFolders(a, b, order.folders) ||
    compareMissing(a, b, order.by) ||
    sign * compareKey(a, b, order.by);
}
