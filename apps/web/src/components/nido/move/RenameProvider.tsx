import type { ItemSummary } from "@nido/core/content-contract";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError } from "@/api/api-client";
import { useMovePreview, useStartMove, type MoveIfTaken, type MoveTo } from "@/api/move-queries";
import { seenPath, seenWith } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import { showTrashed } from "../trash/trash-toasts";
import { useRestore } from "../trash/use-restore";
import { useShownNest } from "../undo/shown-nest";
import { useWorkspace } from "../workspace-context";
import {
  MoveActionsContext,
  RenamingContext,
  type MoveActions,
  type RenamePlace,
  type RenameState,
  type Renaming,
} from "./move-actions";
import {
  followRuns,
  forgetTaken,
  queueRun,
  SLOW_PREVIEW_MS,
  useTakenNames,
  type Dropped,
} from "./move-runs";
import { NAME_HAS_SLASH, previewError, requestError } from "./move-sentences";
import { movedHere } from "./moves-here";
import { MoveDialog } from "./MoveDialog";
import { MoveNameTakenDialog } from "./MoveNameTakenDialog";
import { closeChecking, showChecking } from "./rename-toasts";
import { useAfterPress } from "./use-after-press";

type Editing = {
  item: ItemSummary;
  place: RenamePlace;
  returnFocus: HTMLElement | null;
  error: string | null;
  busy: boolean;
};

/** A Move dialog, from its menu's press until it has finished closing. */
type Moving = { key: number; item: ItemSummary; returnFocus: HTMLElement | null; open: boolean };

/**
 * Gives the items under it Rename, which turns an item's name into a field where it's shown.
 * Pressing Enter or clicking away asks Core to check the new name, as a preview; a name it refuses
 * shows why under the field. Once the preview is ready the field closes and the rename runs. A
 * rename still running after a moment shows its progress in a toast, which says when it's done or
 * why it stopped.
 *
 * It gives them Move too, which opens a dialog to pick the item's folder and name. Pressing Move
 * closes it, and the move's toast says the rest: Core's check, the progress, and that it's done or
 * why it was refused or stopped. When the new place has an item with the same name, the move asks
 * first: Keep both, Replace or Cancel. After Replace, the item that was there is in the trash, and
 * a second message says so. Undo on the move message puts both items back. A rename into a taken
 * name stays refused.
 *
 * `MoveRuns` runs outside this provider so switching Nests doesn’t interrupt active or queued moves
 * and renames.
 */
export function RenameProvider({ children }: { children: ReactNode }) {
  const { nest } = useWorkspace();
  useShownNest(nest.id);
  const [editing, setEditingState] = useState<Editing | null>(null);
  // The latest editing state, for handlers called before the next render.
  const current = useRef<Editing | null>(null);
  const setEditing = (next: Editing | null) => {
    current.current = next;
    setEditingState(next);
  };
  const [moveId, setMoveId] = useState<string | null>(null);
  // Each name sent to Core; an answer for an earlier one is dropped.
  const attempt = useRef(0);
  // Keep the submitted name and folder in case the rename needs a fresh preview.
  const sentTo = useRef<MoveTo | null>(null);
  const nextDialog = useRef(0);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [follow, setFollow] = useState<RenameState["follow"]>(null);
  // The element to focus once the field has gone and it's shown again.
  const focusAfter = useRef<HTMLElement | null>(null);
  // Moves whose new name is taken, waiting in turn for their answer.
  const taken = useTakenNames(nest.id);
  const start = useStartMove(nest.id);
  const preview = useMovePreview(nest.id, moveId);
  const { offerUndo } = useRestore(nest.id);

  const close = useCallback(() => {
    const field = document.activeElement?.closest("[data-rename-field]");
    focusAfter.current = field ? (current.current?.returnFocus ?? null) : null;
    attempt.current++;
    setMoveId(null);
    setEditing(null);
  }, []);

  useLayoutEffect(() => {
    if (editing !== null || !focusAfter.current) return;
    if (focusAfter.current.isConnected) focusAfter.current.focus();
    focusAfter.current = null;
  }, [editing]);

  const update = (change: Partial<Editing>) => {
    if (current.current) setEditing({ ...current.current, ...change });
  };

  const actions = useMemo<MoveActions>(
    () => ({
      rename: (item, place, returnFocus) => {
        attempt.current++;
        setMoveId(null);
        setFollow(null);
        setEditing({ item, place, returnFocus, error: null, busy: false });
      },
      move: (item, returnFocus) =>
        setMoving({ key: nextDialog.current++, item, returnFocus, open: true }),
      movedHere: (from, to) => movedHere(nest.id, from, to),
    }),
    [nest.id],
  );

  const onRename = (name: string) => {
    const shown = current.current;
    if (!shown || shown.busy) return;
    if (name === "" || name === shown.item.name) return close();
    // A `/` would make the rename a move, so the name can't have one.
    if (name.includes("/")) return update({ error: NAME_HAS_SLASH });
    const folder = parentPath(shown.item.path);
    const sent = ++attempt.current;
    update({ error: null, busy: true });
    const to = { folder: seenWith(shown.item, folder), name };
    sentTo.current = to;
    start.mutate(
      { from: seenPath(shown.item), to },
      {
        onSuccess: ({ id }) => {
          if (attempt.current === sent) setMoveId(id);
        },
        onError: (error) => {
          if (attempt.current !== sent) return;
          update({
            busy: false,
            error: requestError(error, "rename")?.message ?? null,
          });
        },
      },
    );
  };

  // Core can take a while to check a big folder's links: after a while, a toast says so, until
  // Core answers or the field closes.
  const busy = editing?.busy ?? false;
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(showChecking, SLOW_PREVIEW_MS);
    return () => {
      clearTimeout(timer);
      closeChecking();
    };
  }, [busy]);

  // The preview's answer: refused, the field says why; ready, the field closes and it runs.
  const answer = moveId === null ? undefined : preview.data;
  const readError = moveId === null ? null : preview.error;
  useEffect(() => {
    const shown = current.current;
    if (!shown) return;
    if (readError) {
      // A read that can't reach the API waits for it: the page's notice says it's gone.
      if (readError instanceof ApiError && readError.kind === "unreachable") return;
      setMoveId(null);
      update({
        busy: false,
        error: requestError(readError, "rename")?.message ?? null,
      });
      return;
    }
    if (!answer || answer.state === "planning") return;
    if (answer.state === "ready" && sentTo.current) {
      queueRun(nest.id, nest.displayName, {
        item: shown.item,
        to: sentTo.current,
        rename: true,
        place: shown.place,
        id: answer.id,
      });
      close();
      return;
    }
    setMoveId(null);
    update({
      busy: false,
      error: previewError(answer, "rename", nest.displayName)?.message ?? null,
    });
  }, [answer, readError, close, nest.id, nest.displayName]);

  const question = useAfterPress(taken[0] ?? null);
  const answerTaken = (choice: MoveIfTaken | null) => {
    if (!question) return;
    forgetTaken(nest.id, question);
    // Keep the original folder reading so the API can find the destination if it moved while the
    // dialog was open. Core chooses the new name for Keep both.
    if (choice !== null) {
      const { path, seen } = question;
      const run = { ...question.run, ifTaken: choice, taken: { path, seen } };
      queueRun(nest.id, nest.displayName, run);
    }
  };

  useEffect(() => {
    const onDropped = ({ focused, list, onLanded }: Dropped, path: string) => {
      if (focused) setFollow({ path, place: list });
      onLanded(path);
    };
    return followRuns(nest.id, {
      onDone: (run, path) => {
        if (run.rename) setFollow({ path, place: run.place });
        else if (run.dropped) onDropped(run.dropped, path);
      },
      onDropped,
      // The item a Replace moved to trash: its own message, with Undo only if the move itself has
      // no Undo button. Undoing a completed move restores the replaced item too.
      onReplaced: (entry, withUndo) => (withUndo ? offerUndo : showTrashed)(entry),
    });
  }, [nest.id, offerUndo]);

  const renaming: Renaming | null = editing && {
    item: editing.item,
    place: editing.place,
    error: editing.error,
    busy: editing.busy,
    onRename,
    onCancel: close,
    onEdit: () => {
      if (current.current?.error) update({ error: null });
    },
  };
  const context: RenameState = { editing: renaming, follow };

  return (
    <MoveActionsContext value={actions}>
      <RenamingContext value={context}>{children}</RenamingContext>
      {moving ? (
        <MoveDialog
          key={moving.key}
          item={moving.item}
          open={moving.open}
          returnFocus={moving.returnFocus}
          onOpenChange={(open) =>
            setMoving((shown) => (shown?.key === moving.key ? { ...shown, open } : shown))
          }
          onMove={(to) =>
            queueRun(nest.id, nest.displayName, {
              item: moving.item,
              to,
              rename: false,
              returnFocus: moving.returnFocus,
            })
          }
          onClosed={() => setMoving((shown) => (shown?.key === moving.key ? null : shown))}
        />
      ) : null}
      <MoveNameTakenDialog
        question={
          question && {
            key: question.key,
            item: question.run.item,
            to: question.path,
            returnFocus: question.run.returnFocus,
          }
        }
        onAnswer={answerTaken}
      />
    </MoveActionsContext>
  );
}
