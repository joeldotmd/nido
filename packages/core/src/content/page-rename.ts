// Use a move to rename the folder so links by ID still work. Link the move to the title change so
// one undo restores both.

import { posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { inspectContent } from "./inspect.js";
import { ensureItemId } from "./item-identity.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { readPageTitleAndName, retitlePage } from "./page-retitle.js";
import {
  DEFAULT_PAGE_NAMING,
  isReservedName,
  nameFromTitle,
  type PageNaming,
} from "./page-names.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";
import type { ContentTransferConflict, TransferAuthority } from "./transfer-types.js";

export type PageRenameErrorCode =
  | "not-found"
  | "not-a-page"
  | "no-title"
  | "empty-title"
  | "no-name"
  | "name-taken"
  | "reserved-name"
  | "cant-edit"
  | "move-failed";

/** A rename failed or was refused. An interrupted move can leave the new title in place. */
export class PageRenameError extends Error {
  constructor(
    readonly code: PageRenameErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PageRenameError";
  }
}

export type PageRenameResult = {
  /** Current folder path relative to the Nest. */
  path: string;
  /** Use the move ID for undo if the folder moved, otherwise use the title change ID. */
  changeId: string;
  /** False if the folder name already matches, ignoring case. */
  moved: boolean;
};

export type PageRenameOptions = {
  authority: TransferAuthority;
  /** Folder naming settings. Omit to use the defaults. */
  naming?: PageNaming;
  now?: () => Date;
};

function moveMessage(path: string, conflict: ContentTransferConflict | undefined): string {
  return conflict?.code === "target-exists"
    ? `Unable to rename \`${path}\`: an item named \`${posix.basename(conflict.path)}\` already exists in this folder`
    : `Unable to rename \`${path}\`: ${conflict?.message ?? "the folder couldn't be moved"}`;
}

/**
 * Save the trimmed title and derive the folder name with `nameFromTitle`. Keep the folder and saved
 * name if the names match ignoring case. Refuse taken names without numbering them. Use `nido move`
 * to rename a standalone Markdown file.
 */
export async function renamePage(
  nestRoot: string,
  path: string,
  title: string,
  options: PageRenameOptions,
): Promise<PageRenameResult> {
  const fs = nodeFileSystem;
  const entry = await inspectContent(nestRoot, path, { fs }).catch(() => null);
  if (entry === null || !("kind" in entry)) {
    throw new PageRenameError(
      "not-found",
      `Unable to rename \`${path}\`: the page couldn't be found`,
    );
  }
  if (entry.kind !== "page") {
    throw new PageRenameError("not-a-page", `Unable to rename \`${path}\`: this item isn't a page`);
  }
  if (entry.representation !== "page-container") {
    throw new PageRenameError(
      "no-title",
      `Unable to rename \`${path}\`: use \`nido move\` to rename a standalone Markdown file`,
    );
  }
  const typed = title.trim();
  if (typed === "") {
    throw new PageRenameError("empty-title", `Unable to rename \`${path}\`: the title is empty`);
  }
  const naming = options.naming ?? DEFAULT_PAGE_NAMING;
  const name = nameFromTitle(typed, naming);
  if (name === null) {
    throw new PageRenameError(
      "no-name",
      `Unable to rename \`${path}\`: “${typed}” would leave the folder name empty`,
    );
  }

  const folder = await resolveSafeContentMutationTarget(fs, nestRoot, entry.path);
  const current = posix.basename(folder.relativePath);
  const read = () => readPageTitleAndName(nestRoot, folder.relativePath).catch(() => null);
  let saved = await read();
  if (saved === null) {
    // Try assigning an ID as we would when opening a page without a `nido:` block.
    await ensureItemId(nestRoot, folder.relativePath).catch(() => null);
    saved = await read();
  }
  const cantEdit = () =>
    new PageRenameError(
      "cant-edit",
      `Unable to rename \`${path}\`: the page title couldn't be updated`,
    );
  if (saved === null) throw cantEdit();
  const retitle = (next: { title: string; name: string | null }) =>
    retitlePage(nestRoot, folder.relativePath, next, options).catch(() => {
      throw cantEdit();
    });

  // A change in capitalization alone leaves the folder and saved name untouched.
  // Compare the names derived from both titles too. A numbered folder can have a suffix that
  // neither title produces.
  const sameName = (other: string | null) => other?.toLowerCase() === name.toLowerCase();
  if (sameName(current) || (saved.title !== null && sameName(nameFromTitle(saved.title, naming)))) {
    const record = await retitle({ title: typed, name: saved.name });
    return { path: folder.relativePath, changeId: record.id, moved: false };
  }

  const parent = posix.dirname(folder.relativePath);
  const target = parent === "." ? name : posix.join(parent, name);
  if (isReservedName(name)) {
    throw new PageRenameError(
      "reserved-name",
      `Unable to rename \`${path}\`: \`${name}\` is a reserved name on Windows`,
    );
  }
  if (await fs.stat(posix.join(nestRoot, target))) {
    throw new PageRenameError(
      "name-taken",
      `Unable to rename \`${path}\`: an item named \`${name}\` already exists in this folder`,
    );
  }

  const record = await retitle({ title: typed, name });
  // Try to restore the previous title if the move is blocked or rolls back.
  let keepTitle = false;
  try {
    const plan = await planContentTransfer("move", nestRoot, folder.relativePath, nestRoot, target);
    if (plan.status !== "ready") {
      throw new PageRenameError(
        plan.conflicts[0]?.code === "target-exists" ? "name-taken" : "move-failed",
        moveMessage(path, plan.conflicts[0]),
      );
    }
    const result = await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: options.authority,
      retitleId: record.id,
    });
    if (result.status === "blocked") {
      throw new PageRenameError("move-failed", moveMessage(path, result.conflicts[0]));
    }
    if (result.status !== "complete") {
      // Keep the new title if recovery still needs to finish the move.
      keepTitle = result.recovery !== "rolled-back";
      throw new PageRenameError("move-failed", `Unable to rename \`${path}\`: ${result.message}`);
    }
    return { path: target, changeId: result.id, moved: true };
  } catch (error) {
    if (!keepTitle) {
      await retitlePage(nestRoot, folder.relativePath, saved, options).catch(() => undefined);
    }
    throw error;
  }
}
