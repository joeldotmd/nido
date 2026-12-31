import type { MovePreview } from "@nido/core/move-review";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/api/api-client";
import { contentKeys } from "@/api/content-queries";
import { useMovePreview, useRunMove, useStartMove } from "@/api/move-queries";
import { seenPath } from "@/api/readings";
import { toast } from "@nido/ui";
import { trashedText, trashedToastId } from "../trash/trash-toasts";
import { followShownNest, isNestShown } from "../undo/shown-nest";
import { recordChange } from "../undo/undo-list";
import { showUndoable, type UndoableChange } from "../undo/undo-toast";
import {
  actionOf,
  askTaken,
  runEnds,
  SLOW_PREVIEW_MS,
  useStartedRuns,
  type StartedRun,
} from "./move-runs";
import {
  copied,
  moved,
  previewError,
  renamed,
  requestError,
  type MoveError,
} from "./move-sentences";
import { noteMove } from "./moves-here";
import {
  renameToastId,
  showChecking,
  showMoved,
  showProgress,
  showRenamed,
  showStopped,
} from "./rename-toasts";

/** Show progress only if the move or rename is still running after 1s. */
export const SLOW_RUN_MS = 1000;

const PROGRESS_LABELS = { rename: "Rename", move: "Move", copy: "Copy" } as const;

/** Ask about a name conflict only if it’s the sole reason Core blocked the move. */
function nameTaken(answer: Extract<MovePreview, { state: "blocked" }>): boolean {
  return (
    answer.conflicts.length > 0 &&
    answer.conflicts.every((conflict) => conflict.code === "target-exists")
  );
}

/**
 * Mount once per window so active and queued changes survive a Nest switch. Show messages and
 * questions only in the Nest they belong to.
 */
export function MoveRuns() {
  return useStartedRuns().map((started) => <MoveRun key={started.key} started={started} />);
}

/**
 * Reuse the open item’s toast for progress and the result so the same change never appears twice.
 * If there’s no preview ID, ask Core to check the change first.
 */
function MoveRun({ started }: { started: StartedRun }) {
  const { nestId, nestName, run } = started;
  const { item, rename } = run;
  const action = actionOf(run);
  const copy = action === "copy";
  const checked = started.id !== null;
  const toastId = renameToastId(item);
  const queryClient = useQueryClient();
  const startMove = useStartMove(nestId, copy);
  const runMove = useRunMove(nestId, copy);
  const [id, setId] = useState(started.id);
  const [sent, setSent] = useState(false);
  // Guard against sending the request twice if the effect runs again before `sent` updates.
  const sending = useRef(false);
  const [ran, setRan] = useState(false);
  const asked = useRef(false);
  const ended = useRef(false);
  const [slow, setSlow] = useState(false);
  // Remove the pending move from tracking if the request fails.
  const forget = useRef<(() => void) | null>(null);
  // Poll a new preview immediately. For a preview the rename field already checked, wait until the
  // run request succeeds.
  const preview = useMovePreview(nestId, ran || !checked ? id : null, copy);

  const end = useCallback(
    (to: string | null, error: MoveError | null) => {
      if (ended.current) return;
      ended.current = true;
      if (error !== null) {
        forget.current?.();
        if (isNestShown(nestId)) showStopped(toastId, error);
      }
      if (to !== null) runEnds(nestId)?.onDone(run, to);
      started.end();
    },
    [toastId, nestId, run, started],
  );

  const { to } = run;
  const ifTaken = run.rename ? undefined : run.ifTaken;
  useEffect(() => {
    if (checked || asked.current) return;
    asked.current = true;
    startMove.mutate(
      { from: seenPath(item), to, ifTaken },
      {
        onSuccess: ({ id }) => setId(id),
        onError: (error) => end(null, requestError(error, action)),
      },
    );
  }, [checked, to, ifTaken, item, action, startMove, end]);

  // Checking links in large folders can take a while. Let the user know what’s happening if the
  // check takes more than 5s.
  useEffect(() => {
    if (checked || sent) return;
    const timer = setTimeout(() => {
      if (isNestShown(nestId)) showChecking(toastId);
    }, SLOW_PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [checked, sent, nestId, toastId]);

  const answer = ran || !checked ? preview.data : undefined;
  // Run a preview from the rename field immediately. Otherwise, wait for Core to mark the new
  // preview ready.
  const ready = checked ? id : answer?.state === "ready" ? answer.id : null;
  useEffect(() => {
    if (ready === null || sending.current || ended.current) return;
    sending.current = true;
    setSent(true);
    // A copy leaves the original in place, so an open page has no move to follow.
    if (action === "move") {
      forget.current = noteMove(nestId, { from: item.path, to: answer?.to ?? item.path });
    }
    runMove.mutate(ready, {
      onSuccess: () => setRan(true),
      onError: (error) => end(null, requestError(error, action)),
    });
  }, [ready, answer?.to, item.path, action, nestId, runMove, end]);

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSlow(true), SLOW_RUN_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  const lost = preview.error instanceof ApiError && preview.error.kind === "unreachable";
  const readError = ran || !checked ? preview.error : null;
  useEffect(() => {
    if (ended.current || id === null) return;
    if (readError && !lost) {
      end(null, requestError(readError, action));
      return;
    }
    // The first poll after submission can still return the preview’s earlier state.
    if (!answer || answer.state === "ready" || answer.state === "planning") return;
    // Wait for the run request to succeed before acting on a result from polling.
    if (sent && !ran) return;
    if (answer.state === "running") {
      if (slow && isNestShown(nestId))
        showProgress(toastId, answer.progress, PROGRESS_LABELS[action]);
      return;
    }
    // Ask once when a move is blocked only by a name conflict. A rename reports the conflict
    // without offering to replace the item.
    if (
      answer.state === "blocked" &&
      !sent &&
      !run.rename &&
      ifTaken === undefined &&
      nameTaken(answer)
    ) {
      ended.current = true;
      toast.close(toastId);
      askTaken(nestId, run, answer.to);
      started.end();
      return;
    }
    const replaced = "replaced" in answer ? answer.replaced : undefined;
    if (replaced) {
      // Refresh Trash and any open tab showing the replaced item.
      void queryClient.invalidateQueries({ queryKey: contentKeys.trash(nestId), exact: true });
      void queryClient.invalidateQueries({ queryKey: ["item"] });
    }
    if (answer.state === "complete") {
      const { from, to } = answer;
      const same = from === to;
      const sentence = rename ? renamed : moved;
      // Skip Undo when the path hasn’t changed.
      const undoable: UndoableChange | null = same
        ? null
        : {
            nestId,
            toastId,
            changeId: answer.id,
            ...(action === "copy"
              ? {
                  text: copied(from, to),
                  undoneText: trashedText(to),
                  original: { kind: "copy", path: to, nestName },
                }
              : {
                  text: sentence(from, to),
                  undoneText: sentence(to, from),
                  original: { kind: action, from, to, nestName },
                }),
            replaced: replaced !== undefined,
            replacedToastId: replaced && trashedToastId(replaced),
          };
      // Record the move even if the user switched Nests so they can undo it when they return.
      if (undoable) recordChange(undoable);
      if (!isNestShown(nestId)) toast.close(toastId);
      else if (undoable) showUndoable(queryClient, undoable);
      // Another window may have moved the item into this folder before the drop took effect.
      else if (!run.rename && run.dropped) toast.close(toastId);
      else (rename ? showRenamed : showMoved)(toastId, from, to);
      if (replaced) runEnds(nestId)?.onReplaced(replaced, same);
      end(to, null);
      return;
    }
    end(null, previewError(answer, action, nestName));
    // Offer Undo for the item left in the trash if the move stopped after Replace.
    if (replaced) runEnds(nestId)?.onReplaced(replaced, true);
  }, [
    id,
    nestName,
    sent,
    ran,
    answer,
    readError,
    lost,
    slow,
    rename,
    action,
    ifTaken,
    toastId,
    nestId,
    queryClient,
    run,
    started,
    end,
  ]);

  // Close the toast when the user switches Nests or this component unmounts.
  useEffect(() => {
    const nest = followShownNest(() => toast.close(toastId));
    return () => {
      nest.stop();
      if (!ended.current) toast.close(toastId);
    };
  }, [toastId]);

  return null;
}
