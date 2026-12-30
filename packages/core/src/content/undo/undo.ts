import { readdir, realpath, rm } from "node:fs/promises";
import { join, posix } from "node:path";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { takeProcessLock } from "../../filesystem/process-lock.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { findNestRootById } from "../../nests/nest-details.js";
import { createId, isValidUuidv7 } from "../../utils/id.js";
import { ensureManagedDirectory } from "../catalog-state.js";
import { claimChange, isChangeRunning, releaseChange } from "../change-runner.js";
import { recoverContentTransfer } from "../transfer-recovery.js";
import { lockRecovery } from "../transfer-runner.js";
import { findChange, UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  checkChange,
  hasTransferStarted,
  planChange,
  runAction,
  UndoMoveStopped,
  type UndoContext,
} from "./change-undo.js";
import {
  changeToUndo,
  findUndoNests,
  movedBetween,
  nestRootIn,
  type UndoNests,
} from "./undo-nests.js";
import { firstChangeOf, readUndoHistory, unfinishedUndoOf } from "./undone-changes.js";
import { undoText } from "./undo-text.js";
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

/** The Nests an undo involves, the one where it runs first. */
const nestRootsOf = (nestRoot: string, nests: UndoNests | null) =>
  nests ? [nestRoot, nests.other.rootPath] : [nestRoot];

/**
 * Both Nests lock the same change in the Nest whose real path sorts first. A second attempt
 * waits for the first to finish before checking whether the change can still be undone. The lock
 * is on the change that was undone first, so an undo and a redo of it wait for each other too.
 */
async function lockChange(
  nestRoot: string,
  nests: UndoNests | null,
  changeId: string,
): Promise<() => Promise<void>> {
  const roots = nestRootsOf(nestRoot, nests);
  const first = firstChangeOf(await readUndoHistory(roots), changeId);
  const [root] = (await Promise.all(roots.map((path) => realpath(path)))).sort();
  const folder = await ensureManagedDirectory(
    nodeFileSystem,
    root!,
    UNDO_TRANSACTIONS_RELATIVE_DIR,
  );
  const release = await takeProcessLock(join(folder, `${first}.lock`), { fs: nodeFileSystem });
  return release!;
}

/**
 * Refuse while an earlier undo or redo of the same change is unfinished in either Nest. Its
 * recovery could otherwise remove what this undo moved back. Call this under `lockChange`.
 */
async function assertNoneUnfinished(nestRoot: string, nests: UndoNests | null, id: string) {
  const history = await readUndoHistory(nestRootsOf(nestRoot, nests));
  const unfinished = unfinishedUndoOf(history, id);
  if (!unfinished) return;
  throw new UndoError(
    "unfinished",
    nests && unfinished.nestRoot !== nestRoot
      ? undoText.undoUnfinishedIn(nests.other.name)
      : undoText.undoUnfinished(unfinished.id),
  );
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
 * with the completed steps. For moves between Nests, keep the journal only where undo started
 * and write the same completion record in both Nests.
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
    const other = context.nests?.other.rootPath;
    // If the other Nest is gone by now, don't recreate its `.nido`.
    if (other && (await nodeFileSystem.stat(join(other, ".nido")))?.kind === "directory") {
      await writeJson(other, UNDO_RECORDS_RELATIVE_DIR, journal.id, record);
    }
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
 * runs through the same checks as when a person does it. It's refused, changing nothing, when what
 * the change left changed since or something it would bring back is no longer in the trash.
 *
 * The undo is a change of its own, with its own ID and record: undoing it redoes the change. Only
 * the change with this ID is undone, never "the last change", so a caller never undoes someone
 * else's by accident. When it stops after something changed, it throws `incomplete` with the
 * undo's ID, and `recoverUndo` finishes it.
 *
 * Undo and redo can start in either Nest. Both look up the other Nest by ID in the Home's list.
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
  const nests = await findUndoNests(nestRoot, change, options.homePath);
  const context: UndoContext = {
    nestRoot,
    nests,
    authority: options.authority,
    sender: options.sender,
    now,
  };
  const unlock = await lockChange(nestRoot, nests, id);
  try {
    await assertNoneUnfinished(nestRoot, nests, id);
    const toUndo = await changeToUndo(nestRoot, change, nests);
    const heldIn = { ...context, nestRoot: toUndo.nestRoot };
    await checkChange(toUndo.change, heldIn);
    const undoId = options.id ?? createId();
    const journal: UndoJournal = {
      schema: "nido.undo-transaction.v1",
      id: undoId,
      authority: options.authority,
      sender: options.sender ?? null,
      undoes: id,
      startedAt: now().toISOString(),
      actions: await planChange(toUndo.change, heldIn),
      done: [],
      pendingTransferId: null,
      nests: nests && {
        here: { id: nests.here.id, name: nests.here.name },
        other: { id: nests.other.id, name: nests.other.name },
      },
      runner: null,
    };
    try {
      journal.runner = await claimChange(undoId);
      await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, undoId, journal);
      return await runJournal(journal, context, false, options);
    } finally {
      await releaseUndo(nestRoot, undoId);
    }
  } finally {
    await unlock();
  }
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
 * restore actions include the item path. `paths` is `[]` for a title change or a block move
 * alone, or a change that can't be undone. For moves between Nests, `other` lists the paths in the
 * other Nest.
 * Returns `null` if the record is missing, which can happen while a change is running.
 */
export async function readPathsUndoChanges(
  nestRoot: string,
  id: string,
  homePath: string | null = null,
): Promise<{ paths: string[]; other: { nestId: string; paths: string[] } | null } | null> {
  const change = await findChange(nestRoot, id);
  if (!change) return null;
  try {
    const nests = await findUndoNests(nestRoot, change, homePath);
    const toUndo = await changeToUndo(nestRoot, change, nests);
    const actions = await planChange(toUndo.change, { nestRoot: toUndo.nestRoot, nests });
    const places = actions.flatMap((action) => {
      if (action.action === "retitle" || action.action === "move-blocks") return [];
      if (action.action !== "move") return [{ nestId: action.nestId, path: action.path }];
      return [
        { nestId: action.fromNestId, path: action.from },
        { nestId: action.toNestId, path: action.to },
      ];
    });
    const otherId = nests?.other.id ?? null;
    const pathsIn = (inOther: boolean) => [
      ...new Set(
        places
          .filter(({ nestId }) => (otherId !== null && nestId === otherId) === inOther)
          .map(({ path }) => path),
      ),
    ];
    return {
      paths: pathsIn(false),
      other: otherId === null ? null : { nestId: otherId, paths: pathsIn(true) },
    };
  } catch (error) {
    if (error instanceof UndoError) return { paths: [], other: null };
    throw error;
  }
}

/**
 * Check the journal for work left in the other Nest. If that Nest is missing and still needed,
 * stop recovery and keep the journal for a later attempt.
 */
async function journalNests(
  nestRoot: string,
  journal: UndoJournal,
  homePath: string | null | undefined,
): Promise<UndoNests | null> {
  if (!journal.nests) return null;
  const { here, other } = journal.nests;
  const left = journal.actions.slice(journal.done.length);
  const move = left.find((action) => action.action === "move");
  const rootPath = homePath ? await findNestRootById(homePath, other.id) : null;
  if (!rootPath) {
    if (move) {
      const text = move.toNestId === other.id ? undoText.missingNestTo : undoText.missingNestFrom;
      throw new UndoError("other-nest", text(move.from, other.name));
    }
    const restore = left.find(
      (action) => action.action === "restore" && action.nestId === other.id,
    );
    if (restore?.action === "restore") {
      throw new UndoError("not-in-trash", undoText.notInTrash(restore.path));
    }
    return null;
  }
  return { here: { ...here, rootPath: nestRoot }, other: { ...other, rootPath } };
}

/**
 * Resume an interrupted undo, finishing any pending move before the remaining steps.
 * Recover from the Nest where undo started. Return null if no unfinished undo has this ID.
 * Refuse recovery while the original undo or another recovery is running.
 */
export async function recoverUndo(
  nestRoot: string,
  id: string,
  options: UndoChangeOptions,
): Promise<UndoResult | null> {
  if (!(await readJournal(nestRoot, id))) return null;
  const lockPath = posix.join(UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.recovering`);
  const unlock = await lockRecovery(nodeFileSystem, nestRoot, id, lockPath);
  try {
    // A previous recovery may have finished the undo before we acquired the lock.
    const journal = await readJournal(nestRoot, id);
    return journal && (await recoverJournal(nestRoot, journal, options));
  } finally {
    await unlock();
  }
}

async function recoverJournal(
  nestRoot: string,
  journal: UndoJournal,
  options: UndoChangeOptions,
): Promise<UndoResult> {
  const { id } = journal;
  // Keep this error consistent with `recoverContentTransfer`.
  if (await isChangeRunning(journal)) {
    throw new Error(`Unable to recover "${id}": it's still running.`);
  }
  const nests = await journalNests(nestRoot, journal, options.homePath);
  const context: UndoContext = {
    nestRoot,
    nests,
    authority: options.authority,
    sender: options.sender,
    now: options.now ?? (() => new Date()),
  };
  const unlock = await lockChange(nestRoot, nests, journal.undoes);
  try {
    journal.runner = await claimChange(id);
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, journal);
    const pending = journal.pendingTransferId;
    const action = journal.actions[journal.done.length];
    if (pending && action?.action === "move") {
      const moved = await finishMove(nestRootIn(context, action.toNestId), pending, journal);
      journal.pendingTransferId = null;
      if (moved) {
        journal.done.push({
          action: "move",
          id: pending,
          from: action.from,
          to: action.to,
          ...movedBetween(context, action),
        });
      }
      await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, journal);
    }
    return await runJournal(journal, context, true, options);
  } finally {
    await releaseUndo(nestRoot, id);
    await unlock();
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
 * List running and interrupted undos oldest first, skipping unreadable journals.
 */
export async function listUnfinishedUndos(nestRoot: string): Promise<UnfinishedUndo[]> {
  const folder = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const names = await readdir(folder).catch(() => []);
  const undos: UnfinishedUndo[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    const journal = await readJournal(nestRoot, name.slice(0, -".json".length)).catch(() => null);
    if (!journal) continue;
    const running = await isChangeRunning(journal);
    // The undo may have finished while we checked its process.
    if (!running && !(await readJournal(nestRoot, journal.id).catch(() => null))) continue;
    undos.push({
      id: journal.id,
      undoes: journal.undoes,
      startedAt: journal.startedAt,
      done: journal.done.length,
      total: journal.actions.length,
      running,
    });
  }
  return undos;
}
