import type { NewItem } from "@nido/core/content-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiSendLabelled } from "./api-client";
import { isCreatedItem } from "./api-guards";
import { contentKeys, nestPath } from "./content-queries";
import { readAgain } from "./read-again";
import { markRead, seenField, withFreshPaths, type SeenPath } from "./readings";

/** A new item and its destination folder, including the reading that came with the folder path. */
export type NewItemIn = Omit<NewItem, "folder"> & { folder: SeenPath };

/**
 * Not retried, because each request makes an item of its own. The Nest's lists are read again once
 * it's made.
 */
export function useCreateItem(nestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // Send the destination folder’s reading and keep the new item’s own reading from the response.
    // If the API rejects the path, refresh the folder for the next attempt.
    mutationFn: ({ folder, ...item }: NewItemIn) =>
      withFreshPaths(nestId, [folder], readAgain, async ([into]) => {
        const { body, label } = await apiSendLabelled(
          "POST",
          nestPath(nestId, "/items/create"),
          { ...item, folder: into!.path, ...seenField(into!, "folderSeen") },
          isCreatedItem,
        );
        return markRead(body, label);
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: contentKeys.nest(nestId) }),
  });
}
