import type { ItemListing, ItemSummary } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { contentKeys } from "@/api/content-queries";
import { cachedSummary, knownItem, type ItemAddress, type KnownItem } from "./known-item";
import { useShowHidden } from "./use-show-hidden";
import { useWorkspace } from "./workspace-context";

/**
 * Best source first: `summary` when the page already has it, then the cache, the open tab and the
 * address. Memory is read once per item: it's only for placeholders, and the item itself replaces
 * it.
 */
export function useKnownItem(address: ItemAddress, summary: ItemSummary | null): KnownItem {
  const { nest, tabFor } = useWorkspace();
  const [showHidden] = useShowHidden();
  const queryClient = useQueryClient();
  const { id, kind, title, path } = address;
  return useMemo(() => {
    const at = { id, kind, title, path };
    const cached =
      summary ??
      cachedSummary(queryClient.getQueriesData({ queryKey: contentKeys.nest(nest.id) }), at);
    const key = id ?? path;
    return knownItem({
      address: at,
      cached,
      tab: key === undefined ? null : tabFor(key),
      listingAt: (folder) =>
        queryClient.getQueryData<ItemListing>(
          contentKeys.folder(nest.id, folder, { showHidden }),
        ) ?? null,
    });
  }, [queryClient, nest.id, tabFor, showHidden, summary, id, kind, title, path]);
}
