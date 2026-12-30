/** Undoes a recorded block move. */

import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { ChangeSender } from "../change-sender.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { rewritePageFile, type PageRewrite } from "../page-edit/page-file-save.js";
import { snapshotDigestAt } from "../transfer-snapshot.js";
import type { TransferAuthority } from "../transfer-types.js";
import { undoText } from "../undo/undo-text.js";
import { UndoError } from "../undo/undo-types.js";
import { writeBlockMoveRecord, type BlockMoveRecord } from "./block-move-record.js";
import {
  BLOCK_MOVE_TEXTS_DAYS,
  deleteBlockMoveTexts,
  readBlockMoveTexts,
  writeBlockMoveTexts,
  type ChangedPage,
} from "./block-move-texts.js";
import { readPage } from "./move-blocks.js";
import { takeBackChange } from "./take-back-change.js";

/** Separate unchanged new pages from those that may have changed. Skip missing pages. */
export async function createdPages(nestRoot: string, { created }: BlockMoveRecord) {
  const unchanged: string[] = [];
  const changed: string[] = [];
  for (const { path, digest } of created) {
    const at = join(nestRoot, ...path.split("/"));
    if ((await nodeFileSystem.stat(at)) === null) continue;
    const now = await snapshotDigestAt(nodeFileSystem, at);
    (digest !== null && now === digest ? unchanged : changed).push(path);
  }
  return { unchanged, changed };
}

const OPPOSITE: Record<ChangedPage["role"], ChangedPage["role"]> = {
  source: "target",
  target: "source",
  link: "link",
};

/**
 * Return the saved pages or throw an undo error if the text expired or was cleared before permanent
 * deletion.
 */
async function savedPages(nestRoot: string, id: string): Promise<ChangedPage[]> {
  const texts = await readBlockMoveTexts(nestRoot, id);
  if (texts === null) throw new UndoError("too-old", undoText.textsDeleted(BLOCK_MOVE_TEXTS_DAYS));
  if (texts.deletedPage !== null) {
    throw new UndoError("deleted", undoText.pageDeleted(texts.deletedPage));
  }
  return texts.pages;
}

/**
 * What the undo writes in each page. It throws when the blocks have no place to go back to, or when
 * the other page doesn't have them any more: they may be back already. A page that keeps the
 * blocks because they were edited there is left out, as is a page whose link changed.
 */
export async function planBlockMoveUndo(
  nestRoot: string,
  record: BlockMoveRecord,
): Promise<ChangedPage[]> {
  const pages = await savedPages(nestRoot, record.id);
  const [firstNew] = record.created;
  const { unchanged, changed } = await createdPages(nestRoot, record);
  if (firstNew !== undefined && unchanged.length + changed.length === 0) {
    throw new UndoError("changed", undoText.changed(firstNew.path));
  }
  const plan: ChangedPage[] = [];
  for (const { path, role, ...change } of pages) {
    const page = await readPage(nestRoot, path).catch(() => null);
    const back = page === null ? null : takeBackChange(page.text, change, mdastParser);
    if (page !== null && back !== null && "text" in back) {
      plan.push({ path, role: OPPOSITE[role], before: page.text, after: back.text });
    } else if (
      role === "source" ||
      (role === "target" && (back === null || ("refused" in back && back.refused === "gone")))
    ) {
      throw new UndoError("changed", undoText.changed(path));
    }
  }
  return plan;
}

/** The undo wrote a page and then stopped. `id` lets it go on. */
export class BlockMoveUndoStopped extends Error {
  constructor(
    readonly id: string,
    message: string,
  ) {
    super(message);
    this.name = "BlockMoveUndoStopped";
  }
}

/**
 * `there`: the page has what the undo planned, as after a stop. `changed`: the page changed and
 * nothing was written. When `resumed`, a page edited after the stop still loses the blocks, unless
 * they were edited too.
 */
async function writePlanned(nestRoot: string, page: ChangedPage, resumed: boolean) {
  const rewrite = ({ text }: { text: string }): PageRewrite<"written", "there" | "changed"> => {
    if (text === page.after) return { answer: "there" };
    if (text === page.before) return { write: page.after, saved: "written" };
    if (!resumed) return { answer: "changed" };
    const change = { before: page.after, after: page.before };
    const back = takeBackChange(text, change, mdastParser);
    if ("refused" in back) return { answer: back.refused === "gone" ? "there" : "changed" };
    // Blocks that were put back and edited since would come back twice.
    return page.role === "source" ? { write: back.text, saved: "written" } : { answer: "changed" };
  };
  const result = await rewritePageFile(nestRoot, page.path, false, {}, rewrite).catch(() => null);
  if (result === null || "status" in result) return "failed";
  return "saved" in result ? result.saved : result.answer;
}

/** Whether the undo took the blocks out of this page before it stopped. */
async function hasLeft(nestRoot: string, page: ChangedPage): Promise<boolean> {
  const now = await readPage(nestRoot, page.path).catch(() => null);
  if (now === null) return true;
  const back = takeBackChange(now.text, { before: page.after, after: page.before }, mdastParser);
  return "refused" in back && back.refused === "gone";
}

/**
 * Restore the source before removing the destination copy so a failed undo can't lose the blocks.
 */
const ORDER: ChangedPage["role"][] = ["target", "source", "link"];

/**
 * Throws without writing if the source can't be restored. Otherwise, undo the destination and link
 * edits. List destinations that couldn't be updated in `kept` and record the changes so the move can
 * be redone.
 *
 * `onStart` receives the undo's ID before the first page is written. Pass it as `resume` to continue
 * after a stop. If the source was edited in the meantime, `areBack` is false, and the destination
 * keeps the blocks and the links to them.
 */
export async function undoBlockMove(
  nestRoot: string,
  record: BlockMoveRecord,
  options: {
    authority: TransferAuthority;
    sender?: ChangeSender;
    now: () => Date;
    resume: string | null;
    onStart: (id: string) => Promise<void>;
  },
): Promise<{ record: BlockMoveRecord; areBack: boolean; kept: string[] }> {
  const { resume } = options;
  const plan =
    resume === null
      ? await planBlockMoveUndo(nestRoot, record)
      : await savedPages(nestRoot, resume);
  const id = resume ?? (await writeBlockMoveTexts(nestRoot, plan, options.now()));
  if (resume === null) await options.onStart(id);

  const done: ChangedPage[] = [];
  let areBack = true;
  for (const page of ORDER.flatMap((role) => plan.filter((each) => each.role === role))) {
    if (page.role === "source" && !areBack) {
      if (await hasLeft(nestRoot, page)) done.push(page);
      continue;
    }
    if (page.role === "link" && !areBack && !done.some(({ role }) => role === "source")) continue;
    const result = await writePlanned(nestRoot, page, resume !== null);
    if (result === "written" || result === "there") done.push(page);
    else if (page.role === "target") {
      if (resume === null) {
        await deleteBlockMoveTexts(nestRoot, id);
        throw new UndoError("changed", undoText.changed(page.path));
      }
      areBack = false;
    }
  }
  const kept = record.pages
    .filter(({ path, role }) => role === "target" && !done.some((page) => page.path === path))
    .map(({ path }) => path);
  try {
    return { record: await writeBlockMoveRecord(nestRoot, id, done, [], options), areBack, kept };
  } catch (error) {
    throw new BlockMoveUndoStopped(id, error instanceof Error ? error.message : String(error));
  }
}
