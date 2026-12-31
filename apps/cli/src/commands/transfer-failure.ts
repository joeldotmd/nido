import {
  restoreNameTakenText,
  type ContentTransferConflict,
  type ContentTransferOperation,
} from "@nido/core";
import { isAbsolute, posix, relative, sep } from "node:path";

/** Use the original command arguments even if the plan uses different paths. */
export type AskedTransfer = {
  operation: ContentTransferOperation;
  /** The source path as typed, including any parent folders. */
  typedPath: string;
  /** The source's absolute path. */
  absolutePath: string;
};

const code = (path: string) => `\`${path}\``;

/** `path` starts at the current folder, which can be below the Nest's top folder. */
export function nameTakenText(path: string): string {
  return path.includes("/")
    ? restoreNameTakenText(path)
    : `“${path}” already exists in the current folder.`;
}

/**
 * Paths are relative to the source. "" means the source itself.
 * null means the error names no path or one outside the source.
 */
function pathInSource(message: string, { absolutePath }: AskedTransfer): string | null {
  const named = /'(.+)'$/u.exec(message)?.[1];
  if (named === undefined) return null;
  const inside = relative(absolutePath, named).split(sep).join("/");
  return inside.startsWith("../") || inside === ".." || isAbsolute(inside) ? null : inside;
}

function permissionReason(message: string, asked: AskedTransfer): string {
  const { typedPath } = asked;
  const inside = pathInSource(message, asked);
  if (!inside) return "permission denied";
  // Core first looks for `.git` in the source. If even that fails, the source itself is closed.
  if (inside === ".git" && message.includes(" lstat ")) return "permission denied";
  const shown = code(`${typedPath.replace(/[/\\]+$/u, "")}/${inside}`);
  return `you don't have permission to read ${shown}`;
}

/** Some filesystem checks return only a diagnostic. Translate the ones we recognize. */
function uncheckedReason(message: string, asked: AskedTransfer): string {
  const { operation, typedPath } = asked;
  const moved = operation === "copy" ? "copied" : "moved";
  if (/^(EACCES|EPERM)\b/u.test(message)) return permissionReason(message, asked);
  // A file can disappear between listing the folder and reading the file.
  if (/^ENOENT\b/u.test(message)) {
    const gone = pathInSource(message, asked);
    if (gone !== null) return `${gone === "" ? "it" : code(gone)} no longer exists. Try again.`;
  }
  const path = /: "([^"]*)"$/u.exec(message)?.[1];
  // Snapshot paths are relative to the source. "." means the source itself.
  const inside = path === undefined || path === "." ? null : code(path);
  if (/source (tree contains|cannot be) a filesystem symlink/u.test(message)) {
    return inside ? `it contains a symlink, ${inside}` : `symlinks can't be ${moved}`;
  }
  if (message.includes("contains an unsupported")) {
    return inside
      ? `it contains ${inside}, which isn't a file or folder`
      : `only files and folders can be ${moved}`;
  }
  if (message.startsWith("Protected .nido content")) {
    return `it contains ${inside ?? code(".nido")}, which can't be ${moved}`;
  }
  if (message.includes("changed during inspection")) {
    return `${inside ?? "it"} no longer exists. Try again.`;
  }
  if (message.startsWith("Path escapes content root")) {
    return `${inside ?? code(typedPath)} is outside the current folder`;
  }
  if (message.includes("traverses a symlink")) {
    return `${inside ?? code(typedPath)} is inside a symlinked folder`;
  }
  return message;
}

function reason(
  {
    code: conflictCode,
    reason: failedCheck,
    message,
    path,
    protectedName,
  }: ContentTransferConflict,
  asked: AskedTransfer,
): string {
  const { operation } = asked;
  const moved = operation === "copy" ? "copied" : "moved";
  const shown = code(path);
  const parent = posix.dirname(path);
  const folder = parent === "." ? "the current folder" : code(parent);
  switch (failedCheck ?? conflictCode) {
    case "source-not-found":
      return "it doesn't exist";
    case "source-missing":
      return "it no longer exists";
    case "source-protected":
      return `items in \`.nido\` or \`.git\` can't be ${moved}`;
    case "source-symlink":
      return `symlinks can't be ${moved}`;
    case "source-invalid-reference":
      return "this reference file couldn't be read";
    case "source-unsupported":
      return `only files and folders can be ${moved}`;
    case "source-read-only":
      return "you don't have permission to change the folder that contains it";
    case "source-unsafe":
    case "source-tree-unsafe":
    case "source-unreadable":
    case "target-unsafe":
      return uncheckedReason(message, asked);
    case "source-target-overlap":
      return message.includes("replaces")
        ? "it can't replace itself or a folder that contains it"
        : `a folder can't be ${moved} into itself`;
    case "source-identity-conflict":
      return `the saved ID for ${shown} is missing, out of date, or duplicated`;
    case "target-identity-conflict":
      return `a saved ID in the destination Nest conflicts with the one for ${shown}`;
    case "copy-would-duplicate-identity":
      return `the frontmatter in ${shown} isn't valid. Fix it and try again.`;
    case "copy-would-duplicate-chat":
      return "chat transcripts can't be copied";
    case "target-protected":
      if (protectedName?.ownName)
        return `${code(protectedName.name)} is a reserved name. Choose another name.`;
      return `items can't be ${moved} into ${protectedName ? code(protectedName.name) : "`.nido` or `.git`"}`;
    case "target-exists":
    case "target-taken":
      return nameTakenText(path);
    case "target-parent-missing":
      // Planning reports the parent folder. The final check reports the full destination path.
      if (!failedCheck) return `the folder ${shown} doesn't exist`;
      return `${parent === "." ? folder : `the folder ${folder}`} no longer exists`;
    case "target-parent-not-directory":
      return `${shown} isn't a folder`;
    case "target-read-only":
      return `you don't have permission to change ${folder}`;
    case "target-not-in-nest":
      return `the destination ${shown} isn't in a Nest`;
    case "target-nest":
      return `${folder} is no longer in the same Nest as before. Try again.`;
    case "links-missing":
      return `${shown} has links to update, but it was moved, deleted, or replaced. Try again.`;
    case "links-changed":
    case "stale-links":
      return `${shown} has links to update, but it changed before the ${operation} started. Try again.`;
    case "source-changed":
      return `it changed before the ${operation} started. Try again.`;
    case "stale-source":
    case "stale-target":
    case "plan-incomplete":
    case "approval-mismatch":
      return `the ${operation} couldn't be verified. Try again.`;
  }
}

/** Show each reason once, even if several checks report it. */
export function transferFailures(
  conflicts: readonly ContentTransferConflict[],
  asked: AskedTransfer,
): string[] {
  // A missing parent folder can make the permission check fail too.
  const isGone = conflicts.some((conflict) => conflict.reason === "source-missing");
  const shown = conflicts.filter((conflict) => !(isGone && conflict.reason === "source-read-only"));
  const lines = shown.map(
    (conflict) =>
      `Unable to ${asked.operation} ${code(asked.typedPath)}: ${reason(conflict, asked)}`,
  );
  return [...new Set(lines)];
}
