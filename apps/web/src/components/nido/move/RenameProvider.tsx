import type { ItemSummary } from "@nido/core/content-contract";
import type { MovePreview, MoveReplaced } from "@nido/core/move-review";
import { useQueryClient } from "@tanstack/react-query";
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
import { contentKeys } from "@/api/content-queries";
import { useMovePreview, useRunMove, useStartMove, type MoveIfTaken } from "@/api/move-queries";
import { toast } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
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
  conflictError,
  failedError,
  interruptedError,
  joinErrors,
  NAME_HAS_SLASH,
  requestError,
  type MoveError,
} from "./move-sentences";
import { showTrashed } from "../trash/trash-toasts";
import { useRestore } from "../trash/use-restore";
import { MoveDialog } from "./MoveDialog";
import { MoveNameTakenDialog, type MoveNameTaken } from "./MoveNameTakenDialog";
import {
  closeChecking,
  renameToastId,
  showChecking,
  showMoved,
  showProgress,
  showRenamed,
  showStopped,
} from "./rename-toasts";

/** A rename or move Core is still checking after this long gets the toast that says why. */
export const SLOW_PREVIEW_MS = 5000;

/** A rename or move still running after this long shows its progress in a toast, in milliseconds. */
export const SLOW_RUN_MS = 1000;

type Editing = {
  item: ItemSummary;
  place: RenamePlace;
  returnFocus: HTMLElement | null;
  error: string | null;
  busy: boolean;
};

/**
 * A rename or move to run. A rename comes with its ready preview's `id`, checked in its field; a
 * move comes with none, and is checked as it starts. A move whose new name was taken comes back
 * with the owner's answer, `ifTaken`.
 */
type Run =
  | { key: number; item: ItemSummary; rename: true; place: RenamePlace; id: string }
  | {
      key: number;
      item: ItemSummary;
      rename: false;
      to: string;
      ifTaken?: MoveIfTaken;
      /** Where the Move dialog gave focus back, for the question when the name is taken. */
      returnFocus?: HTMLElement | null;
    };

/** A Move dialog, from its menu's press until it has finished closing. */
type Moving = { key: number; item: ItemSummary; returnFocus: HTMLElement | null; open: boolean };

/** A move run from this page, so the open item's own move toast can stay out of the way. */
type Moved = { from: string; to: string };

/** Whether going from `from` to `to` is what `run` did to the item it moved or to one inside it. */
function afterRun(run: Moved, from: string, to: string): boolean {
  if (from === run.from) return to === run.to;
  return from.startsWith(`${run.from}/`) && to === run.to + from.slice(run.from.length);
}

/** Whether all that stops a preview is an item with the same name where it's going. */
function nameTaken(answer: Extract<MovePreview, { state: "blocked" }>): boolean {
  return (
    answer.conflicts.length > 0 &&
    answer.conflicts.every((conflict) => conflict.code === "target-exists")
  );
}

/** Why Core won't rename or move, from its preview: one sentence a line. */
function previewError(answer: MovePreview, item: ItemSummary, rename: boolean): MoveError | null {
  switch (answer.state) {
    case "blocked":
      return joinErrors(
        answer.conflicts.map((conflict) =>
          conflictError(conflict, {
            from: answer.from,
            to: answer.to,
            rename,
            folder: item.kind === "container",
            page: item.kind === "page",
          }),
        ),
      );
    case "failed":
      return failedError(answer.from, answer.error, rename);
    case "interrupted":
      return interruptedError(answer, rename);
    default:
      return null;
  }
}

/**
 * Gives the items under it Rename, which turns an item's name into a field where it's shown.
 * Pressing Enter or clicking away asks Core to check the new name, as a preview; a name it refuses
 * shows why under the field. Once the preview is ready the field closes and the rename runs. A
 * rename still running after a moment shows its progress in a toast, which says when it's done or
 * why it stopped.
 *
 * It gives them Move too, which opens a dialog to pick the item's folder and name. Pressing Move
 * closes it, and the move's toast says the rest: Core's check, the progress, and that it's done
 * or why it was refused or stopped. When the new place has an item with the same name, the move
 * asks first: Keep both, Replace or Cancel. After Replace, the item that was there is in the
 * trash, and a second message says so, with Undo. A rename into a taken name stays refused.
 */
export function RenameProvider({ children }: { children: ReactNode }) {
  const { nest } = useWorkspace();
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
  const [runs, setRuns] = useState<Run[]>([]);
  const nextRun = useRef(0);
  const [moving, setMoving] = useState<Moving | null>(null);
  // Each move run from here. One is forgotten once the shown item is found moved by it, or once
  // it stops; the others are a few strings each, kept until the page reloads.
  const moved = useRef<Moved[]>([]);
  const [follow, setFollow] = useState<RenameState["follow"]>(null);
  const [waiting, setWaiting] = useState<RenameState["waiting"]>(null);
  // The element to focus once the field has gone and it's shown again.
  const focusAfter = useRef<HTMLElement | null>(null);
  // Moves whose new name is taken, waiting in turn for their answer.
  const [taken, setTaken] = useState<readonly MoveNameTaken[]>([]);
  const start = useStartMove(nest.id);
  const preview = useMovePreview(nest.id, moveId);
  const queryClient = useQueryClient();
  const { restore, dialog: restoreDialog } = useRestore(nest.id);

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
        setWaiting(null);
        setEditing({ item, place, returnFocus, error: null, busy: false });
      },
      renameWhenShown: (path, place) => setWaiting({ path, place }),
      move: (item, returnFocus) =>
        setMoving({ key: nextRun.current++, item, returnFocus, open: true }),
      movedHere: (from, to) => {
        const index = moved.current.findIndex((run) => afterRun(run, from, to));
        if (index === -1) return false;
        moved.current.splice(index, 1);
        return true;
      },
    }),
    [],
  );
  const noteMove = useCallback((run: Moved) => {
    moved.current.push(run);
    return () => {
      const index = moved.current.indexOf(run);
      if (index !== -1) moved.current.splice(index, 1);
    };
  }, []);

  const onRename = (name: string) => {
    const shown = current.current;
    if (!shown || shown.busy) return;
    if (name === "" || name === shown.item.name) return close();
    // A `/` would make the rename a move, so the name can't have one.
    if (name.includes("/")) return update({ error: NAME_HAS_SLASH });
    const folder = parentPath(shown.item.path);
    const sent = ++attempt.current;
    update({ error: null, busy: true });
    start.mutate(
      { from: shown.item.path, to: folder === "." ? name : `${folder}/${name}` },
      {
        onSuccess: ({ id }) => {
          if (attempt.current === sent) setMoveId(id);
        },
        onError: (error) => {
          if (attempt.current !== sent) return;
          update({
            busy: false,
            error: requestError(error, shown.item.path, true)?.message ?? null,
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
        error: requestError(readError, shown.item.path, true)?.message ?? null,
      });
      return;
    }
    if (!answer || answer.state === "planning") return;
    if (answer.state === "ready") {
      setRuns((all) => [
        ...all,
        {
          key: nextRun.current++,
          item: shown.item,
          rename: true,
          place: shown.place,
          id: answer.id,
        },
      ]);
      close();
      return;
    }
    setMoveId(null);
    update({ busy: false, error: previewError(answer, shown.item, true)?.message ?? null });
  }, [answer, readError, close]);

  const onTaken = useCallback((run: Run, to: string) => {
    setRuns((all) => all.filter((other) => other.key !== run.key));
    const returnFocus = run.rename ? null : run.returnFocus;
    setTaken((waiting) => [...waiting, { key: run.key, item: run.item, to, returnFocus }]);
  }, []);
  const answerTaken = (choice: MoveIfTaken | null) => {
    const question = taken[0];
    if (!question) return;
    setTaken((waiting) => waiting.filter((one) => one !== question));
    if (choice === null) return;
    const { item, to } = question;
    setRuns((all) => [
      ...all,
      { key: nextRun.current++, item, rename: false, to, ifTaken: choice },
    ]);
  };

  // The item a Replace moved to trash: its own message, with Undo. The Trash list and a tab open
  // on it read it again.
  const onReplaced = useCallback(
    (entry: MoveReplaced) => {
      showTrashed(entry, () => void restore(entry));
      void queryClient.invalidateQueries({ queryKey: contentKeys.trash(nest.id), exact: true });
      void queryClient.invalidateQueries({ queryKey: ["item"] });
    },
    [nest.id, queryClient, restore],
  );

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
  const context: RenameState = { editing: renaming, follow, waiting };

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
            setRuns((all) => [
              ...all,
              {
                key: nextRun.current++,
                item: moving.item,
                rename: false,
                to,
                returnFocus: moving.returnFocus,
              },
            ])
          }
          onClosed={() => setMoving((shown) => (shown?.key === moving.key ? null : shown))}
        />
      ) : null}
      {runs.map((run) => (
        <MoveRun
          key={run.key}
          nestId={nest.id}
          run={run}
          onRun={run.rename ? undefined : noteMove}
          onTaken={(to) => onTaken(run, to)}
          onReplaced={onReplaced}
          onDone={(to) => {
            if (to !== null && run.rename) setFollow({ path: to, place: run.place });
            setRuns((all) => all.filter((other) => other.key !== run.key));
          }}
        />
      ))}
      <MoveNameTakenDialog question={taken[0] ?? null} onAnswer={answerTaken} />
      {restoreDialog}
    </MoveActionsContext>
  );
}

/**
 * A rename or move, run and followed until it ends. It shows in one toast, the same as an open
 * item's move uses, so one never shows two: the progress once it takes a while, then that it's
 * done or why it stopped. A move is checked first: Core plans it, a toast says so if that takes a
 * while, and a move it refuses says why in the toast. A rename comes checked.
 */
function MoveRun({
  nestId,
  run,
  onRun,
  onTaken,
  onReplaced,
  onDone,
}: {
  nestId: string;
  run: Run;
  /** Called as the run is sent, with where it goes from and to. It returns what forgets it. */
  onRun?: (run: Moved) => () => void;
  /** A move with no answer yet whose new place, `to`, has an item with the same name. */
  onTaken(to: string): void;
  /** With the item a Replace moved to trash, once the run has ended. */
  onReplaced(entry: MoveReplaced): void;
  /** With the new path once it's done; null if it stopped. */
  onDone(to: string | null): void;
}) {
  const { item, rename } = run;
  const toastId = renameToastId(item);
  const startMove = useStartMove(nestId);
  const runMove = useRunMove(nestId);
  const [id, setId] = useState(run.rename ? run.id : null);
  const [sent, setSent] = useState(false);
  // Sent once, even when the effect runs again before `sent` is drawn.
  const sending = useRef(false);
  const [ran, setRan] = useState(false);
  const started = useRef(false);
  const ended = useRef(false);
  const [slow, setSlow] = useState(false);
  // Forgets the run sent, should it stop: it didn't move the item.
  const forget = useRef<(() => void) | null>(null);
  // A move's preview is read from its start; a rename's once it runs, its check being done.
  const preview = useMovePreview(nestId, ran || !rename ? id : null);

  const end = useCallback(
    (to: string | null, error: MoveError | null) => {
      if (ended.current) return;
      ended.current = true;
      if (error !== null) {
        forget.current?.();
        showStopped(toastId, error);
      }
      onDone(to);
    },
    [toastId, onDone],
  );

  // A move starts here; a rename started in its field.
  const to = run.rename ? null : run.to;
  const ifTaken = run.rename ? undefined : run.ifTaken;
  useEffect(() => {
    if (to === null || started.current) return;
    started.current = true;
    startMove.mutate(
      { from: item.path, to, ifTaken },
      {
        onSuccess: ({ id }) => setId(id),
        onError: (error) => end(null, requestError(error, item.path, false)),
      },
    );
  }, [to, ifTaken, item.path, startMove, end]);

  // Core can take a while to check a big folder's links: after a while, the toast says so.
  useEffect(() => {
    if (rename || sent) return;
    const timer = setTimeout(() => showChecking(toastId), SLOW_PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [rename, sent, toastId]);

  const answer = ran || !rename ? preview.data : undefined;
  // The ready preview runs at once: a rename's as it comes, a move's once Core has checked it.
  const ready = run.rename ? run.id : answer?.state === "ready" ? answer.id : null;
  useEffect(() => {
    if (ready === null || sending.current || ended.current) return;
    sending.current = true;
    setSent(true);
    forget.current = onRun?.({ from: item.path, to: answer?.to ?? item.path }) ?? null;
    runMove.mutate(ready, {
      onSuccess: () => setRan(true),
      onError: (error) => end(null, requestError(error, item.path, rename)),
    });
  }, [ready, answer?.to, item.path, rename, runMove, end, onRun]);

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSlow(true), SLOW_RUN_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  const lost = preview.error instanceof ApiError && preview.error.kind === "unreachable";
  const readError = ran || !rename ? preview.error : null;
  useEffect(() => {
    if (ended.current || id === null) return;
    if (readError && !lost) {
      end(null, requestError(readError, item.path, rename));
      return;
    }
    // Until the run's first read, the preview may still say ready.
    if (!answer || answer.state === "ready" || answer.state === "planning") return;
    // Sent, the run's answer comes first.
    if (sent && !ran) return;
    if (answer.state === "running") {
      if (slow) showProgress(toastId, answer.progress, rename ? "Rename" : "Move");
      return;
    }
    // Its new name is taken: the move asks before it's sent. A rename stays refused.
    if (
      answer.state === "blocked" &&
      !sent &&
      !rename &&
      ifTaken === undefined &&
      nameTaken(answer)
    ) {
      ended.current = true;
      toast.close(toastId);
      onTaken(answer.to);
      return;
    }
    const replaced = "replaced" in answer ? answer.replaced : undefined;
    if (answer.state === "complete") {
      ended.current = true;
      if (rename) showRenamed(toastId, answer.from, answer.to);
      else showMoved(toastId, answer.from, answer.to);
      if (replaced) onReplaced(replaced);
      onDone(answer.to);
      return;
    }
    end(null, previewError(answer, item, rename));
    // A run that stopped after Replace, and couldn't put the item back.
    if (replaced) onReplaced(replaced);
  }, [
    id,
    sent,
    ran,
    answer,
    readError,
    lost,
    slow,
    rename,
    ifTaken,
    toastId,
    item,
    end,
    onTaken,
    onReplaced,
    onDone,
  ]);

  // Gone before it ended, as when the Nest is left: its progress goes too.
  useEffect(
    () => () => {
      if (!ended.current) toast.close(toastId);
    },
    [toastId],
  );

  return null;
}
