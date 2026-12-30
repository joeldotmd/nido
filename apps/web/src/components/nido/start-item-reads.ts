import type { ItemSummary } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { collectionViewQuery, localDay } from "@/api/collection-queries";
import {
  folderQuery,
  itemByIdQuery,
  itemTextQuery,
  pageDocumentQuery,
} from "@/api/content-queries";
import { sourcePath } from "./item-labels";
import { useTrashedPlace } from "./trash/trashed-place";
import { useShowHidden } from "./use-show-hidden";
import { useWorkspace } from "./workspace-context";

/**
 * Starts the reads an item's page makes, for an item opened from a row that has its summary, so
 * they don't wait for its lookup by ID and then for the page to draw: the lookup, and its first
 * mode's content, a folder's listing, a Page's document or a file's text. The page reads the same
 * queries and finds them in memory or on their way. If the item moved since its row was drawn,
 * the read at its old path goes unused, as the lookup decides what shows.
 */
export function useStartItemReads(): (item: ItemSummary) => void {
  const queryClient = useQueryClient();
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const trashed = useTrashedPlace();
  return useCallback(
    (item: ItemSummary) => {
      // An item without an ID gets one before it opens, which can write to its file, and an item
      // in the trash is read from its entry: their pages start their own reads.
      if (item.id === null || trashed !== null) return;
      void queryClient.prefetchQuery(itemByIdQuery(item.id));
      // An open from a row goes to the item's address without `?mode=`: its first mode.
      const mode = item.modes[0];
      if (mode === "contents") {
        void queryClient.prefetchQuery(folderQuery(nest.id, item.path, { showHidden }));
      } else if (mode === "page" || mode === "collection") {
        // A Collection shows its page's text above its views.
        const document = pageDocumentQuery(queryClient, nest.id, item.path, { id: item.id });
        void queryClient.prefetchQuery(document);
        if (mode === "collection") {
          const asked = { view: null, today: localDay(new Date()) };
          const view = collectionViewQuery(nest.id, item.path, asked, { id: item.id });
          void queryClient.prefetchQuery(view);
        }
      } else if (mode === "source") {
        void queryClient.prefetchQuery(itemTextQuery(nest.id, sourcePath(item)));
      }
    },
    [queryClient, nest.id, showHidden, trashed],
  );
}
