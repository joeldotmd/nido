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

/** Names the item inside the source that can't be read. The error has its absolute path. */
function permissionReason(message: string, { typedPath, absolutePath }: AskedTransfer): string {
  const denied = /'(.+)'$/u.exec(message)?.[1];
  const inside = denied === undefined ? "" : relative(absolutePath, denied).split(sep).join("/");
  if (inside === "" || inside.startsWith("../") || inside === ".." || isAbsolute(inside)) {
    return "permission denied";
  }
  // Core first looks for `.git` in the source. If even that fails, the source itself is closed.
  if (inside === ".git" && message.includes(" lstat ")) return "permission denied";
  const shown = code(`${typedPath.replace(/[/\\]+$/u, "")}/${inside}`);
  return `you don't have permission to read ${shown}`;
}

/** Some filesystem checks return only a diagnostic. Translate the ones we recognize. */
function uncheckedReason(message: string, asked: AskedTransfer): string {
  const { typedPath } = asked;
  if (/^(EACCES|EPERM)\b/u.test(message)) return permissionReason(message, asked);
  const path = /: "([^"]*)"$/u.exec(message)?.[1];
  // Snapshot paths are relative to the source. "." means the source itself.
  const inside = path === undefined || path === "." ? null : code(path);
  if (message.includes("source tree contains a filesystem symlink")) {
    return inside ? `${inside} is a symlink` : "it's a symlink";
  }
  if (message.includes("contains an unsupported")) {
    return inside ? `${inside} isn't a file or folder` : "it isn't a file or folder";
  }
  if (message.startsWith("Protected .nido content")) {
    return `${inside ?? code(".nido")} is protected`;
  }
  if (message.includes("changed during inspection")) {
    return `${inside ?? "it"} changed while it was being read. Try again.`;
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
      return "it doesn't exist anymore";
    case "source-protected":
      return `items in \`.nido\` or \`.git\` can't be ${moved}`;
    case "source-symlink":
      return "it's a symlink";
    case "source-invalid-reference":
      return "the reference couldn't be read";
    case "source-unsupported":
      return "it isn't a file or folder";
    case "source-read-only":
      return "you don't have permission to change the folder it's in";
    case "source-unsafe":
    case "source-tree-unsafe":
    case "source-unreadable":
    case "target-unsafe":
      return uncheckedReason(message, asked);
    case "source-target-overlap":
      return message.includes("replaces")
        ? "it would replace itself or a folder it's in"
        : `a folder can't be ${moved} into itself`;
    case "source-identity-conflict":
      return `the saved ID for ${shown} couldn't be verified`;
    case "target-identity-conflict":
      return `the destination Nest already has an ID record that conflicts with ${shown}`;
    case "copy-would-duplicate-identity":
      return `the \`nido:\` block in ${shown} can't be read, so the copy can't get its own ID`;
    case "copy-would-duplicate-chat":
      return "chat transcripts can't be copied";
    case "target-protected":
      if (protectedName?.ownName) return `${code(protectedName.name)} is a reserved name`;
      return `items can't be ${moved} into ${protectedName ? code(protectedName.name) : "`.nido` or `.git`"}`;
    case "target-exists":
    case "target-taken":
      return nameTakenText(path);
    case "target-parent-missing":
      // Planning reports the parent folder. The final check reports the full destination path.
      return `the folder ${code(failedCheck ? parent : path)} doesn't exist`;
    case "target-parent-not-directory":
      return `${shown} is a file`;
    case "target-read-only":
      return `you don't have permission to change ${folder}`;
    case "target-not-in-nest":
      return `${shown} isn't in a Nest`;
    case "target-nest":
      return `${folder} is no longer in the same Nest`;
    case "links-missing":
      return `the file ${shown} couldn't be found. Try again.`;
    case "links-changed":
    case "stale-links":
      return `${shown} has changed on disk. Try again.`;
    case "source-changed":
      return "it has changed on disk. Try again.";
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
  const lines = conflicts.map(
    (conflict) =>
      `Unable to ${asked.operation} ${code(asked.typedPath)}: ${reason(conflict, asked)}`,
  );
  return [...new Set(lines)];
}
