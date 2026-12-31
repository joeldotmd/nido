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
import { inLine } from "../move/change-line";
import { sayIfWaiting } from "../move/move-runs";
import { followShownNest } from "../undo/shown-nest";
import { useWorkspace } from "../workspace-context";
import { trashError } from "./trash-sentences";
import { useRestore, useRestoreForUndo } from "./use-restore";

/** Move to trash, for an item's menus. */
export type TrashActions = { moveToTrash(item: ItemSummary): void };

export const TrashActionsContext = createContext<TrashActions | null>(null);

/** Null where items can't be moved, such as in the demo: Move to trash is left out. */
export const useTrashActions = () => useContext(TrashActionsContext);

/** Reuse the waiting toast’s ID if the move fails. */
const failedToastId = (item: ItemSummary) => `trashed-${item.id ?? item.path}`;

/**
 * Move to trash waits for earlier changes in this window and Nest so it can follow an item to its
 * new path. It skips confirmation and offers Undo for 10s. If the original name is taken, Undo asks
 * how to restore the item. A recorded restore offers Redo. Errors stay visible until dismissed.
 * Refresh the item so any open tab shows the red bar.
 */
export function MoveToTrashProvider({ children }: { children: ReactNode }) {
  const { nest } = useWorkspace();
  const queryClient = useQueryClient();
  const { restore, offerUndo, dialog } = useRestore(nest.id);
  useRestoreForUndo(nest.id, restore);

  const moveToTrash = useCallback(
    async (item: ItemSummary, isShown: () => boolean) => {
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
        if (isShown()) offerUndo(entry);
        // A tab open on it reads it again, and shows it under the red bar.
        if (item.id)
          void queryClient.invalidateQueries({ queryKey: contentKeys.itemById(item.id) });
        void queryClient.invalidateQueries({
          queryKey: contentKeys.itemByPath(nest.id, item.path),
        });
      } catch (error) {
        if (!isShown()) return;
        toast.add({
          id: failedToastId(item),
          title: (
            <MessageLines message={trashError(error, item.path, { nestName: nest.displayName })} />
          ),
          description: undefined,
          // Core's reason stays until it's closed, as a failed restore's does.
          timeout: 0,
          actionProps: undefined,
        });
      } finally {
        void queryClient.invalidateQueries({ queryKey: contentKeys.trash(nest.id), exact: true });
        void queryClient.invalidateQueries({
          queryKey: [...contentKeys.nest(nest.id), "folder", parentPath(item.path)],
        });
      }
    },
    [nest.displayName, nest.id, queryClient, offerUndo],
  );

  const actions = useMemo<TrashActions>(
    () => ({
      moveToTrash: (item) => {
        const toastId = failedToastId(item);
        const turnCame = sayIfWaiting(nest.id, toastId);
        // Show the result only if the original Nest is still open.
        const shown = followShownNest(() => undefined);
        void inLine(nest.id, () => {
          turnCame();
          toast.close(toastId);
          return moveToTrash(item, shown.isShown).finally(shown.stop);
        });
      },
    }),
    [nest.id, moveToTrash],
  );

  return (
    <TrashActionsContext value={actions}>
      {children}
      {dialog}
    </TrashActionsContext>
  );
}
