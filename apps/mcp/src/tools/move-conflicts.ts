import { lstat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  fileErrorCode,
  isPermissionError,
  ProtectedContentPathError,
  type ContentTransferConflict,
  type ContentTransferPlan,
} from "@nido/core";
import { ChangeFailedError } from "../change-work.js";
import { NestBusyError } from "../nest-turn.js";
import { PlaceError, toolError } from "./place.js";

/** Why a move can't go ahead, and what the agent can do about it. */
type Words = {
  reason: string;
  next?: string;
  /** The affected item, when Core's own path doesn't name it. */
  path?: string;
};

/** A path the tools refuse before Core plans the move. */
export class MoveRefusedError extends Error {
  constructor(readonly words: Words) {
    super(words.reason);
  }
}

export type MoveConflict = { code: string; path: string; message: string };

export const doMoveByHand = "Tell the user what to move and where so they can do it themselves.";
const tellWhichItem = "Tell the user which item you couldn't move.";
const tellWhichFolder = "Tell the user which folder you couldn't move.";

const symlink: Words = { reason: "Symlinks can't be moved with this tool.", next: doMoveByHand };
const throughSymlink: Words = {
  reason: "The path goes through a symlink.",
  next: "Give the absolute path to the item or folder it points to.",
};
const notPermitted: Words = {
  reason: "Permission denied.",
  next: "Tell the user which path you couldn't move.",
};
const unverified: Words = {
  reason: "The move couldn't be verified.",
  next: "Preview the move again.",
};
const unknown: Words = {
  reason: "The move couldn't go ahead.",
  next: "Tell the user which item you couldn't move and show them this error.",
};
export const inRepository: Words = {
  reason: "This tool can't move items into, out of, or within a repository.",
  next: doMoveByHand,
};
const unsupported: Words = {
  reason: "Only files and folders can be moved with this tool.",
  next: tellWhichItem,
};
export const relativePath: Words = {
  reason: "The path is relative.",
  next: "Give an absolute path that starts with a Nest's path from `list_roots`.",
};
export const outsideNests = (path: string): Words => ({
  reason: `\`${path}\` isn't in any of the user's Nests.`,
  next: "Use `list_roots` to see the user's Nests.",
});

const protectedSource = (path: string): Words => {
  const name = path.split("/").find((part) => /^\.(git|nido)$/iu.test(part));
  return {
    reason: `Items in ${name ? `\`${name}\`` : "`.nido` or `.git`"} can't be moved with this tool.`,
    next: tellWhichItem,
  };
};
const protectedTarget = (name?: string): Words =>
  name
    ? {
        reason: `Items can't be moved into \`${name}\`.`,
        next: `Give a \`to\` path outside \`${name}\`.`,
      }
    : {
        reason: "Items can't be moved into `.nido` or `.git`.",
        next: "Give a `to` path outside both folders.",
      };

const isPage = ({ source }: ContentTransferPlan) =>
  source !== null && "kind" in source && source.kind === "page";

/** Both ends of a plan as absolute paths. */
export const planPaths = (plan: ContentTransferPlan) => ({
  from: resolve(plan.sourceRootPath, plan.sourcePath),
  to: resolve(plan.targetRootPath, plan.targetPath),
});

const within = (folder: string, path: string) => {
  const inside = relative(folder, path).split(sep).join("/");
  return inside === ".." || inside.startsWith("../") || isAbsolute(inside) ? null : inside;
};

function permissionWords(message: string, from: string): Words {
  const path = /'(.+)'$/u.exec(message)?.[1];
  const inside = path && within(from, path);
  // A failed `.git` lookup can mean the source folder itself is inaccessible.
  if (!path || !inside || (inside === ".git" && message.includes(" lstat "))) return notPermitted;
  return {
    reason: `You don't have permission to read \`${path}\`.`,
    next: "Tell the user which path you couldn't read.",
    path,
  };
}

/** Some of Core's filesystem checks return only a diagnostic. Translate the ones we recognize. */
function uncheckedWords(message: string, from: string): Words {
  if (/^(EACCES|EPERM)\b/u.test(message)) return permissionWords(message, from);
  if (/^ENOENT\b/u.test(message) || message.includes("changed during inspection"))
    return unverified;
  const named = /: "([^"]*)"$/u.exec(message)?.[1];
  // These paths are relative to the source. "." means the source itself.
  const path = named === undefined || named === "." ? null : join(from, named);
  const contents = (reason: string, next: string): Words =>
    path ? { reason, next, path } : unknown;
  if (/source (tree contains|cannot be) a filesystem symlink/u.test(message))
    return path
      ? contents(`This folder contains a symlink at \`${path}\`.`, doMoveByHand)
      : symlink;
  if (message.includes("contains an unsupported"))
    return path
      ? contents(`This folder contains \`${path}\`, which isn't a file or folder.`, tellWhichFolder)
      : unsupported;
  if (message.startsWith("Protected .nido content"))
    return contents(
      `This folder contains \`${path ?? join(from, ".nido")}\`, which can't be moved with this tool.`,
      tellWhichFolder,
    );
  if (message.includes("traverses a symlink")) return throughSymlink;
  return unknown;
}

async function takenWords(to: string): Promise<Words> {
  const there = await lstat(to).catch(() => null);
  const kind = there?.isDirectory() ? "folder" : there?.isFile() ? "file" : "item";
  const start = kind === "item" ? "An item" : `A ${kind}`;
  return {
    reason: `${start} with this name already exists in that location.`,
    next: `Ask the user whether to add a number to the new name (\`ifTaken: "keep-both"\`) or move the existing ${kind} to the trash (\`ifTaken: "replace"\`). Never choose \`replace\` yourself.`,
  };
}

async function wordsFor(
  { code, reason, message, path, protectedName }: ContentTransferConflict,
  plan: ContentTransferPlan,
): Promise<Words> {
  const { from, to } = planPaths(plan);
  const folder = dirname(to);
  switch (reason ?? code) {
    case "source-not-found":
      return {
        reason: "The path wasn't found.",
        next: "Use `list_directory` to list the parent folder.",
      };
    case "source-missing":
      return { reason: `The item no longer exists at \`${from}\`.` };
    case "source-protected":
      return protectedSource(path);
    case "source-symlink":
      return symlink;
    case "source-invalid-reference":
      return {
        reason: "This reference file couldn't be read.",
        next: "Tell the user which file you couldn't move.",
      };
    case "source-unsupported":
      return unsupported;
    case "source-read-only":
      return {
        reason: `You don't have permission to change the folder that contains \`${from}\`.`,
        next: "Ask the user to make that folder writable.",
      };
    case "source-unsafe":
    case "source-tree-unsafe":
    case "source-unreadable":
    case "target-unsafe":
      return uncheckedWords(message, from);
    case "source-target-overlap":
      return message.includes("replaces")
        ? {
            reason: "An item can't replace itself or a folder that contains it.",
            next: "Give a different `to`.",
          }
        : {
            reason: "A folder can't be moved into itself.",
            next: "Give a `to` path outside this folder.",
          };
    case "source-identity-conflict":
      return {
        reason: `The saved ID for \`${join(plan.sourceNestRootPath ?? plan.sourceRootPath, path)}\` is missing, out of date, or duplicated.`,
        next: tellWhichItem,
      };
    case "target-identity-conflict":
      if (isPage(plan) && message.includes("already has a conflicting ID"))
        return {
          reason: "A page in the destination Nest already has this page's ID.",
          next: "Tell the user which page you couldn't move.",
        };
      return {
        reason: `A saved ID in the destination Nest conflicts with the one for \`${join(plan.nestRootPath ?? plan.targetRootPath, path)}\`.`,
        next: tellWhichItem,
      };
    case "target-protected":
      if (protectedName?.ownName)
        return {
          reason: `\`${protectedName.name}\` is a reserved name.`,
          next: "Give a different name in `to`.",
        };
      return protectedTarget(protectedName?.name);
    case "target-exists":
    case "target-taken":
      if (plan.replacesTarget) return { reason: "The destination changed since the preview." };
      return takenWords(to);
    case "stale-target":
      return { reason: "The destination changed since the preview." };
    case "target-parent-missing": {
      // Planning reports the parent folder. The final check reports the full destination path.
      const missing = reason ? folder : resolve(plan.targetRootPath, path);
      return {
        reason: `The folder \`${missing}\` doesn't exist.`,
        next: "Create it with `create_folder` first.",
        path: missing,
      };
    }
    case "target-parent-not-directory":
      return {
        reason: `\`${resolve(plan.targetRootPath, path)}\` isn't a folder.`,
        next: "Give a path in a folder for `to`.",
      };
    case "target-read-only":
      return {
        reason: `You don't have permission to change \`${folder}\`.`,
        next: "Ask the user to make that folder writable.",
        path: folder,
      };
    case "target-not-in-nest":
      return outsideNests(to);
    case "target-nest":
      return { reason: `\`${folder}\` is no longer in the same Nest as before.`, path: folder };
    case "source-changed":
    case "stale-source":
      return { reason: `\`${from}\` changed since the preview.` };
    case "links-changed":
    case "links-missing":
    case "stale-links": {
      const file = plan.links?.files.find((candidate) => candidate.path === path);
      const shown = join(file?.nestRootPath ?? plan.nestRootPath ?? plan.targetRootPath, path);
      return {
        reason:
          reason === "links-missing"
            ? `\`${shown}\` has links to update, but the file was moved, deleted, or replaced.`
            : `\`${shown}\` has links to update, but the file changed since the preview.`,
        path: shown,
      };
    }
    case "plan-incomplete":
    case "approval-mismatch":
      return unverified;
    default:
      return unknown;
  }
}

/**
 * Shows each conflict once, with absolute paths. A preview adds the next step to each one. After a
 * blocked move, the answer's `message` gives the next step for all of them.
 */
export async function moveConflicts(
  conflicts: readonly ContentTransferConflict[],
  plan: ContentTransferPlan,
  when: "preview" | "run",
): Promise<MoveConflict[]> {
  // A missing item can make the permission check fail too.
  const isGone = conflicts.some(({ reason }) => reason === "source-missing");
  const shown = new Map<string, MoveConflict>();
  for (const conflict of conflicts) {
    if (isGone && conflict.reason === "source-read-only") continue;
    const { reason, next, path } = await wordsFor(conflict, plan);
    const message = when === "preview" && next ? `${reason} ${next}` : reason;
    const { from, to } = planPaths(plan);
    const isSource = (conflict.reason ?? conflict.code).startsWith("source-");
    if (!shown.has(message))
      shown.set(message, { code: conflict.code, path: path ?? (isSource ? from : to), message });
  }
  return [...shown.values()];
}

/** The reason follows “Unable to move …” in the same sentence. */
function moveRefusal(from: string, { reason, next }: Words): Error {
  const start = reason.charAt(0).toLowerCase() + reason.slice(1);
  return new Error(`Unable to move \`${from}\`: ${next ? `${start} ${next}` : start}`);
}

/** Use this for a move that has no plan yet. */
export function previewError(from: string, error: unknown): Error {
  if (error instanceof ChangeFailedError) return error;
  if (error instanceof NestBusyError) {
    const running = error.running === "upload" ? "an upload" : "another change";
    return new Error(
      `Unable to move \`${from}\`: ${running} is still running in this Nest. Nothing was changed. Try again in a moment.`,
    );
  }
  if (error instanceof PlaceError) return toolError(`move \`${from}\``, error);
  if (error instanceof MoveRefusedError) return moveRefusal(from, error.words);
  if (error instanceof ProtectedContentPathError)
    return moveRefusal(from, protectedTarget(error.folder));
  if (isPermissionError(error)) return moveRefusal(from, notPermitted);
  if (fileErrorCode(error) !== undefined) return toolError(`move \`${from}\``, error);
  return moveRefusal(from, unknown);
}

export const moveError = (plan: ContentTransferPlan, error: unknown): Error =>
  previewError(planPaths(plan).from, error);
