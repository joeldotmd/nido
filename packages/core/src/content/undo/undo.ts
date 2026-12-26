import { readdir, rm } from "node:fs/promises";
import { join, posix } from "node:path";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { createId, isValidUuidv7 } from "../../utils/id.js";
import { ensureManagedDirectory } from "../catalog-state.js";
import { recoverContentTransfer } from "../transfer-recovery.js";
import { findChange, UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  checkChange,
  planChange,
  runAction,
  UndoMoveStopped,
  type UndoContext,
} from "./change-undo.js";
import { undoText } from "./undo-text.js";
import {
  UndoError,
  UndoJournalSchema,
  type UndoChangeOptions,
  type UndoJournal,
  type UndoRecord,
  type UndoResult,
  type UnfinishedUndo,
} from "./undo-types.js";

export const UNDO_TRANSACTIONS_RELATIVE_DIR = posix.join(".nido", "transactions", "undos");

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

/**
 * Runs the journal's actions not done yet, saving it after each. Done, it writes the undo's record
 * and removes the journal. When an action refuses or fails before anything changed, the journal
 * goes and the error passes on; after something changed, the journal stays, for `recoverUndo`,
 * and it throws `incomplete` with the steps that ran.
 */
async function runJournal(
  journal: UndoJournal,
  context: UndoContext,
  recovered: boolean,
): Promise<UndoResult> {
  const { nestRoot } = context;
  const partial = (): UndoResult => ({
    id: journal.id,
    undid: journal.undoes,
    steps: journal.done,
  });
  try {
    for (const action of journal.actions.slice(journal.done.length)) {
      journal.done.push(await runAction(action, context));
      await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, journal.id, journal);
    }
  } catch (error) {
    if (error instanceof UndoMoveStopped) journal.pendingTransferId = error.transferId;
    const message = error instanceof Error ? error.message : String(error);
    if (journal.done.length === 0 && journal.pendingTransferId === null) {
      await rm(journalPath(nestRoot, journal.id), { force: true });
      throw error instanceof UndoError
        ? error
        : new UndoError("refused", undoText.refused(message));
    }
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, journal.id, journal).catch(
      () => undefined,
    );
    throw new UndoError("incomplete", undoText.incomplete(message), partial());
  }
  const record: UndoRecord = {
    schema: "nido.undo-audit.v1",
    id: journal.id,
    principal: "local-owner",
    authority: journal.authority,
    undoes: journal.undoes,
    startedAt: journal.startedAt,
    completedAt: context.now().toISOString(),
    recovered,
    steps: journal.done,
  };
  await writeJson(nestRoot, UNDO_RECORDS_RELATIVE_DIR, journal.id, record);
  await rm(journalPath(nestRoot, journal.id), { force: true });
  return partial();
}

/**
 * Undoes the change in the Nest with this ID: a move or a rename goes back, links updated again; a
 * copy goes to the trash; a trashed item is restored, and a restored one goes back to the trash;
 * an upload's new items go to the trash and what it replaced comes back. Each runs through the
 * same checks as when a person does it. It's refused, changing nothing, when what the change left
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
  const context: UndoContext = { nestRoot, authority: options.authority, now };
  await checkChange(change, context);
  const journal: UndoJournal = {
    schema: "nido.undo-transaction.v1",
    id: createId(),
    authority: options.authority,
    undoes: id,
    startedAt: now().toISOString(),
    actions: await planChange(change, context),
    done: [],
    pendingTransferId: null,
  };
  await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, journal.id, journal);
  return runJournal(journal, context, false);
}

/**
 * Finishes the undo with this ID that stopped partway, as `nido recover` finishes a move: a move
 * it ran that stopped is finished first, then the actions left run. Null when no unfinished undo
 * has this ID.
 */
export async function recoverUndo(
  nestRoot: string,
  id: string,
  options: UndoChangeOptions,
): Promise<UndoResult | null> {
  const journal = await readJournal(nestRoot, id);
  if (!journal) return null;
  const context: UndoContext = {
    nestRoot,
    authority: options.authority,
    now: options.now ?? (() => new Date()),
  };
  const pending = journal.pendingTransferId;
  const action = journal.actions[journal.done.length];
  if (pending && action?.action === "move") {
    const moved = await finishMove(nestRoot, pending, journal);
    journal.pendingTransferId = null;
    if (moved) journal.done.push({ action: "move", id: pending, from: action.from, to: action.to });
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, journal.id, journal);
  }
  return runJournal(journal, context, true);
}

/** Finishes a move the undo ran that stopped. True when it's done; false when it rolled back. */
async function finishMove(nestRoot: string, transferId: string, journal: UndoJournal) {
  const partial = { id: journal.id, undid: journal.undoes, steps: journal.done };
  const change = await findChange(nestRoot, transferId);
  if (change?.kind === "transfer" && change.record.outcome === "complete") return true;
  if (change?.kind === "transfer" && change.record.outcome === "rolled-back") return false;
  const result = await recoverContentTransfer(nestRoot, transferId).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new UndoError("incomplete", undoText.incomplete(message), partial);
  });
  if (result.status === "complete") return true;
  if (result.status === "interrupted" && result.recovery === "rolled-back") return false;
  const message = result.status === "interrupted" ? result.message : "the move is blocked.";
  throw new UndoError("incomplete", undoText.incomplete(message), partial);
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
