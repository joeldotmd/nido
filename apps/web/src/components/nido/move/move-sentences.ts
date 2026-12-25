import { type MovePreview, type MovePreviewConflict } from "@nido/core/move-review";
import { ApiError } from "@/api/api-client";
import { baseName, parentPath } from "@/lib/nest-path";

// Rename's and Move's sentences, under the field or in a toast. Paths and names are in backticks,
// shown as code by `InlineCodeText`.

export type MoveError = { message: string };

const code = (path: string) => `\`${path}\``;

/** Core's message, as the end of a sentence: no full stop of its own. */
const reason = (message: string) => message.replace(/\.$/, "");

/**
 * Why Core won't move `from` to `to`, with one sentence per reason the person can act on. For
 * Rename, each says "rename". The rare reasons keep Core's message until they're worded.
 */
export function conflictError(
  conflict: MovePreviewConflict,
  {
    from,
    to,
    rename,
    folder,
    page = false,
  }: {
    from: string;
    to: string;
    rename: boolean;
    /** `from` is a folder. */
    folder: boolean;
    /** `from` is a Page, as a folder or as a Markdown file. */
    page?: boolean;
  },
): MoveError {
  const verb = verbOf(rename);
  switch (conflict.code) {
    case "target-exists":
      return {
        message: `Unable to ${verb}: another ${folder ? "folder" : "file"} with this name (${baseName(to)}) already exists in this folder.`,
      };
    case "target-parent-missing":
      return {
        message: `Unable to ${verb}: the folder ${code(parentPath(to))} doesn't exist.`,
      };
    case "source-not-found":
      return {
        message: `Unable to ${verb}: ${code(baseName(from))} was moved or deleted.`,
      };
    // The new name, or a folder it would go into, is `.nido` or a `.git`: name it.
    case "target-protected":
      if (conflict.protectedName) {
        const { name, ownName } = conflict.protectedName;
        return {
          message: ownName
            ? `Unable to ${verb}: A ${page ? "Page" : folder ? "folder" : "file"} can't be named ${code(name)}.`
            : `Unable to ${verb}: Items can't be ${verb}d into ${code(name)}.`,
        };
      }
      return protectedItem(verb);
    case "source-protected":
      return protectedItem(verb);
    case "source-target-overlap":
      return { message: `Unable to ${verb}: a folder can't go inside itself.` };
    // Core names the file that changed: a file whose links it would update, or the file being
    // moved. A folder being moved, or its new place, gives no file, so those say "something".
    case "stale-links":
      return changedAfterPreview(rename, conflict.path);
    case "stale-source":
      return changedAfterPreview(rename, folder ? undefined : from);
    case "stale-target":
      return changedAfterPreview(rename);
    default:
      return {
        message: `Unable to ${verb} ${code(from)}: ${reason(conflict.message)}.`,
      };
  }
}

/** The item is in `.nido` or a `.git`, or Core didn't say which name it refused. */
const protectedItem = (verb: string): MoveError => ({
  message: `Unable to ${verb}: Items in \`.nido\` or \`.git\` can't be ${verb}d.`,
});

/** A run Core refused because `path`, or something it can't name, changed since it planned. */
export const changedAfterPreview = (rename: boolean, path?: string): MoveError => ({
  message: `Unable to ${verbOf(rename)}: ${path === undefined ? "something" : code(path)} changed just now. Try again.`,
});

/** Several errors as one, a sentence per line, such as a line per changed file. */
export function joinErrors(errors: readonly MoveError[]): MoveError | null {
  if (errors.length === 0) return null;
  return {
    message: [...new Set(errors.map((error) => error.message))].join("\n"),
  };
}

/** A name typed into Rename's or Move's field that has a `/`, which would put the item elsewhere. */
export const nameHasSlash = (rename: boolean) =>
  `Unable to ${verbOf(rename)}: a name can't have \`/\` in it.`;

export const NAME_HAS_SLASH = nameHasSlash(true);

function verbOf(rename: boolean) {
  return rename ? "rename" : "move";
}

/** The API no longer has the preview: it was made over an hour ago, or the API restarted. */
export const previewGone = (rename: boolean): MoveError => ({
  message: `Unable to ${verbOf(rename)}: it took too long to start. Try again.`,
});

/**
 * A request about `from` that failed. A lost connection shows nothing here: the page's
 * `ConnectionNotice` says so.
 */
export function requestError(error: unknown, from: string, rename: boolean): MoveError | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "move-not-found") return previewGone(rename);
    // Already a whole sentence: "Unable to move: another move is running in this Nest."
    if (error.code === "move-running") {
      return {
        message: rename
          ? error.message.replace(/^Unable to move:/, "Unable to rename:")
          : error.message,
      };
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    message: `Unable to ${verbOf(rename)} ${code(from)}: ${reason(message)}.`,
  };
}

/** A plan or run that threw, with Core's message when it gave one, else its code. */
export function failedError(
  from: string,
  error: { code: string; message?: string },
  rename: boolean,
): MoveError {
  return {
    message: `Unable to ${verbOf(rename)} ${code(from)}: ${reason(error.message ?? error.code)}.`,
  };
}

type Interrupted = Extract<MovePreview, { state: "interrupted" }>;

/**
 * A run that stopped. Stopped while copying, it was undone. Stopped later, it's left to finish,
 * which the Nest's notice offers.
 */
export function interruptedError(
  { from, to, recovery, message }: Interrupted,
  rename: boolean,
): MoveError {
  return recovery === "rolled-back"
    ? {
        message: `Unable to ${verbOf(rename)}: ${reason(message)}. Nothing was changed.`,
      }
    : { message: `A move from ${code(from)} to ${code(to)} didn't finish.` };
}

/** "Renamed `notes.txt` to `meeting-notes.txt`", the names only. */
export const renamed = (from: string, to: string) =>
  `Renamed ${code(baseName(from))} to ${code(baseName(to))}`;

/** "Moved `resources/notes.txt` to `archive/notes.txt`", paths from the Nest's top. */
export const moved = (from: string, to: string) => `Moved ${code(from)} to ${code(to)}`;
