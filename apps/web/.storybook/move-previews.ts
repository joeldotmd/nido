import type { MovePreview, TransferProgressReport } from "@nido/core/move-review";

// Move previews as the API answers them, for Rename's stories and tests.

type Ready = Extract<MovePreview, { state: "ready" }>;

export const moveId = "0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f60";

/** Renaming the demo Nest's `notes.txt` to `meeting-notes.txt`. */
export const renameNotes = {
  from: "resources/samples/notes.txt",
  to: "resources/samples/meeting-notes.txt",
} as const;

/** Moving the demo Nest's `notes.txt` up to `resources`. */
export const moveNotes = {
  from: "resources/samples/notes.txt",
  to: "resources/notes.txt",
} as const;

export const readyPreview: Ready = {
  id: moveId,
  ...renameNotes,
  state: "ready",
  review: { links: "3 to update in 2 files: 2 staying", files: [], unfixed: [] },
};

export const planningPreview: MovePreview = { id: moveId, ...renameNotes, state: "planning" };

export function blockedPreview(code: string, message: string): MovePreview {
  return {
    id: moveId,
    ...renameNotes,
    state: "blocked",
    conflicts: [{ code, message, path: renameNotes.to }],
  };
}

/** A big folder's move partway through `stage`. */
const stages: TransferProgressReport["stage"][] = [
  "copying",
  "verifying",
  "removing-source",
  "updating-links",
  "finalizing",
];

export function progressAt(stage: TransferProgressReport["stage"]): TransferProgressReport {
  const later = (step: TransferProgressReport["stage"]) =>
    stages.indexOf(stage) > stages.indexOf(step);
  return {
    stage,
    entries: {
      total: 6000,
      copied: stage === "copying" ? 1200 : 6000,
      removed: stage === "removing-source" ? 1200 : later("removing-source") ? 6000 : 0,
    },
    linkFiles: {
      total: 132,
      done: stage === "updating-links" ? 40 : later("updating-links") ? 132 : 0,
    },
  };
}

export const runningPreview = (progress: TransferProgressReport | null): MovePreview => ({
  id: moveId,
  ...renameNotes,
  state: "running",
  progress,
});

export const completePreview: Extract<MovePreview, { state: "complete" }> = {
  id: moveId,
  ...renameNotes,
  state: "complete",
  links: { links: "3 updated in 2 files", unfixed: [] },
};
