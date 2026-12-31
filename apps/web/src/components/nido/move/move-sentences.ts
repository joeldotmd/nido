import { type MovePreview, type MovePreviewConflict } from "@nido/core/move-review";
import { ApiError } from "@/api/api-client";
import { baseName, parentPath } from "@/lib/nest-path";
import { goneText } from "../gone-text";
import { folderText } from "../name-taken-text";
import { reasonSentence } from "../reason-sentence";

// Rename, Move, and Copy show these messages below the field or in a toast. Quote names and wrap
// paths in backticks so `InlineCodeText` displays them as code.

export type MoveError = { message: string };

export type RunAction = "rename" | "move" | "copy";

const PAST: Record<RunAction, string> = { rename: "renamed", move: "moved", copy: "copied" };

const code = (path: string) => `\`${path}\``;
const quoted = (name: string) => `“${name}”`;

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
export function previewError(
  answer: MovePreview,
  action: RunAction,
  nestName: string,
): MoveError | null {
  switch (answer.state) {
    case "blocked":
      return joinErrors(
        separateCauses(answer.conflicts, answer.from).map((conflict) =>
          conflictError(conflict, { from: answer.from, to: answer.to, action, nestName }),
        ),
      );
    case "failed":
      return failedError(answer.error, action);
    case "interrupted":
      return interruptedError(answer, action === "copy");
    default:
      return null;
  }
}

/** `item` is a quoted name or a path as code. */
const changed = (item: string) => `${item} has changed on disk. Try again.`;
const NEST_TOP_UNVERIFIED = "The Nest's top folder couldn't be verified. Try again.";
const permission = (folder: string) =>
  folder === "."
    ? "You don't have permission to change this Nest."
    : `You don't have permission to change ${code(folder)}.`;

export function conflictError(
  conflict: MovePreviewConflict,
  { from, to, action, nestName }: { from: string; to: string; action: RunAction; nestName: string },
): MoveError {
  const name = quoted(baseName(from));
  const parent = parentPath(to);
  const reason = conflict.reason ?? conflict.code;
  switch (reason) {
    case "target-exists":
    case "target-taken":
      return {
        message: `An item named ${quoted(baseName(to))} already exists in ${folderText(parent, nestName)}.${action === "rename" ? " Choose a different name." : ""}`,
      };
    case "source-changed":
      return { message: changed(name) };
    case "source-missing":
    case "source-not-found":
      return { message: `${name} couldn't be found here.` };
    case "source-unreadable":
      return { message: `${name} couldn’t be read.` };
    case "source-read-only":
      return { message: permission(parentPath(from)) };
    case "target-read-only":
      return { message: permission(parent) };
    case "target-parent-missing":
      if (parent === ".") return { message: NEST_TOP_UNVERIFIED };
      return { message: `The destination folder ${code(parent)} couldn't be found.` };
    case "target-nest":
      if (parent === ".") return { message: NEST_TOP_UNVERIFIED };
      return { message: `${code(parent)} isn't in this Nest.` };
    case "links-changed":
      return { message: changed(code(conflict.path)) };
    case "links-missing":
      return { message: `${code(conflict.path)} couldn't be found. Try again.` };
    case "stale-source":
    case "stale-target":
    case "stale-links":
      return { message: changed(code(conflict.path)) };
    case "target-protected":
      if (conflict.protectedName) {
        const { name, ownName } = conflict.protectedName;
        return {
          message: ownName
            ? `${quoted(name)} is a reserved name.`
            : `You can't ${action === "copy" ? "copy" : "move"} items into ${quoted(name)}.`,
        };
      }
      break;
    case "source-protected":
      return {
        message: `Items in “.nido” or “.git” can't be ${PAST[action]}.`,
      };
    case "source-target-overlap":
      // Replace can also put an item in place of its own parent. Keep Core’s reason then.
      if (to.startsWith(from + "/")) {
        return {
          message: `A folder can't be ${action === "copy" ? "copied" : "moved"} into itself.`,
        };
      }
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

export const previewGone = (action: RunAction): MoveError => ({
  message: `The ${action} took too long to start. Try again.`,
});

/** The page’s ConnectionNotice already reports a lost connection. */
export function requestError(error: unknown, action: RunAction): MoveError | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "move-not-found") return previewGone(action);
    const gone = goneText(error);
    if (gone !== null) return { message: gone };
    if (error.details)
      return failedError({ code: error.details.code, message: error.message }, action);
  }
  return { message: reasonSentence(error instanceof Error ? error.message : String(error)) };
}

export function failedError(
  error: { code: string; message?: string },
  action: RunAction,
): MoveError {
  if (action === "rename" && error.code === "move-paths-changed") {
    return { message: "The item or its location may have changed. Try renaming it again." };
  }
  if (!error.message) {
    return {
      message:
        action === "rename"
          ? "The item couldn't be renamed."
          : `The ${action} couldn't be completed.`,
    };
  }
  return { message: reasonSentence(error.message) };
}

type Interrupted = Extract<MovePreview, { state: "interrupted" }>;

export function interruptedError(
  { from, to, recovery, message }: Interrupted,
  copy = false,
): MoveError {
  const noun = copy ? "copy" : parentPath(from) === parentPath(to) ? "rename" : "move";
  return recovery === "rolled-back"
    ? { message: `${reasonSentence(message)}${copy ? "\n" : " "}The ${noun} was undone.` }
    : { message: `The ${noun} from ${code(from)} to ${code(to)} didn't finish.` };
}

/** Show the old and new names without their parent folders. */
export const renamed = (from: string, to: string) => retitled(baseName(from), baseName(to));

/** Keep slashes in page titles. Only file paths need to be split. */
export const retitled = (from: string, to: string) => `Renamed ${quoted(from)} to ${quoted(to)}`;

/** "Moved `resources/notes.txt` to `archive/notes.txt`", paths from the Nest's top. */
export const moved = (from: string, to: string) => `Moved ${code(from)} to ${code(to)}`;

/**
 * Show both paths relative to the top of the Nest, as in “Copied `inbox/notes.md` to
 * `inbox/notes (2).md`”.
 */
export const copied = (from: string, to: string) => `Copied ${code(from)} to ${code(to)}`;
