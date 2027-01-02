import type { ItemSummary } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { besideItem, NEST_TOP, seenPath } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import { queueRun, runEnds } from "../move/move-runs";
import { outermost } from "../several/outermost";
import { moveSeveral } from "../several/run-several";
import { useWorkspace } from "../workspace-context";
import type { SidebarList } from "./item-drags";

/** A drop on a folder that can accept the items. */
export type ItemDrop = {
  /** The item the user pressed, with its source list reading when the drag started. */
  item: ItemSummary;
  /** All items in the drag, including the one the user pressed. */
  items: readonly ItemSummary[];
  /** The destination folder and its list reading when the user drops the item. */
  folder: ItemSummary;
  /** The sidebar list that shows where the items landed. */
  list: SidebarList;
  /** Whether the pressed row had focus when the drag started. */
  focused: boolean;
  /** Copy the items instead of moving them. */
  copy: boolean;
};

/** Call `onLanded` with the new paths if the Nest is still open when the moves or copies finish. */
export type MoveDropped = (drop: ItemDrop, onLanded: (paths: readonly string[]) => void) => void;

/**
 * Queue drops alongside moves from the Move dialog so both respect earlier changes in the same
 * Nest. Run copies one at a time so the second copy sees the name the first one took. Show one
 * message for the group so the user can undo all completed changes at once.
 */
export function useMoveDropped(): MoveDropped {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  return useCallback(
    ({ item, items, folder, list, focused, copy }, onLanded) => {
      const at = folder.path === "." ? NEST_TOP : seenPath(folder);
      // Skip items already in the destination when moving. When copying, give those items numbered
      // names.
      const going = outermost(items).filter(({ path }) => copy || parentPath(path) !== folder.path);
      const [only] = going;
      if (!only) return;
      if (going.length === 1) {
        queueRun(nest.id, nest.displayName, {
          item: only,
          to: { folder: besideItem(only, at), name: only.name },
          rename: false,
          copy,
          dropped: { list, focused, onLanded: (path) => onLanded([path]) },
        });
        return;
      }
      void moveSeveral(client, nest, going, at, null, copy).then((landed) => {
        const paths = [...landed.values()];
        const shown = landed.get(item.path) ?? paths[0];
        if (shown === undefined) return;
        runEnds(nest.id)?.onDropped({ list, focused, onLanded: () => onLanded(paths) }, shown);
      });
    },
    [client, nest],
  );
}
