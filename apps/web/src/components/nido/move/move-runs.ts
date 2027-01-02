import type { ItemSummary } from "@nido/core/content-contract";
import type { MovePreview, MoveReplaced } from "@nido/core/move-review";
import { useSyncExternalStore } from "react";
import type { MoveIfTaken, MoveTo } from "@/api/move-queries";
import type { SeenPath } from "@/api/readings";
import type { SidebarList } from "../drag/item-drags";
import { saveOpenPages } from "../page/save-open-pages";
import { followShownNest, isNestShown } from "../undo/shown-nest";
import { toast } from "@nido/ui";
import { forgetLine, inLine, isLineBusy } from "./change-line";
import type { RenamePlace } from "./move-actions";
import type { RunAction } from "./move-sentences";
import { renameToastId, showWaiting } from "./rename-toasts";

/** Show a toast after 5s in the queue or 5s spent checking a move or rename. */
export const SLOW_PREVIEW_MS = 5000;

/** Details the sidebar needs to highlight the moved row and restore focus. */
export type Dropped = {
  /** The sidebar list that received the drop. */
  list: SidebarList;
  /** Restore focus to the moved row only if it had focus when the drag started. */
  focused: boolean;
  /** Called with the new path if the Nest is still open when the move finishes. */
  onLanded(path: string): void;
};

/**
 * `to` gives the destination folder and name. A rename includes the preview ID from the field. A
 * move or copy gets a new preview when it starts, with `ifTaken` set if the user has already
 * resolved a name conflict.
 */
export type Run = { item: ItemSummary; to: MoveTo } & (
  | { rename: true; place: RenamePlace; id: string }
  | {
      rename: false;
      /** Copy the item and leave the original in place. */
      copy?: boolean;
      ifTaken?: MoveIfTaken;
      /** The path and reading that identify the item `ifTaken` applies to. */
      taken?: SeenPath;
      /** Return focus here when the name conflict dialog closes. */
      returnFocus?: HTMLElement | null;
      dropped?: Dropped;
    }
);

/** Choose the verb for progress and error messages. */
export const actionOf = (run: Run): RunAction =>
  run.rename ? "rename" : run.copy ? "copy" : "move";

export type MoveOnlyRun = Extract<Run, { rename: false }>;

/** Use the existing preview if `id` is set. Otherwise, ask Core to check the change first. */
export type StartedRun = {
  key: number;
  nestId: string;
  nestName: string;
  run: Run;
  id: string | null;
  /** The run’s message, from waiting to its Undo. */
  toastId: string;
  /** Release the next change in this Nest’s queue. */
  end(): void;
};

/** A move waiting for the user to resolve a name conflict at `path`. */
export type TakenName = { key: number; path: string; seen: string | null; run: MoveOnlyRun };

/** Callbacks for the Nest that’s currently open. */
type RunEnds = {
  onDone(run: Run, path: string): void;
  /**
   * Highlight the items after the drop. If the pressed row had focus, return focus to the row at
   * `path`.
   */
  onDropped(dropped: Dropped, path: string): void;
  /** Offer Undo for the replaced item only when the move’s toast can’t offer it. */
  onReplaced(entry: MoveReplaced, withUndo: boolean): void;
};

const NONE: readonly TakenName[] = [];
let nextKey = 0;
let started: readonly StartedRun[] = [];
const taken = new Map<string, readonly TakenName[]>();
const ends = new Map<string, RunEnds>();
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** At most one move, copy, or rename can run per Nest. */
export const useStartedRuns = () => useSyncExternalStore(subscribe, () => started);

/** Keep unresolved name conflicts so the user can answer them after switching back to this Nest. */
export const useTakenNames = (nestId: string) =>
  useSyncExternalStore(subscribe, () => taken.get(nestId) ?? NONE);

/** Register callbacks for the open Nest. Call the returned function to unsubscribe. */
export function followRuns(nestId: string, handlers: RunEnds): () => void {
  ends.set(nestId, handlers);
  return () => {
    if (ends.get(nestId) === handlers) ends.delete(nestId);
  };
}

export const runEnds = (nestId: string) => ends.get(nestId);

/**
 * Show a waiting toast after 5s. Call the returned function when the change starts to stop the
 * timer and unsubscribe. The caller must close or replace any visible toast.
 */
export function sayIfWaiting(nestId: string, toastId: string): () => void {
  let waiting = false;
  const slow = setTimeout(() => {
    if (!isNestShown(nestId)) return;
    waiting = true;
    showWaiting(toastId);
  }, SLOW_PREVIEW_MS);
  const nest = followShownNest(() => {
    if (waiting) toast.close(toastId);
  });
  return () => {
    clearTimeout(slow);
    nest.stop();
  };
}

/**
 * Wait for earlier changes in this Nest, then ask open pages to save. Recheck a rename if it had to
 * wait or any page had unsaved edits, since either can make the preview stale.
 */
export function queueRun(nestId: string, nestName: string, run: Run): void {
  const waits = isLineBusy(nestId);
  // Each copy is a new item, so a second copy of the same item keeps the first one’s Undo on screen.
  const toastId = actionOf(run) === "copy" ? `copied-${nextKey++}` : renameToastId(run.item);
  const turnCame = sayIfWaiting(nestId, toastId);
  void inLine(nestId, async () => {
    const saved = await saveOpenPages();
    turnCame();
    await new Promise<void>((resolve) => {
      const start: StartedRun = {
        key: nextKey++,
        nestId,
        nestName,
        run,
        toastId,
        id: run.rename && !waits && !saved ? run.id : null,
        end: () => {
          started = started.filter((one) => one !== start);
          changed();
          resolve();
        },
      };
      started = [...started, start];
      changed();
    });
  });
}

/** Ask about a name conflict only if it’s the sole reason Core blocked the move. */
export function nameTaken(answer: Extract<MovePreview, { state: "blocked" }>): boolean {
  return (
    answer.conflicts.length > 0 &&
    answer.conflicts.every((conflict) => conflict.code === "target-exists")
  );
}

/**
 * Keep the move until the user resolves the name conflict. Other changes can run in the meantime.
 */
export function askTaken(nestId: string, run: MoveOnlyRun, { path, seen }: SeenPath): void {
  taken.set(nestId, [...(taken.get(nestId) ?? NONE), { key: nextKey++, path, seen, run }]);
  changed();
}

/** Remove the question when the user answers or cancels. */
export function forgetTaken(nestId: string, question: TakenName): void {
  taken.set(
    nestId,
    (taken.get(nestId) ?? NONE).filter((one) => one !== question),
  );
  changed();
}

/** Reset active moves, pending questions, callbacks, and queues between tests. */
export function forgetMoveRuns(): void {
  started = [];
  taken.clear();
  ends.clear();
  forgetLine();
}
