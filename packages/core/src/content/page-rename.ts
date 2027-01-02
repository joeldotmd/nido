// Use a move to rename the folder so links by ID still work. Link the move to the title change so
// one undo restores both.

import { type ChangeSender } from "./change-sender.js";
import { posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { inspectContent } from "./inspect.js";
import { ensureItemId } from "./item-identity.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import {
  readPageTitleAndName,
  releaseRetitle,
  retitlePage,
  type RetitleRecord,
} from "./page-retitle.js";
import {
  DEFAULT_PAGE_NAMING,
  freeRenameName,
  isReservedName,
  nameFromTitle,
  type PageNaming,
} from "./page-names.js";
import type { TitleAndName } from "./page-title-write.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";
import type {
  ContentTransferConflict,
  ContentTransferPlan,
  TransferAuthority,
} from "./transfer-types.js";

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
  /** The title left in place after `move-failed`. Unset if unknown. */
  savedTitle?: "old" | "new";
  /** The blocked move plan, if available, including its conflicts. */
  blockedPlan?: ContentTransferPlan;

  constructor(
    readonly code: PageRenameErrorCode,
    message: string,
    /** The folder name derived from the title for `reserved-name` errors. */
    readonly folderName?: string,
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
  sender?: ChangeSender;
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
 * Trim the title and use `nameFromTitle` to name the folder. A change in capitalization alone
 * leaves the folder name unchanged. If the name is taken, add the next available number to
 * the folder name only. Use `nido move` to rename a standalone Markdown file.
 */
export async function renamePage(
  nestRoot: string,
  path: string,
  title: string,
  options: PageRenameOptions,
): Promise<PageRenameResult> {
  const retitles: RetitleRecord[] = [];
  try {
    return await renameKeeping(retitles, nestRoot, path, title, options);
  } finally {
    for (const record of retitles) await releaseRetitle(nestRoot, record);
  }
}

/** Keep all title changes in `retitles` until the rename ends, including any rollback. */
async function renameKeeping(
  retitles: RetitleRecord[],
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
  const retitle = (next: TitleAndName) =>
    retitlePage(nestRoot, folder.relativePath, next, options).catch(() => {
      throw cantEdit();
    });
  const retitleAsStep = async (next: TitleAndName) => {
    const record = await retitlePage(nestRoot, folder.relativePath, next, {
      ...options,
      partOfChange: true,
    });
    retitles.push(record);
    return record;
  };

  // A change in capitalization alone leaves the folder and saved name untouched.
  // Compare the names derived from both titles too. A numbered folder can have a suffix that
  // neither title produces.
  const sameName = (other: string | null) => other?.toLowerCase() === name.toLowerCase();
  if (sameName(current) || (saved.title !== null && sameName(nameFromTitle(saved.title, naming)))) {
    const record = await retitle({ title: typed, name: saved.name });
    return { path: folder.relativePath, changeId: record.id, moved: false };
  }

  if (isReservedName(name)) {
    throw new PageRenameError(
      "reserved-name",
      `Unable to rename \`${path}\`: \`${name}\` is a reserved name on Windows`,
      name,
    );
  }
  const parent = posix.dirname(folder.relativePath);
  // A Nest can move to a case-insensitive disk, so treat Notes and notes as the same name.
  const sameKey = (other: string) => other.normalize("NFC").toLowerCase();
  // Skip names that other items claimed after we read the directory.
  const lost: string[] = [];
  for (;;) {
    const listed = await fs.readdir(posix.join(nestRoot, parent));
    const free = freeRenameName(name, current, [...listed, ...lost], naming);
    if (free === null) {
      throw new PageRenameError(
        "name-taken",
        `Unable to rename \`${path}\`: no folder name was available after trying numbers 2 through 9999`,
      );
    }
    if (sameKey(free) === sameKey(current)) {
      const record = await retitle({ title: typed, name: saved.name });
      return { path: folder.relativePath, changeId: record.id, moved: false };
    }
    const target = parent === "." ? free : posix.join(parent, free);
    const renamed = await moveWithTitle(target, { title: typed, name: free }, saved);
    if (renamed !== null) return renamed;
    lost.push(free);
  }

  /**
   * Save the title, then move the folder to `target`. Return null only if another item took
   * that path and we restored the original title. The caller can then try the next number.
   */
  async function moveWithTitle(
    target: string,
    next: TitleAndName,
    before: TitleAndName,
  ): Promise<PageRenameResult | null> {
    const record = await retitleAsStep(next).catch(() => {
      throw cantEdit();
    });
    // Restore the old title if the move is blocked or rolled back.
    let keepTitle = false;
    let targetTaken = false;
    try {
      const plan = await planContentTransfer(
        "move",
        nestRoot,
        folder.relativePath,
        nestRoot,
        target,
      );
      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: options.authority,
        sender: options.sender,
        retitleId: record.id,
      });
      if (result.status === "complete") return { path: target, changeId: result.id, moved: true };
      // Recovery needs the new title to finish an interrupted move.
      keepTitle = result.status === "interrupted" && result.recovery !== "rolled-back";
      // A blocked or rolled-back move leaves nothing at the target.
      // If the path exists now, another item took it.
      targetTaken = !keepTitle && (await fs.stat(posix.join(nestRoot, target))) !== null;
      if (result.status === "blocked") {
        const error = new PageRenameError("move-failed", moveMessage(path, result.conflicts[0]));
        error.blockedPlan = plan;
        throw error;
      }
      throw new PageRenameError("move-failed", `Unable to rename \`${path}\`: ${result.message}`);
    } catch (error) {
      const known = error instanceof PageRenameError ? error : null;
      if (keepTitle) {
        if (known) known.savedTitle = "new";
        throw error;
      }
      const restored = await retitleAsStep(before).then(
        () => true,
        () => false,
      );
      // Restore the original title before retrying so undo returns to that title.
      if (targetTaken && restored) return null;
      if (known && restored) known.savedTitle = "old";
      throw error;
    }
  }
}
