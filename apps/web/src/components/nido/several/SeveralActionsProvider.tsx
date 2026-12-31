import type { ItemSummary } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { parentPath } from "@/lib/nest-path";
import { useMoveActions } from "../move/move-actions";
import { MoveNameTakenDialog } from "../move/MoveNameTakenDialog";
import { useAfterPress } from "../move/use-after-press";
import { useDeleteActions } from "../trash/DeleteProvider";
import { useTrashActions } from "../trash/MoveToTrashProvider";
import { useWorkspace } from "../workspace-context";
import { outermost } from "./outermost";
import { moveSeveral, trashSeveral } from "./run-several";
import { SeveralActionsContext, type SeveralActions } from "./several-actions";
import { useSeveralQuestion } from "./several-questions";
import { SeveralMoveDialog } from "./SeveralMoveDialog";

/** Keep the selection and focus target until the Move dialog finishes closing. */
type Moving = {
  key: number;
  items: readonly ItemSummary[];
  returnFocus: HTMLElement | null;
  open: boolean;
};

/** Provide actions for selected items and handle both the Move dialog and any name conflicts. */
export function SeveralActionsProvider({ children }: { children: ReactNode }) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const moves = useMoveActions();
  const trash = useTrashActions();
  const deletes = useDeleteActions();
  const [moving, setMoving] = useState<Moving | null>(null);
  const question = useAfterPress(useSeveralQuestion(nest.id));

  const actions = useMemo<SeveralActions | null>(() => {
    if (!moves || !trash || !deletes) return null;
    return {
      move: (selected, returnFocus) => {
        const items = outermost(selected);
        const [first] = items;
        if (!first) return;
        if (items.length === 1) moves.move(first, returnFocus);
        else {
          setMoving((last) => ({ key: (last?.key ?? 0) + 1, items, returnFocus, open: true }));
        }
      },
      moveToTrash: (selected) => {
        const items = outermost(selected);
        const [first] = items;
        if (!first) return;
        if (items.length === 1) trash.moveToTrash(first);
        else void trashSeveral(client, nest, items);
      },
      deleteItems: (selected, returnFocus) => {
        const items = outermost(selected);
        const [first] = items;
        if (!first) return;
        if (items.length === 1) deletes.deleteItem(first, returnFocus);
        else deletes.deleteItems(items, returnFocus);
      },
    };
  }, [client, deletes, moves, nest, trash]);

  return (
    <SeveralActionsContext value={actions}>
      {children}
      {moving ? (
        <SeveralMoveDialog
          key={moving.key}
          items={moving.items}
          open={moving.open}
          returnFocus={moving.returnFocus}
          onOpenChange={(open) => setMoving((shown) => shown && { ...shown, open })}
          onMove={(folder) => {
            // Items already in the folder stay where they are.
            const others = moving.items.filter((item) => parentPath(item.path) !== folder.path);
            void moveSeveral(client, nest, others, folder, moving.returnFocus);
          }}
          onClosed={() => setMoving((shown) => (shown?.key === moving.key ? null : shown))}
        />
      ) : null}
      <MoveNameTakenDialog
        question={question}
        onAnswer={(choice, forOthers) =>
          question?.answer(choice === null ? null : { choice, forOthers })
        }
      />
    </SeveralActionsContext>
  );
}
