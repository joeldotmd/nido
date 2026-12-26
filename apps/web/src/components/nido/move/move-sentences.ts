import { type MovePreview, type MovePreviewConflict } from "@nido/core/move-review";
import { ApiError } from "@/api/api-client";
import { baseName, parentPath } from "@/lib/nest-path";
import { reasonSentence } from "../reason-sentence";

// Rename's and Move's sentences, under the field or in a toast. Paths and names are in backticks,
// shown as code by `InlineCodeText`.

export type MoveError = { message: string };

const code = (path: string) => `\`${path}\``;

/** A changed or missing source can also fail the link check for every file inside it. */
function separateCauses(conflicts: MovePreviewConflict[], from: string) {
  const missing = conflicts.some(({ reason }) => reason === "source-missing");
  const sourceFailed =
    missing ||
    conflicts.some(({ reason }) => reason === "source-changed" || reason === "source-unreadable");
  if (!sourceFailed) return conflicts;
  return conflicts.filter(({ reason, path }) => {
    if (missing && reason === "source-read-only") return false;
    if (reason === "links-changed" || reason === "links-missing")
      return path !== from && !path.startsWith(from + "/");
    return true;
  });
}

/** Show each cause once, even when the same folder fails both permission checks. */
export function previewError(answer: MovePreview, rename: boolean): MoveError | null {
  switch (answer.state) {
    case "blocked":
      return joinErrors(
        separateCauses(answer.conflicts, answer.from).map((conflict) =>
          conflictError(conflict, { from: answer.from, to: answer.to, rename }),
        ),
      );
    case "failed":
      return failedError(answer.error);
    case "interrupted":
      return interruptedError(answer);
    default:
      return null;
  }
}

const changed = (path: string) => `${code(path)} has changed on disk. Try again.`;
const permission = (folder: string) =>
  folder === "."
    ? "You don't have permission to change this Nest."
    : `You don't have permission to change ${code(folder)}.`;

export function conflictError(
  conflict: MovePreviewConflict,
  { from, to, rename }: { from: string; to: string; rename: boolean },
): MoveError {
  const name = code(baseName(from));
  const parent = parentPath(to);
  const reason = conflict.reason ?? conflict.code;
  switch (reason) {
    case "target-exists":
    case "target-taken":
      return {
        message: rename
          ? `A file or folder named ${code(baseName(to))} already exists at this location. Choose a different name.`
          : `A file or folder named ${code(baseName(to))} already exists in the destination folder.`,
      };
    case "source-changed":
      return { message: changed(baseName(from)) };
    case "source-missing":
    case "source-not-found":
      return { message: `${name} was moved or deleted.` };
    case "source-unreadable":
      return { message: `${name} couldn't be read.` };
    case "source-read-only":
      return { message: permission(parentPath(from)) };
    case "target-read-only":
      return { message: permission(parent) };
    case "target-parent-missing":
      if (parent === ".") return { message: "This Nest has changed on disk. Try again." };
      return { message: `The folder ${code(parent)} doesn't exist.` };
    case "target-nest":
      if (parent === ".") return { message: "This Nest has changed on disk. Try again." };
      return { message: `${code(parent)} isn't in this Nest.` };
    case "links-changed":
      return { message: changed(conflict.path) };
    case "links-missing":
      return { message: `${code(conflict.path)} was moved or deleted. Try again.` };
    case "stale-source":
    case "stale-target":
    case "stale-links":
      return { message: changed(conflict.path) };
    case "target-protected":
      if (conflict.protectedName) {
        const { name, ownName } = conflict.protectedName;
        return {
          message: ownName
            ? `${code(name)} is a reserved name.`
            : `Items can't be moved into ${code(name)}.`,
        };
      }
      break;
    case "source-protected":
      return {
        message: `Items in \`.nido\` or \`.git\` can't be ${rename ? "renamed" : "moved"}.`,
      };
    case "source-target-overlap":
      // Replace can also put an item in place of its own parent. Keep Core’s reason then.
      if (to.startsWith(from + "/")) return { message: "A folder can't be moved into itself." };
      break;
  }
  return { message: reasonSentence(conflict.message) };
}

/** Several errors as one, a sentence per line, such as a line per changed file. */
export function joinErrors(errors: readonly MoveError[]): MoveError | null {
  if (errors.length === 0) return null;
  return {
    message: [...new Set(errors.map((error) => error.message))].join("\n"),
  };
}

/** A name typed into Rename's or Move's field that has a `/`, which would put the item elsewhere. */
export const NAME_HAS_SLASH = "A name can't contain `/`.";

export const previewGone = (rename: boolean): MoveError => ({
  message: `The ${rename ? "rename" : "move"} took too long to start. Try again.`,
});

/** The page’s ConnectionNotice already reports a lost connection. */
export function requestError(error: unknown, rename: boolean): MoveError | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "move-not-found") return previewGone(rename);
  }
  return { message: reasonSentence(error instanceof Error ? error.message : String(error)) };
}

export function failedError(error: { code: string; message?: string }): MoveError {
  return { message: reasonSentence(error.message ?? error.code) };
}

type Interrupted = Extract<MovePreview, { state: "interrupted" }>;

export function interruptedError({ from, to, recovery, message }: Interrupted): MoveError {
  return recovery === "rolled-back"
    ? { message: `${reasonSentence(message)} Nothing was changed.` }
    : { message: `A move from ${code(from)} to ${code(to)} didn't finish.` };
}

/** "Renamed `notes.txt` to `meeting-notes.txt`", the names only. */
export const renamed = (from: string, to: string) =>
  `Renamed ${code(baseName(from))} to ${code(baseName(to))}`;

/** "Moved `resources/notes.txt` to `archive/notes.txt`", paths from the Nest's top. */
export const moved = (from: string, to: string) => `Moved ${code(from)} to ${code(to)}`;
