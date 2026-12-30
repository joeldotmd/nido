import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { createId, isValidUuidv7 } from "../../utils/id.js";
import type { ChangedPage } from "../block-move/block-move-texts.js";
import { ensureManagedDirectory } from "../catalog-state.js";
import { claimChange, isChangeRunning, releaseChange } from "../change-runner.js";
import { recoverContentTransfer } from "../transfer-recovery.js";
import { findChange, UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  checkChange,
  hasTransferStarted,
  planChange,
  runAction,
  UndoMoveStopped,
  type UndoContext,
} from "./change-undo.js";
import { findUndoPlaces } from "./undo-places.js";
import { undoText } from "./undo-text.js";
import type { UndoPlaces } from "../content-contract.js";
import {
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  UndoError,
  UndoJournalSchema,
  type UndoChangeOptions,
  type UndoJournal,
  type UndoRecord,
  type UndoResult,
  type UnfinishedUndo,
} from "./undo-types.js";

async function writeJson(nestRoot: string, relativeDir: string, id: string, value: unknown) {
  const folder = await ensureManagedDirectory(nodeFileSystem, nestRoot, relativeDir);
  await writeTextAtomic(
    nodeFileSystem,
    join(folder, `${id}.json`),
    `${JSON.stringify(value, null, 2)}\n`,
  );
}

const journalPath = (nestRoot: string, id: string) =>
  join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"), `${id}.json`);

/** The journal of an undo that hasn't finished, or null when none has this ID. */
async function readJournal(nestRoot: string, id: string): Promise<UndoJournal | null> {
  if (!isValidUuidv7(id)) return null;
  let text: string;
  try {
    text = await readRegularFile(journalPath(nestRoot, id));
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return null;
    throw error;
  }
  const journal = UndoJournalSchema.parse(JSON.parse(text));
  return journal.id === id ? journal : null;
}

/** Clear the runner after an interruption. A completed undo has already removed its journal. */
async function releaseUndo(nestRoot: string, id: string): Promise<void> {
  try {
    const journal = await readJournal(nestRoot, id);
    if (journal?.runner) {
      await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, { ...journal, runner: null });
    }
  } catch {
    // Preserve the undo result even if the journal still names this process until it exits.
  } finally {
    releaseChange(id);
  }
}

/**
 * Runs the journal's actions not done yet, saving it after each. Save the move ID before each move
 * so recovery can find it after a crash. On success, write the undo record and remove the journal.
 * If a step fails before anything changes, remove the journal and propagate the error. If any step
 * completed or a move stopped partway, keep the journal for `recoverUndo` and throw `incomplete`
 * with the completed steps.
 */
async function runJournal(
  journal: UndoJournal,
  context: UndoContext,
  recovered: boolean,
  options: UndoChangeOptions,
): Promise<UndoResult> {
  const { nestRoot } = context;
  const aroundStep = options.aroundStep ?? ((_action, run) => run());
  const saveJournal = () =>
    writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, journal.id, journal);
  const beforeMove = async (transferId: string) => {
    journal.pendingTransferId = transferId;
    await saveJournal();
    options.onMove?.(transferId);
  };
  const blocks = {
    resume: journal.pendingTransferId,
    onStart: async (id: string) => {
      journal.pendingTransferId = id;
      await saveJournal();
    },
  };
  const partial = (): UndoResult => ({
    id: journal.id,
    undid: journal.undoes,
    steps: journal.done,
  });
  try {
    for (const action of journal.actions.slice(journal.done.length)) {
      journal.done.push(
        await aroundStep(action, () => runAction(action, context, beforeMove, blocks)),
      );
      journal.pendingTransferId = null;
      await saveJournal();
    }
  } catch (error) {
    journal.pendingTransferId = error instanceof UndoMoveStopped ? error.transferId : null;
    const message = error instanceof Error ? error.message : String(error);
    if (journal.done.length === 0 && journal.pendingTransferId === null) {
      await rm(journalPath(nestRoot, journal.id), { force: true });
      throw error instanceof UndoError
        ? error
        : new UndoError("refused", undoText.refused(message));
    }
    await saveJournal().catch(() => undefined);
    throw new UndoError("incomplete", undoText.incomplete(message), partial());
  }
  const record: UndoRecord = {
    schema: "nido.undo-audit.v1",
    id: journal.id,
    principal: "local-owner",
    authority: journal.authority,
    sender: journal.sender,
    undoes: journal.undoes,
    startedAt: journal.startedAt,
    completedAt: context.now().toISOString(),
    recovered,
    steps: journal.done,
  };
  try {
    await writeJson(nestRoot, UNDO_RECORDS_RELATIVE_DIR, journal.id, record);
    await rm(journalPath(nestRoot, journal.id), { force: true });
  } catch (error) {
    // All steps finished. Keep the journal so recovery can save the record needed to redo the
    // change.
    const message = error instanceof Error ? error.message : String(error);
    throw new UndoError("incomplete", undoText.incomplete(message), partial());
  }
  return partial();
}

/**
 * Undoes the change in the Nest with this ID: a move or a rename goes back, links updated again; a
 * copy goes to the trash; a trashed item is restored, and a restored one goes back to the trash;
 * an upload's new items go to the trash and what it replaced comes back; moved blocks go back. Each
 * runs through the same checks as when a person does it. It's refused, changing nothing, when what the change left
 * changed since or something it would bring back is no longer in the trash.
 *
 * The undo is a change of its own, with its own ID and record: undoing it redoes the change. Only
 * the change with this ID is undone, never "the last change", so a caller never undoes someone
 * else's by accident. When it stops after something changed, it throws `incomplete` with the
 * undo's ID, and `recoverUndo` finishes it.
 */
export async function undoChange(
  nestRoot: string,
  id: string,
  options: UndoChangeOptions,
): Promise<UndoResult> {
  const now = options.now ?? (() => new Date());
  const change = await findChange(nestRoot, id);
  if (!change) {
    if (await readJournal(nestRoot, id).catch(() => null)) {
      throw new UndoError("unfinished", undoText.undoUnfinished(id));
    }
    throw new UndoError("not-found", undoText.notFound(id));
  }
  const context: UndoContext = {
    nestRoot,
    authority: options.authority,
    sender: options.sender,
    now,
  };
  await checkChange(change, context);
  const undoId = options.id ?? createId();
  const journal: UndoJournal = {
    schema: "nido.undo-transaction.v1",
    id: undoId,
    authority: options.authority,
    sender: options.sender ?? null,
    undoes: id,
    startedAt: now().toISOString(),
    actions: await planChange(change, context),
    done: [],
    pendingTransferId: null,
    runner: null,
  };
  try {
    journal.runner = await claimChange(undoId);
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, undoId, journal);
    return await runJournal(journal, context, false, options);
  } finally {
    await releaseUndo(nestRoot, undoId);
  }
}

/**
 * Read the completed undo or the steps saved in an unfinished journal. Return `null` if neither
 * exists. That alone can’t tell the caller whether the request arrived.
 */
export async function readUndoEnd(
  nestRoot: string,
  id: string,
): Promise<{ complete: UndoResult } | { stopped: UndoResult } | null> {
  // Read the journal first so the completion record takes precedence if the undo finishes between
  // reads.
  const journal = await readJournal(nestRoot, id);
  const complete = await readUndoResult(nestRoot, id);
  if (complete) return { complete };
  return journal && { stopped: { id, undid: journal.undoes, steps: journal.done } };
}

/**
 * Look up the item without changing any files. If there’s no undo journal, use the original change
 * to work out where to look.
 */
export async function readUndoPlaces(
  nestRoot: string,
  id: string,
  changeId: string,
): Promise<UndoPlaces | null> {
  const journal = await readJournal(nestRoot, id);
  if (journal) return findUndoPlaces(nestRoot, journal);
  const change = await findChange(nestRoot, changeId);
  if (!change) return null;
  const actions = await planChange(change, { nestRoot });
  return findUndoPlaces(nestRoot, { actions, done: [], pendingTransferId: null });
}

/**
 * Reads a completed undo from disk. Returns `null` if the ID belongs to another kind of change or
 * no completed undo has that ID.
 */
export async function readUndoResult(nestRoot: string, id: string): Promise<UndoResult | null> {
  const change = await findChange(nestRoot, id);
  if (change?.kind !== "undo") return null;
  return { id, undid: change.record.undoes, steps: change.record.steps };
}

/**
 * Lists each affected path once without changing the Nest. Moves include both paths. Trash and
 * restore actions include the item path. Returns `[]` for a title change or a block move alone, or
 * a change that can’t be undone. Returns `null` if the record is missing, which can happen while a
 * change is running.
 */
export async function readPathsUndoChanges(nestRoot: string, id: string): Promise<string[] | null> {
  const change = await findChange(nestRoot, id);
  if (!change) return null;
  const actions = await planChange(change, { nestRoot }).catch((error: unknown) => {
    if (error instanceof UndoError) return [];
    throw error;
  });
  const paths = actions.flatMap((action) => {
    if (action.action === "move") return [action.from, action.to];
    return action.action === "trash" || action.action === "restore" ? [action.path] : [];
  });
  return [...new Set(paths)];
}

/**
 * Resume an interrupted undo, finishing any pending move before the remaining steps.
 * Return null if no unfinished undo has this ID. Refuse recovery while the undo is running.
 */
export async function recoverUndo(
  nestRoot: string,
  id: string,
  options: UndoChangeOptions,
): Promise<UndoResult | null> {
  const journal = await readJournal(nestRoot, id);
  if (!journal) return null;
  // Keep this error consistent with `recoverContentTransfer`.
  if (await isChangeRunning(journal)) {
    throw new Error(`Unable to recover "${id}": it's still running.`);
  }
  const context: UndoContext = {
    nestRoot,
    authority: options.authority,
    sender: options.sender,
    now: options.now ?? (() => new Date()),
  };
  try {
    journal.runner = await claimChange(id);
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, journal);
    const pending = journal.pendingTransferId;
    const action = journal.actions[journal.done.length];
    if (pending && action?.action === "move") {
      const moved = await finishMove(nestRoot, pending, journal);
      journal.pendingTransferId = null;
      if (moved) {
        journal.done.push({ action: "move", id: pending, from: action.from, to: action.to });
      }
      await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, journal);
    }
    return await runJournal(journal, context, true, options);
  } finally {
    await releaseUndo(nestRoot, id);
  }
}

/**
 * Finishes a move the undo ran that stopped. True when it's done; false when it rolled back or
 * never started. In either case, recovery still needs to run the move.
 */
async function finishMove(nestRoot: string, transferId: string, journal: UndoJournal) {
  const partial = { id: journal.id, undid: journal.undoes, steps: journal.done };
  const change = await findChange(nestRoot, transferId);
  if (change?.kind === "transfer" && change.record.outcome === "complete") return true;
  if (change?.kind === "transfer" && change.record.outcome === "rolled-back") return false;
  if (!(await hasTransferStarted(nestRoot, transferId))) return false;
  const result = await recoverContentTransfer(nestRoot, transferId).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new UndoError("incomplete", undoText.incomplete(message), partial);
  });
  if (result.status === "complete") return true;
  if (result.status === "interrupted" && result.recovery === "rolled-back") return false;
  const message = result.status === "interrupted" ? result.message : "the move is blocked.";
  throw new UndoError("incomplete", undoText.incomplete(message), partial);
}

/**
 * Try to finish each stopped undo whose remaining steps need the saved text of a move in `deleted`,
 * which has the pages about to be deleted by move ID. Leave an undo alone if its blocks would go
 * back to one of those pages. Return whether any was tried. Ignore any that can't be finished.
 */
export async function finishUndosNeeding(
  nestRoot: string,
  deleted: ReadonlyMap<string, readonly Pick<ChangedPage, "role">[]>,
): Promise<boolean> {
  const deletes = (move: string, role: ChangedPage["role"]) =>
    deleted.get(move)?.some((page) => page.role === role) ?? false;
  let tried = false;
  for (const { id } of await listUnfinishedUndos(nestRoot)) {
    const journal = await readJournal(nestRoot, id).catch(() => null);
    if (journal === null) continue;
    const pending = journal.pendingTransferId;
    const undone = journal.actions
      .slice(journal.done.length)
      .flatMap((action) => (action.action === "move-blocks" ? [action.changeId] : []));
    if (![pending, ...undone].some((move) => move !== null && deleted.has(move))) continue;
    // The blocks go back to the source of the move, which is the target of its undo.
    if (pending !== null && deletes(pending, "target")) continue;
    if (undone.some((move) => deletes(move, "source"))) continue;
    tried = true;
    await recoverUndo(nestRoot, id, { authority: journal.authority }).catch(() => undefined);
  }
  return tried;
}

/** The Nest's undos that stopped partway, oldest first. A journal that can't be read is left out. */
export async function listUnfinishedUndos(nestRoot: string): Promise<UnfinishedUndo[]> {
  const folder = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const names = await readdir(folder).catch(() => []);
  const undos: UnfinishedUndo[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    const journal = await readJournal(nestRoot, name.slice(0, -".json".length)).catch(() => null);
    if (!journal) continue;
    undos.push({
      id: journal.id,
      undoes: journal.undoes,
      startedAt: journal.startedAt,
      done: journal.done.length,
      total: journal.actions.length,
    });
  }
  return undos;
}
