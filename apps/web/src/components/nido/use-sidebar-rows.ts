import type { ItemListing, ItemSummary } from "@nido/core/content-contract";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { folderQuery } from "@/api/content-queries";
import { ancestorPaths } from "./item-labels";
import { useShowHidden } from "./use-show-hidden";

/** One row of the Explorer tree, in the order it shows. */
export type SidebarRow =
  | {
      type: "item";
      item: ItemSummary;
      depth: number;
      open: boolean;
      /** The item's place among its siblings, from 1, and their count. */
      position: number;
      setSize: number;
    }
  /** An open folder whose listing is loading, failed, or is empty. */
  | { type: "loading" | "empty"; path: string; depth: number }
  | { type: "error"; path: string; depth: number; error: unknown; retry(): void };

/**
 * The Explorer tree as flat rows, in Core's order. With `foldersOnly`, only what can hold items
 * shows, and a folder with none inside shows nothing; `singleFilePages` adds the pages that are one
 * file. With `pagesOnly`, the listings hold only the Nido Pages and the folders with one somewhere
 * below.
 */
export function useSidebarRows(
  nestId: string,
  openPaths: Set<string>,
  {
    foldersOnly = false,
    singleFilePages = false,
    pagesOnly = false,
  }: { foldersOnly?: boolean; singleFilePages?: boolean; pagesOnly?: boolean } = {},
) {
  const [showHidden] = useShowHidden();
  // An open folder shows when every folder above it is open too.
  const shownPaths = [
    ".",
    ...[...openPaths].filter((path) => ancestorPaths(path).every((above) => openPaths.has(above))),
  ];
  const listings = useQueries({
    queries: shownPaths.map((path) => folderQuery(nestId, path, { showHidden, pagesOnly })),
  });
  const listingByPath = new Map(shownPaths.map((path, index) => [path, listings[index]]));

  const rows: SidebarRow[] = [];
  const addRows = (path: string, depth: number) => {
    const listing: UseQueryResult<ItemListing> | undefined = listingByPath.get(path);
    if (!listing || listing.isPending) return rows.push({ type: "loading", path, depth });
    if (listing.isError) {
      const retry = () => void listing.refetch();
      return rows.push({ type: "error", path, depth, error: listing.error, retry });
    }
    const items = foldersOnly
      ? listing.data.items.filter(
          (item) => item.canContain || (singleFilePages && item.kind === "page"),
        )
      : listing.data.items;
    if (items.length === 0) {
      if (!foldersOnly) rows.push({ type: "empty", path, depth });
      return;
    }
    items.forEach((item, index) => {
      const open = item.canContain && openPaths.has(item.path);
      rows.push({ type: "item", item, depth, open, position: index + 1, setSize: items.length });
      if (open) addRows(item.path, depth + 1);
    });
  };
  addRows(".", 0);
  return rows;
}
