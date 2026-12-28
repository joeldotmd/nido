import type { PageTitleAnswer } from "@nido/core/content-contract";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiSendLabelled } from "./api-client";
import { isPageTitleAnswer } from "./api-guards";
import { markRead, onPathRefused } from "./readings";
import { contentKeys, nestPath } from "./content-queries";

/**
 * Don't retry a title save automatically. The first request may already have moved the folder.
 * Refresh Nest lists and items read by ID so tabs, addresses, and breadcrumbs follow the new path.
 */
export function useSavePageTitle(nestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // Include the page’s reading so the API can follow a rename from an earlier save.
    mutationFn: async ({
      path,
      seen,
      title,
    }: {
      path: string;
      seen: string | null;
      title: string;
    }): Promise<PageTitleAnswer> => {
      const { body: answer, label } = await apiSendLabelled(
        "POST",
        nestPath(nestId, "/items/title"),
        { path, ...(seen === null ? {} : { seen }), title },
        isPageTitleAnswer,
      );
      return markRead(answer, label);
    },
    // Let the next title save start as soon as the API responds. Refresh lists and items in the
    // background.
    onSuccess: () => refreshAfterMove(queryClient, nestId),
  });
}

/**
 * Cancel pending requests even for closed views. Otherwise, a late response can put paths from
 * before the move back in the cache.
 */
export function refreshAfterMove(queryClient: QueryClient, nestId: string) {
  for (const queryKey of [contentKeys.nest(nestId), ["item"]]) {
    void queryClient.cancelQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Refresh the affected Nest’s lists when the API rejects a path. */
export function refreshWhenRefused(queryClient: QueryClient): () => void {
  return onPathRefused((nestId) => refreshAfterMove(queryClient, nestId));
}
