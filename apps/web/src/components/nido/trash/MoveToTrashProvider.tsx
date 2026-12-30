import type { ItemSummary } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { toast } from "@nido/ui";
import { apiSend } from "@/api/api-client";
import { isTrashed } from "@/api/api-guards";
import { contentKeys, nestPath } from "@/api/content-queries";
import { readAgain } from "@/api/read-again";
import { seenField, seenPath, withFreshPaths } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import { MessageLines } from "../MessageLines";
import { useWorkspace } from "../workspace-context";
import { trashError } from "./trash-sentences";
import { showTrashed } from "./trash-toasts";
import { useRestore } from "./use-restore";

/** Move to trash, for an item's menus. */
export type TrashActions = { moveToTrash(item: ItemSummary): void };

export const TrashActionsContext = createContext<TrashActions | null>(null);

/** Null where items can't be moved, such as in the demo: Move to trash is left out. */
export const useTrashActions = () => useContext(TrashActionsContext);

/**
 * Gives the items under it Move to trash. It never asks first: the item goes at once, and a
 * message offers Undo for 10s. Undo restores it, asking when its name has been taken meanwhile. If
 * Core refuses to move the item to the trash, the error message stays visible until dismissed. The
 * item is read again, so a tab open on it shows the red bar.
 */
export function MoveToTrashProvider({ children }: { children: ReactNode }) {
  const { nest } = useWorkspace();
  const queryClient = useQueryClient();
  const { restore, dialog } = useRestore(nest.id);

  const moveToTrash = useCallback(
    async (item: ItemSummary) => {
      try {
        // Include the row’s reading so the API can follow moves of the item or any parent folder.
        const { entry } = await withFreshPaths(nest.id, [seenPath(item)], readAgain, ([at]) =>
          apiSend(
            "POST",
            nestPath(nest.id, "/trash"),
            { path: at!.path, ...seenField(at!) },
            isTrashed,
          ),
        );
        showTrashed(entry, () => void restore(entry));
        // A tab open on it reads it again, and shows it under the red bar.
        if (item.id)
          void queryClient.invalidateQueries({ queryKey: contentKeys.itemById(item.id) });
        void queryClient.invalidateQueries({
          queryKey: contentKeys.itemByPath(nest.id, item.path),
        });
      } catch (error) {
        toast.add({
          id: `trashed-${item.id ?? item.path}`,
          title: (
            <MessageLines message={trashError(error, item.path, { nestName: nest.displayName })} />
          ),
          description: undefined,
          // Core's reason stays until it's closed, as a failed restore's does.
          timeout: 0,
        });
      } finally {
        void queryClient.invalidateQueries({ queryKey: contentKeys.trash(nest.id), exact: true });
        void queryClient.invalidateQueries({
          queryKey: [...contentKeys.nest(nest.id), "folder", parentPath(item.path)],
        });
      }
    },
    [nest.displayName, nest.id, queryClient, restore],
  );

  const actions = useMemo<TrashActions>(
    () => ({ moveToTrash: (item) => void moveToTrash(item) }),
    [moveToTrash],
  );

  return (
    <TrashActionsContext value={actions}>
      {children}
      {dialog}
    </TrashActionsContext>
  );
}
