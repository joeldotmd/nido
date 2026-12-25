import type { NewItem } from "@nido/core/content-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "./api-client";
import { isCreatedItem } from "./api-guards";
import { contentKeys, nestPath } from "./content-queries";

/**
 * Not retried, because each request makes an item of its own. The Nest's lists are read again once
 * it's made.
 */
export function useCreateItem(nestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (item: NewItem) =>
      apiSend("POST", nestPath(nestId, "/items/create"), item, isCreatedItem),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: contentKeys.nest(nestId) }),
  });
}
