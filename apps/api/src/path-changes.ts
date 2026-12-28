import {
  ContentInspectError,
  CreateItemError,
  PageRenameError,
  ProtectedContentPathError,
  TrashError,
  UploadError,
  type TrashErrorCode,
} from "@nido/core";
import { PathLogError, type PathChange } from "./path-log.js";

/** The API can no longer verify both paths in the move plan. */
export class MovePathsChangedError extends Error {
  readonly code = "move-paths-changed";
  constructor() {
    super("The item or its destination may have changed. Start the move again.");
    this.name = "MovePathsChangedError";
  }
}

/** These trash errors indicate an early refusal unless the restore already replaced an item. */
const REFUSED_FIRST: ReadonlySet<TrashErrorCode> = new Set<TrashErrorCode>([
  "not-found",
  "nest-top",
  "busy",
  "other-drive",
  "trash-damaged",
  "no-nido-folder",
  "not-in-trash",
  "name-taken",
  "no-free-name",
  "not-confirmed",
  "inside-trashed-folder",
]);

/**
 * Check whether we can rule out a path change. A failed restore may already have sent an item to
 * the trash.
 */
export function changedNothing(error: unknown): boolean {
  return (
    error instanceof PathLogError ||
    error instanceof MovePathsChangedError ||
    error instanceof ContentInspectError ||
    error instanceof ProtectedContentPathError ||
    error instanceof CreateItemError ||
    error instanceof UploadError ||
    (error instanceof PageRenameError && error.code !== "move-failed") ||
    (error instanceof TrashError && error.replaced === null && REFUSED_FIRST.has(error.code))
  );
}

/**
 * Use as the failure hook for `during`. Mark these paths as uncertain unless the error rules out a
 * change.
 */
export function unsureUnlessNothing(...paths: string[]): (error: unknown) => readonly PathChange[] {
  return (error) => (changedNothing(error) ? [] : [{ kind: "unsure", paths }]);
}
