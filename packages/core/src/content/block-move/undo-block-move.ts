/** Undoes a recorded block move. */

import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { ChangeSender } from "../change-sender.js";
import { buildIdMap, type IdMap } from "../id-map.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readNidoPageMetadata } from "../page-metadata.js";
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

/** Find pages by ID in the Nest at `nestRoot`. */
export type FindPages = (nestRoot: string) => Promise<IdMap>;

/**
 * Scan a Nest the first time a page isn't at its recorded path, then reuse the result. Create one
 * for each undo, so its check, plan, and steps share a scan.
 */
export function pageFinder(): FindPages {
  const found = new Map<string, Promise<IdMap>>();
  return (nestRoot) => {
    const places = found.get(nestRoot) ?? buildIdMap(nestRoot, { fresh: true });
    found.set(nestRoot, places);
    return places;
  };
}

/**
 * Separate pages that undo can safely trash from those it should keep. Count renamed or moved pages
 * as changed and use their current paths. List pages that can't be found in `gone`.
 */
export async function createdPages(
  nestRoot: string,
  { id, created }: BlockMoveRecord,
  findPages: FindPages,
) {
  const absolute = (path: string) => join(nestRoot, ...path.split("/"));
  const saved = (await readBlockMoveTexts(nestRoot, id))?.created ?? [];
  const idOf = (path: string) => saved.find((page) => page.path === path)?.id ?? null;
  const unchanged: string[] = [];
  /** `was` is the recorded path. */
  const changed: { path: string; was: string }[] = [];
  const missing: string[] = [];
  for (const { path, digest } of created) {
    if ((await nodeFileSystem.stat(absolute(path))) === null) {
      missing.push(path);
      continue;
    }
    const now = await snapshotDigestAt(nodeFileSystem, absolute(path));
    if (digest !== null && now === digest) unchanged.push(path);
    // Another page may have taken the path.
    else if (await isOtherPage(nestRoot, path, idOf(path))) missing.push(path);
    else changed.push({ path, was: path });
  }
  if (missing.length === 0) return { unchanged, changed, gone: missing };
  const places = await findPages(nestRoot);
  const gone: string[] = [];
  for (const was of missing) {
    const path = places.get(idOf(was) ?? "");
    // The ID map can still list a page that has gone.
    if (path !== undefined && (await nodeFileSystem.stat(absolute(path)))) {
      changed.push({ path, was });
    } else gone.push(was);
  }
  return { unchanged, changed, gone };
}

/** Whether the page at `path` has another ID. Without an ID on either side, it counts as the same. */
async function isOtherPage(nestRoot: string, path: string, id: string | null): Promise<boolean> {
  const page = await readPage(nestRoot, path).catch(() => null);
  const now = page === null ? null : (readNidoPageMetadata(page.text)?.id ?? null);
  return id !== null && now !== null && now !== id;
}

const OPPOSITE: Record<ChangedPage["role"], ChangedPage["role"]> = {
  source: "target",
  target: "source",
  link: "link",
};

/**
 * Return the saved text or throw an undo error if the text expired or was cleared before permanent
 * deletion.
 */
async function savedTexts(nestRoot: string, id: string) {
  const texts = await readBlockMoveTexts(nestRoot, id);
  if (texts === null) throw new UndoError("too-old", undoText.textsDeleted(BLOCK_MOVE_TEXTS_DAYS));
  if (texts.deletedPage !== null) {
    throw new UndoError("deleted", undoText.pageDeleted(texts.deletedPage));
  }
  return texts;
}

/**
 * What the undo writes in each page. It throws when the blocks have no place to go back to, or when
 * the other page doesn't have them any more: they may be back already. A page that keeps the
 * blocks because they were edited there is left out, as is a page whose link changed.
 */
export async function planBlockMoveUndo(
  nestRoot: string,
  record: BlockMoveRecord,
  findPages: FindPages,
): Promise<ChangedPage[]> {
  const { pages, created } = await savedTexts(nestRoot, record.id);
  const { gone } = await createdPages(nestRoot, record, findPages);
  const [firstGone] = gone;
  // A redo takes the blocks out again, so each page that kept a copy must still be there. An undo
  // needs one of the new pages. After a redo, the record has only those the first undo kept.
  const restores = pages.some(({ role }) => role === "source");
  if (firstGone !== undefined && (!restores || gone.length === created.length)) {
    throw new UndoError("changed", undoText.changed(firstGone));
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
    findPages: FindPages;
    resume: string | null;
    onStart: (id: string) => Promise<void>;
  },
): Promise<{ record: BlockMoveRecord; areBack: boolean; kept: string[] }> {
  const { resume, findPages } = options;
  const plan =
    resume === null
      ? await planBlockMoveUndo(nestRoot, record, findPages)
      : (await savedTexts(nestRoot, resume)).pages;
  // These stay when the others go to the trash. Record them so a redo and its undo know them.
  const { changed: staying } = await createdPages(nestRoot, record, findPages);
  // Keep the new pages, so deleting one for good clears this text too.
  const saveTexts = async () => {
    const created = (await readBlockMoveTexts(nestRoot, record.id))?.created.map((page) => ({
      ...page,
      path: staying.find(({ was }) => was === page.path)?.path ?? page.path,
    }));
    return writeBlockMoveTexts(nestRoot, plan, options.now(), created);
  };
  const id = resume ?? (await saveTexts());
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
    const created = staying.map(({ path }) => ({ path, digest: null }));
    const undone = await writeBlockMoveRecord(nestRoot, id, done, created, options);
    return { record: undone, areBack, kept };
  } catch (error) {
    throw new BlockMoveUndoStopped(id, error instanceof Error ? error.message : String(error));
  }
}
