import { realpath, rm } from "node:fs/promises";
import { join, posix } from "node:path";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { takeProcessLock } from "../../filesystem/process-lock.js";
import { findNestRootById } from "../../nests/nest-details.js";
import { createId } from "../../utils/id.js";
import type { MovedPage } from "../block-move/forget-deleted-pages.js";
import { pageFinder } from "../block-move/undo-block-move.js";
import { refreshNestCatalog, type CatalogIntent } from "../catalog.js";
import { ensureManagedDirectory } from "../catalog-state.js";
import { claimChange, isChangeRunning, releaseChange } from "../change-runner.js";
import { recoverContentTransfer } from "../transfer-recovery.js";
import { lockRecovery, StillRunningError } from "../transfer-runner.js";
import { findChange, UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  checkChange,
  hasTransferStarted,
  planChange,
  putTitleBack,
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
import {
  firstChangeOf,
  listJournalIds,
  readJournal,
  readUndoHistory,
  unfinishedUndoOf,
} from "./undone-changes.js";
import { findUndoPlaces } from "./undo-places.js";
import { undoText } from "./undo-text.js";
import type { UndoPlaces } from "../content-contract.js";
import {
  EarlierUndoInterrupted,
  journalRelativePath,
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  UndoError,
  type UndoAction,
  type UndoChangeOptions,
  type UndoJournal,
  type UndoRecord,
  type UndoResult,
  type UnfinishedUndo,
  type UnfinishedUndoState,
  type UndoStep,
  type UnreadableUndo,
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
  join(nestRoot, ...journalRelativePath(id).split("/"));

/** Read a journal for recovery. The error matches the one for a transfer that can't be read. */
function loadJournal(nestRoot: string, id: string): Promise<UndoJournal | null> {
  return readJournal(nestRoot, id).catch((error: unknown) => {
    // A schema error can span many lines. The path shows where to look.
    const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
    throw new Error(`Unable to read undo "${id}" (\`${journalRelativePath(id)}\`): ${reason}`);
  });
}

/** The first root always belongs to the Nest where the undo runs. */
const nestRootsOf = (nestRoot: string, nests: UndoNests | null) =>
  nests ? [nestRoot, nests.other.rootPath] : [nestRoot];

/**
 * Undos and redos share a lock keyed by the original change ID in the Nest whose real path
 * sorts first. A second attempt waits for the first to finish before checking whether it can proceed.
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
 * While holding the lock, check each Nest involved for an unfinished undo or redo of this change.
 * Otherwise, recovering the earlier undo could delete a file this undo moved back.
 */
async function assertNoneUnfinished(nestRoot: string, nests: UndoNests | null, id: string) {
  const history = await readUndoHistory(nestRootsOf(nestRoot, nests));
  const unfinished = unfinishedUndoOf(history, id);
  if (!unfinished) return;
  throw new EarlierUndoInterrupted(unfinished.id, unfinished.nestRoot, unfinished.undoes === null);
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
  const run = runActions(journal, context, beforeMove, blocks);
  try {
    for (;;) {
      const action = journal.actions[journal.done.length];
      if (action === undefined) break;
      const step = await aroundStep(action, async () =>
        keepNewPages(journal, await run(action), nestRoot),
      );
      journal.done.push(step);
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
    throw new UndoError("incomplete", undoText.incomplete(message), { partial: partial() });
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
    throw new UndoError("incomplete", undoText.incomplete(message), { partial: partial() });
  }
  return partial();
}

/**
 * Refresh the catalog once after trashing or restoring the pages created by a block move, even if
 * the batch stops early. Refreshing after each page would scan the whole Nest each time.
 */
function runActions(
  journal: UndoJournal,
  context: UndoContext,
  beforeMove: Parameters<typeof runAction>[2],
  blocks: Parameters<typeof runAction>[3],
) {
  const isNewPage = (action: UndoAction | undefined) =>
    action?.action === "trash" || action?.action === "restore";
  const movesBlocks = journal.actions.some(({ action }) => action === "move-blocks");
  const intents: CatalogIntent[] = [];
  return async (action: UndoAction): Promise<UndoStep> => {
    if (!movesBlocks || !isNewPage(action)) return runAction(action, context, beforeMove, blocks);
    const isLast = !isNewPage(journal.actions[journal.done.length + 1]);
    let ran = false;
    try {
      const step = await runAction(action, context, beforeMove, blocks, { intents, isLast });
      ran = true;
      return step;
    } finally {
      if (isLast || !ran) {
        await refreshNestCatalog(context.nestRoot, {
          source: "nido-operation",
          now: context.now,
          intents: intents.splice(0),
        }).catch(() => undefined);
      }
    }
  };
}

/**
 * When moved blocks may not be back in their page, their new pages can hold the only copy. Drops the
 * actions that would move those pages to trash, and names the pages in the step's `kept`.
 */
async function keepNewPages(
  journal: UndoJournal,
  step: UndoStep,
  nestRoot: string,
): Promise<UndoStep> {
  if (step.action !== "move-blocks" || step.blocks !== "unconfirmed") return step;
  const kept = [...step.kept];
  const actions = journal.actions.slice(0, journal.done.length + 1);
  for (const action of journal.actions.slice(actions.length)) {
    if (action.action !== "trash") actions.push(action);
    else if (await nodeFileSystem.stat(join(nestRoot, ...action.path.split("/")))) {
      kept.push(action.path);
    }
  }
  journal.actions = actions;
  return { ...step, kept };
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
    const journal = await readJournal(nestRoot, id).catch(() => {
      throw new EarlierUndoInterrupted(id, nestRoot, true);
    });
    if (journal) throw new EarlierUndoInterrupted(id, nestRoot, false);
    throw new UndoError("not-found", undoText.notFound(id));
  }
  const nests = await findUndoNests(nestRoot, change, options.homePath);
  const context: UndoContext = {
    nestRoot,
    nests,
    authority: options.authority,
    sender: options.sender,
    now,
    findPages: pageFinder(),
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
 * Read the completed undo or the steps saved in an unfinished journal. `stopped` is `null` if the
 * journal can’t be read. Return `null` if neither exists. That alone can’t tell the caller whether
 * the request arrived.
 */
export async function readUndoEnd(
  nestRoot: string,
  id: string,
): Promise<{ complete: UndoResult } | { stopped: UndoResult | null } | null> {
  // Read the journal first so the completion record takes precedence if the undo finishes between
  // reads.
  const journal = await readJournal(nestRoot, id).catch(() => "unreadable" as const);
  const complete = await readUndoResult(nestRoot, id);
  if (complete) return { complete };
  if (journal === "unreadable") return { stopped: null };
  return journal && { stopped: { id, undid: journal.undoes, steps: journal.done } };
}

/**
 * Look up the item without changing any files. If there’s no undo journal, use the original change
 * to work out where to look. Return `null` for a change this Nest can’t plan an undo for by itself,
 * such as a move between Nests.
 */
export async function readUndoPlaces(
  nestRoot: string,
  id: string,
  changeId: string,
): Promise<UndoPlaces | null> {
  const journal = await readJournal(nestRoot, id);
  if (journal) return findUndoPlaces(nestRoot, journal);
  const change = await findChange(nestRoot, changeId);
  if (!change || change.kind === "moved-out") return null;
  const actions = await planChange(change, {
    nestRoot,
    nests: null,
    findPages: pageFinder(),
  }).catch((error: unknown) => {
    if (error instanceof UndoError) return null;
    throw error;
  });
  return actions && findUndoPlaces(nestRoot, { actions, done: [], pendingTransferId: null });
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
 * Return `undefined` for `paths` when more than one step moves an item, moves it to trash, or
 * restores it. Uploads list only their folders, so we wait for all of them to keep a file with the
 * same name from interrupting the next step.
 * Returns `null` if the record is missing, which can happen while a change is running.
 */
export async function readPathsUndoChanges(
  nestRoot: string,
  id: string,
  homePath: string | null = null,
): Promise<{
  paths: string[] | undefined;
  other: { nestId: string; paths: string[] | undefined } | null;
} | null> {
  const change = await findChange(nestRoot, id);
  if (!change) return null;
  try {
    const nests = await findUndoNests(nestRoot, change, homePath);
    const toUndo = await changeToUndo(nestRoot, change, nests);
    const actions = await planChange(toUndo.change, {
      nestRoot: toUndo.nestRoot,
      nests,
      findPages: pageFinder(),
    });
    const steps = actions.filter(
      (action) => action.action !== "retitle" && action.action !== "move-blocks",
    );
    const places = steps.flatMap((action) => {
      if (action.action !== "move") return [{ nestId: action.nestId, path: action.path }];
      return [
        { nestId: action.fromNestId, path: action.from },
        { nestId: action.toNestId, path: action.to },
      ];
    });
    const otherId = nests?.other.id ?? null;
    const pathsIn = (inOther: boolean) => {
      if (steps.length > 1) return undefined;
      return places
        .filter(({ nestId }) => (otherId !== null && nestId === otherId) === inOther)
        .map(({ path }) => path);
    };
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
 * Read the undo journal without changing anything. For a move between Nests, `otherNestId`
 * identifies the other Nest. Return null if no unfinished undo in this Nest has the ID.
 * Throw if the journal can't be read.
 */
export async function readUnfinishedUndo(
  nestRoot: string,
  id: string,
): Promise<UnfinishedUndoState | null> {
  const journal = await readJournal(nestRoot, id);
  if (!journal) return null;
  const next = journal.actions[journal.done.length];
  return {
    undoes: journal.undoes,
    running: await isChangeRunning(journal),
    otherNestId: journal.nests?.other.id ?? null,
    pendingMove: journal.pendingTransferId !== null && next?.action === "move" ? next : null,
  };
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
  return recoverLocked(nestRoot, id, options, (actions) => actions);
}

/** Recover as `recoverUndo` does, running only the actions that `keep` returns. */
async function recoverLocked(
  nestRoot: string,
  id: string,
  options: UndoChangeOptions,
  keep: (actions: UndoAction[], done: number) => UndoAction[],
): Promise<UndoResult | null> {
  if (!(await loadJournal(nestRoot, id))) return null;
  const lockPath = posix.join(UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.recovering`);
  const unlock = await lockRecovery(nodeFileSystem, nestRoot, id, lockPath);
  try {
    // A previous recovery may have finished the undo before we acquired the lock.
    const journal = await loadJournal(nestRoot, id);
    if (!journal) return null;
    journal.actions = keep(journal.actions, journal.done.length);
    return await recoverJournal(nestRoot, journal, options);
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
    throw new StillRunningError(id);
  }
  const nests = await journalNests(nestRoot, journal, options.homePath);
  const context: UndoContext = {
    nestRoot,
    nests,
    authority: options.authority,
    sender: options.sender,
    now: options.now ?? (() => new Date()),
    findPages: pageFinder(),
  };
  const unlock = await lockChange(nestRoot, nests, journal.undoes);
  try {
    journal.runner = await claimChange(id);
    await writeJson(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR, id, journal);
    const pending = journal.pendingTransferId;
    const action = journal.actions[journal.done.length];
    let keptPaths: string[] = [];
    if (pending && action?.action === "move") {
      const targetRoot = nestRootIn(context, action.toNestId);
      const ended = await finishMove(targetRoot, pending, journal);
      keptPaths = ended.keptPaths;
      journal.pendingTransferId = null;
      if (ended.moved) {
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
    if (keptPaths.length === 0) return await runJournal(journal, context, true, options);
    // The kept files are in the way, so the move is refused. Name them with the reason.
    if (action?.action === "move") await putTitleBack(context, action, pending);
    return await runJournal(journal, context, true, options).catch((error: unknown) => {
      if (!(error instanceof UndoError)) throw error;
      const { code, message, partial, moveEnded, reason } = error;
      throw new UndoError(code, message, { partial, moveEnded, keptPaths, reason });
    });
  } finally {
    await releaseUndo(nestRoot, id);
    await unlock();
  }
}

/**
 * Finishes a move the undo ran that stopped. `moved` is false if it rolled back or never started,
 * so recovery still needs to run the move. `keptPaths` lists the copied files the rollback kept.
 */
async function finishMove(
  nestRoot: string,
  transferId: string,
  journal: UndoJournal,
): Promise<{ moved: boolean; keptPaths: string[] }> {
  const notMoved = { moved: false, keptPaths: [] };
  const partial = { id: journal.id, undid: journal.undoes, steps: journal.done };
  const change = await findChange(nestRoot, transferId);
  if (change?.kind === "transfer" && change.record.outcome === "complete") {
    return { moved: true, keptPaths: [] };
  }
  // Someone may have recovered the move first. Its record lists what that rollback kept.
  if (change?.kind === "transfer" && change.record.outcome === "rolled-back") {
    return { moved: false, keptPaths: change.record.keptPaths };
  }
  if (!(await hasTransferStarted(nestRoot, transferId))) return notMoved;
  const result = await recoverContentTransfer(nestRoot, transferId).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new UndoError("incomplete", undoText.incomplete(message), { partial });
  });
  if (result.status === "complete") return { moved: true, keptPaths: [] };
  if (result.status === "interrupted" && result.recovery === "rolled-back") {
    return { moved: false, keptPaths: result.keptPaths ?? [] };
  }
  const message = result.status === "interrupted" ? result.message : "the move is blocked.";
  throw new UndoError("incomplete", undoText.incomplete(message), { partial });
}

/**
 * Try to finish each stopped undo whose remaining steps need the saved text of a move in `deleted`,
 * which has the pages about to be deleted by move ID. Leave an undo alone if its blocks would go
 * back to one of those pages. Leave a new page where it is if it's about to be deleted, so it
 * doesn't end up in the trash. Return whether any undo was tried. Ignore any that can't be finished.
 */
export async function finishUndosNeeding(
  nestRoot: string,
  deleted: ReadonlyMap<string, readonly Pick<MovedPage, "path" | "role">[]>,
): Promise<boolean> {
  const deletes = (move: string | null, role: MovedPage["role"]) =>
    move !== null && (deleted.get(move)?.some((page) => page.role === role) ?? false);
  let tried = false;
  for (const { id } of (await listUnfinishedUndos(nestRoot)).undos) {
    const journal = await readJournal(nestRoot, id).catch(() => null);
    if (journal === null) continue;
    const pending = journal.pendingTransferId;
    const left = journal.actions
      .slice(journal.done.length)
      .flatMap((action) => (action.action === "move-blocks" ? [action] : []));
    const moves = [pending, ...left.map((action) => action.changeId)];
    const pages = moves.flatMap((move) => (move === null ? [] : (deleted.get(move) ?? [])));
    if (pages.length === 0) continue;
    // The blocks go back to the source of the move, which is the target of its undo. Without a
    // source, they go back to the new pages.
    const losesBlocks = left.some(({ changeId, restores }) =>
      restores
        ? deletes(changeId, "source") || deletes(pending, "target")
        : deletes(changeId, "created") || deletes(pending, "created"),
    );
    if (losesBlocks) continue;
    tried = true;
    const isDeleted = (path: string) =>
      pages.some((page) => page.role === "created" && page.path === path);
    const withoutDeleted = (actions: UndoAction[], done: number) =>
      actions.filter(
        (action, index) => index < done || action.action !== "trash" || !isDeleted(action.path),
      );
    const options = { authority: journal.authority };
    await recoverLocked(nestRoot, id, options, withoutDeleted).catch(() => undefined);
  }
  return tried;
}

/**
 * List running and interrupted undos, oldest first. Unreadable journals are listed separately so
 * they don't hide the others.
 */
export async function listUnfinishedUndos(
  nestRoot: string,
): Promise<{ undos: UnfinishedUndo[]; unreadable: UnreadableUndo[] }> {
  const undos: UnfinishedUndo[] = [];
  const unreadable: UnreadableUndo[] = [];
  for (const id of await listJournalIds(nestRoot).catch(() => [])) {
    try {
      const journal = await readJournal(nestRoot, id);
      if (!journal) continue;
      const running = await isChangeRunning(journal);
      // The undo may have finished while we checked its process.
      if (!running && !(await readJournal(nestRoot, id))) continue;
      undos.push({
        id,
        undoes: journal.undoes,
        startedAt: journal.startedAt,
        done: journal.done.length,
        total: journal.actions.length,
        running,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      unreadable.push({ id, path: journalRelativePath(id), message });
    }
  }
  return { undos, unreadable };
}
