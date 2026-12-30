// The CLI shows Core's reason for refusing an undo.

export const undoText = {
  notFound: (id: string) => `Unable to undo \`${id}\`: no change in this Nest has this ID.`,
  deleted: (path: string) =>
    `Unable to undo: \`${path}\` was deleted for good, so there's nothing to bring back.`,
  changed: (path: string) =>
    `Unable to undo: \`${path}\` has changed since the original command ran.`,
  /** The record lacks an item's digest or the hash of a file whose links the move updated. */
  cantCheck: (path: string) =>
    `Unable to undo: Nido can't verify whether \`${path}\` has changed since the original command ran.`,
  notInTrash: (path: string) => `Unable to undo: \`${path}\` is no longer in the trash.`,
  otherNest: (path: string) =>
    `Unable to undo: \`${path}\` came from another Nest or from outside one. Move it back by hand.`,
  /** Undo needs to return the item to the missing source Nest. */
  missingNestTo: (path: string, name: string) =>
    `Unable to move \`${path}\` back to \`${name}\` because that Nest can't be found.`,
  /** Undo needs to retrieve the item from the missing target Nest. */
  missingNestFrom: (path: string, name: string) =>
    `Unable to move \`${path}\` back from \`${name}\` because that Nest can't be found.`,
  /** Another item now occupies the original path in the source Nest. */
  takenInNest: (path: string, name: string) =>
    `Unable to undo: \`${path}\` already exists in \`${name}\`.`,
  rolledBack: (path: string) =>
    `Unable to undo: the change to \`${path}\` was rolled back, so nothing changed.`,
  unfinished: (path: string) =>
    `Unable to undo: the change to \`${path}\` didn't finish. Recover it first.`,
  /** A transfer finished by recovery: its record can't say whether a Replace moved anything to trash. */
  recovered: (path: string) =>
    `Unable to undo: Nido recovered the change to \`${path}\` but can't tell whether it replaced anything.`,
  /** Core can't know the command, so the CLI adds the one that finishes the undo. */
  undoInterrupted: (command: string | null = null) =>
    command === null
      ? "An earlier undo was interrupted."
      : `An earlier undo was interrupted. You can finish it by running \`${command}\`.`,
  /** `path` is the undo's journal. Recovery can't read it either. */
  undoDamaged: (path: string) =>
    `An earlier undo was interrupted and its file is damaged. You can undo again after deleting \`${path}\`.`,
  tooOld: (path: string) =>
    `Unable to undo: the change to \`${path}\` was made before Nido could undo changes.`,
  /** The text of moved blocks is kept only for a while. */
  textsDeleted: (days: number) =>
    `Unable to undo: moved blocks can be put back for ${days} days only.`,
  /** Permanent deletion clears the saved text for every block move that changed the page. */
  pageDeleted: (path: string) =>
    `Unable to undo: the saved text for \`${path}\` was cleared for permanent deletion.`,
  alreadyUndone: "Unable to undo: this change was already undone.",
  refused: (reason: string) => `Unable to undo: ${reason}`,
  /** `message` is the failed step's own sentence. */
  incomplete: (message: string) => `Unable to finish the undo. ${message}`,
};
