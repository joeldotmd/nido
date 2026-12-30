import type { UnfinishedTransfers } from "@nido/core/move-review";
import { moveId, progressAt, renameNotes } from "./move-previews";

// The API's unfinished moves, for the unfinished-move toasts' stories and tests.

type Listed = UnfinishedTransfers["transfers"][number];

/** Moving the demo Nest's `notes.txt` into `archive`, stopped after it was copied. */
export const stoppedMove: Listed = {
  id: moveId,
  operation: "move",
  sourcePath: renameNotes.from,
  targetPath: "archive/notes.txt",
  startedAt: "2026-11-24T09:30:00.000Z",
  recovery: "finish",
  running: false,
};

/** The same move, stopped while copying. */
export const stoppedCopying: Listed = { ...stoppedMove, recovery: "roll-back" };

/** Renaming `notes.txt` in its folder, stopped after it was copied. */
export const stoppedRename: Listed = { ...stoppedMove, targetPath: renameNotes.to };

/** A copy from the CLI, stopped after it was copied. */
export const stoppedCopy: Listed = { ...stoppedMove, operation: "copy" };

export const runningAt = (
  transfer: Listed,
  stage: Parameters<typeof progressAt>[0] | null,
): Listed => ({
  ...transfer,
  running: true,
  progress: stage === null ? null : progressAt(stage),
});

export const unreadableRecord: UnfinishedTransfers["unreadable"][number] = {
  id: "0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61",
  path: ".nido/transactions/transfers/0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61.json",
  message: "Unexpected end of JSON input\nat line 3",
  reason: "incomplete",
};

export const listOf = (
  transfers: Listed[],
  unreadable: UnfinishedTransfers["unreadable"] = [],
): UnfinishedTransfers => ({ transfers, unreadable });
