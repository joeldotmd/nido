import type { ApiErrorBody, TrashRefusal } from "@nido/core/content-contract";
import { ApiError } from "@/api/api-client";
import { goneText } from "../gone-text";
import { restoreNameTaken } from "../name-taken-text";

// Use the error code and details to explain trash failures in the Web app. The CLI keeps Core’s
// message. `MessageLines` preserves line breaks between the reason and the path.

const code = (text: string) => `\`${text}\``;

const TRASH_DAMAGED =
  "The trash can't be used because `.nido/trash` isn't a folder. Check the file or link there before removing it.";

const TRASH_NOT_PREPARED = "The trash folder couldn't be prepared.";

/** The original action and the Nest name can change how the app explains the same error. */
export type TrashContext = {
  nestName: string;
  /** If Replace can’t move an item to trash, the error refers to the existing item. */
  replacing?: boolean;
  /** Replace already moved the existing item to trash. */
  replaced?: boolean;
};

/** Use `above` when the reason omits the item’s path so the path can appear on a separate line. */
type Reason = string | { above: string };

const partOfPath = (path: string) => `Part of the path to ${code(path)} isn’t a folder.`;

function systemReason(systemCode: string, path: string | null): Reason {
  switch (systemCode) {
    case "EIO":
      return { above: "The drive reported an error." };
    case "ENOSPC":
      return { above: "The disk is full." };
    case "ELOOP":
      return path === null
        ? { above: "Too many symbolic links." }
        : `The path to ${code(path)} goes through too many symbolic links.`;
    case "EMFILE":
    case "ENFILE":
      return { above: "Too many files are open." };
    case "ENOTDIR":
      if (path !== null) return partOfPath(path);
      break;
    case "EROFS":
      return { above: "The file system is read-only." };
  }
  return { above: `The file system reported an error (${code(systemCode)}).` };
}

/** `first` is the unnumbered “(restored)” path. All its numbered alternatives are taken too. */
export const namesTaken = (first: string) =>
  `The name ${code(first)} and all its numbered alternatives are taken.`;

/** Return `null` to keep Core’s message when the error details don’t match a Web message. */
function trashReason(
  errorCode: string,
  refusal: TrashRefusal,
  { nestName, replacing }: TrashContext,
): Reason | null {
  const { action, path, reason, systemCode } = refusal;
  switch (errorCode) {
    case "not-in-trash":
      return path === null
        ? "This item couldn't be found in the trash."
        : `${code(path)} couldn't be found in the trash.`;
    case "trash-damaged":
      return { above: TRASH_DAMAGED };
    case "not-confirmed":
      return action === "empty"
        ? "Confirm that you want to empty the trash."
        : "Choose Delete again and confirm that you want to delete this item.";
    case "nest-top":
      return action === "delete"
        ? "You can't delete a Nest from here."
        : "You can't move a Nest to trash.";
    case "no-nido-folder":
      return { above: "This Nest has no `.nido` folder." };
  }
  if (path === null) return null;
  const at = code(path);
  switch (errorCode) {
    case "not-found":
      return `${at} couldn't be found here.`;
    case "busy":
      return action === "restore"
        ? `Another move or upload is using the original location of ${at}.`
        : `Another move or upload is using ${at}.`;
    case "other-drive":
      return action === "restore"
        ? `You can't restore ${at} because its original location is on another drive.`
        : `You can't move ${at} to trash because it's on another drive.`;
    case "name-taken":
      return restoreNameTaken(path, nestName);
    case "no-free-name":
      return namesTaken(refusal.restoredPath ?? `${path} (restored)`);
    case "outside-root":
    case "not-permitted":
    case "failed":
      break;
    default:
      return null;
  }
  switch (reason) {
    case "outside-nest":
      return `${at} is outside this Nest.`;
    case "not-a-folder":
      return partOfPath(path);
    case "symlink":
      return `The path to ${at} goes through a symbolic link.`;
    case "nest-symlink":
      return { above: "The path to this Nest goes through a symbolic link." };
    case "nest-not-a-folder":
      return { above: "The path to this Nest doesn't lead to a folder." };
  }
  if (systemCode === "EBUSY") {
    if (action === "restore") return { above: "The item or its original location is in use." };
    return action === "trash" && replacing
      ? `The existing item ${at} is in use and couldn't be moved to trash.`
      : `${at} is in use.`;
  }
  if (systemCode === "EACCES" || systemCode === "EPERM") {
    if (action === "restore") return `You don't have permission to restore ${at}.`;
    if (action === "delete" || action === "empty")
      return `You don't have permission to delete ${at}.`;
    if (action === "trash") return `You don't have permission to move ${at} to trash.`;
    return null;
  }
  if (systemCode === "ENOENT" && reason === "trash-folder") return { above: TRASH_NOT_PREPARED };
  if (systemCode !== undefined) return systemReason(systemCode, path);
  if (errorCode !== "failed") return null;
  if (reason === "trash-folder") return { above: TRASH_NOT_PREPARED };
  if (reason === "original-folder") return `The original folder for ${at} couldn't be prepared.`;
  if (action === "trash") return `${at} couldn't be moved to trash.`;
  if (action === "restore") return `${at} couldn't be restored to its original location.`;
  return `${at} couldn't be deleted.`;
}

/** Warn about possible deletions in a folder or report the exact count for Empty trash. */
function progress({ partial, action, deleted }: TrashRefusal): string {
  if (partial) return " Some items inside it may already have been deleted.";
  if (action !== "empty" || deleted === undefined) return "";
  if (deleted === 0) return " No items were deleted in full.";
  return ` ${deleted} ${deleted === 1 ? "item was" : "items were"} deleted before the error.`;
}

/**
 * Combine the reason, any deletion progress, and the path if needed. Return `null` when the caller
 * should keep the original message.
 */
export function trashRefusalText(
  errorCode: string,
  refusal: TrashRefusal,
  context: TrashContext,
): string | null {
  const reason = trashReason(errorCode, refusal, context);
  if (reason === null) return null;
  const after =
    progress(refusal) + (context.replaced ? " The existing item was moved to trash." : "");
  if (typeof reason === "string") return reason + after;
  const below = refusal.path === null ? "" : `\n${code(refusal.path)}`;
  return reason.above + after + below;
}

function protectedText({ folder, path }: NonNullable<ApiErrorBody["error"]["protectedPath"]>) {
  // A folder can’t be inside itself.
  const isFolder = path.toLowerCase().split("/").at(-1) === folder;
  return isFolder
    ? `The folder ${code(path)} is protected.`
    : `${code(path)} is inside the protected folder ${code(folder)}.`;
}

/**
 * Prefer the path in the API response. The item may have moved since the page last read it.
 */
export function trashError(
  error: unknown,
  path: string | null,
  context: Omit<TrashContext, "replaced">,
): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof ApiError) || error.details === null) return message;
  const { code: errorCode, refusal, protectedPath, replaced } = error.details;
  const gone = goneText(error);
  if (gone !== null) return gone;
  if (protectedPath) return protectedText(protectedPath);
  if (!refusal) return message;
  const known = { ...refusal, path: refusal.path ?? path };
  return trashRefusalText(errorCode, known, { ...context, replaced }) ?? message;
}
