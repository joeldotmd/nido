import { basename, dirname, join } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { BlockMoveRecord } from "../block-move/block-move-record.js";
import {
  BlockMoveUndoStopped,
  createdPages,
  planBlockMoveUndo,
  undoBlockMove,
} from "../block-move/undo-block-move.js";
import type { ChangeSender } from "../change-sender.js";
import type { UndoCause } from "../content-contract.js";
import { moveToTrash } from "../trash.js";
import { restoreTrashEntry } from "../trash-restore.js";
import { readTrashEntry, TRASH_RELATIVE_DIR } from "../trash-state.js";
import { restoreNameTakenText } from "../trash-text.js";
import { TrashError, type TrashAuditRecord } from "../trash-types.js";
import { executeContentTransfer, planContentTransfer } from "../transfer.js";
import { hashFile } from "../transfer-filesystem.js";
import { snapshotDigestAt } from "../transfer-snapshot.js";
import { readPageTitleAndName, retitlePage, type RetitleRecord } from "../page-retitle.js";
import { listTransferTransactionIds, transferCanBeUndone } from "../transfer-state.js";
import type { ContentTransferConflict, TransferAuthority } from "../transfer-types.js";
import { findChange, type Change, type ChangeKind } from "./change-lookup.js";
import { locateItem } from "./item-locate.js";
import { undoneBy } from "./undone-changes.js";
import { undoText } from "./undo-text.js";
import { UndoError, type UndoAction, type UndoStep } from "./undo-types.js";

/** What an undo runs in: the Nest, and who asked. */
export type UndoContext = {
  nestRoot: string;
  authority: TransferAuthority;
  sender?: ChangeSender;
  now: () => Date;
};

/** Planning needs only the Nest root to read change records. */
type PlanContext = Pick<UndoContext, "nestRoot">;

/**
 * How one kind of change is undone. `check` refuses, changing nothing, when what the change left
 * isn't as it left it. `plan` lists the opposite actions, in the order they run.
 */
type ChangeUndo<C extends Change> = {
  check(change: C, context: UndoContext): Promise<void>;
  plan(change: C, context: PlanContext): Promise<UndoAction[]>;
};

const absolute = (nestRoot: string, path: string) => join(nestRoot, ...path.split("/"));

const changed = (path: string, cause: UndoCause | null = null) =>
  new UndoError("changed", undoText.changed(path), null, null, cause);
const notChecked = (path: string) =>
  new UndoError("changed", undoText.cantCheck(path), null, null, "not-checked");

/**
 * Report `item-gone` only when a known ID can’t be found anywhere in the Nest or its trash. A
 * missing path alone may mean the item moved.
 */
async function missingOrUnreadable(nestRoot: string, path: string): Promise<UndoError> {
  const there = await nodeFileSystem.stat(absolute(nestRoot, path)).catch(() => undefined);
  if (there !== null) return notChecked(path);
  return changed(
    path,
    (await locateItem(nestRoot, path).catch(() => null)) === "gone" ? "item-gone" : null,
  );
}

/** Refuses when what's at `path` isn't what the change left there, by its snapshot digest. */
async function assertUnchanged(context: UndoContext, path: string, digest: string | null) {
  if (digest === null) throw notChecked(path);
  const now = await snapshotDigestAt(nodeFileSystem, absolute(context.nestRoot, path));
  if (now === null) throw await missingOrUnreadable(context.nestRoot, path);
  if (now !== digest) throw changed(path);
}

/** Refuse undo if the recorded hash is missing or the file no longer matches it. */
async function assertFileUnchanged(context: UndoContext, path: string, sha256: string | null) {
  if (sha256 === null) throw notChecked(path);
  const now = await hashFile(nodeFileSystem, absolute(context.nestRoot, path)).then(
    (hashed) => hashed.sha256,
    // A missing file counts as a change. Other read errors leave the comparison unresolved.
    (error: unknown) => {
      if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return null;
      throw notChecked(path);
    },
  );
  if (now !== sha256) throw changed(path);
}

/** Refuses when the trash entry, of the item that was at `path`, isn't in the trash any more. */
async function assertInTrash(context: UndoContext, entryId: string, path: string) {
  const trashFolder = join(context.nestRoot, TRASH_RELATIVE_DIR);
  const { item } = await readTrashEntry(nodeFileSystem, trashFolder, entryId).catch(() => ({
    item: null,
  }));
  if (item) return;
  const ended = await findChange(context.nestRoot, entryId).catch(() => null);
  throw new UndoError(
    "not-in-trash",
    undoText.notInTrash(path),
    null,
    null,
    ended?.kind === "trash" ? TRASH_ENDS[ended.record.outcome] : null,
  );
}

/** Only report how the item left the trash when the record confirms it. */
const TRASH_ENDS: Record<TrashAuditRecord["outcome"], UndoCause | null> = {
  restored: "restored",
  deleted: "deleted",
  expired: "item-gone",
  interrupted: null,
  "in-trash": null,
};

/** Refuses when the change is undone already. The pages alone can't always tell for moved blocks. */
async function assertNotUndone(context: UndoContext, id: string) {
  const undo = await undoneBy(context.nestRoot, id);
  if (undo === null) return;
  if (!undo.finished) throw new UndoError("unfinished", undoText.undoUnfinished(undo.id));
  throw new UndoError("refused", undoText.alreadyUndone);
}

type TransferRecord = Extract<Change, { kind: "transfer" }>["record"];

/** Refuse undo if the saved title or folder name has changed since this edit. */
async function assertTitleUnchanged(context: UndoContext, path: string, record: RetitleRecord) {
  const now = await readPageTitleAndName(context.nestRoot, path).catch(() => null);
  if (!now) throw await missingOrUnreadable(context.nestRoot, path);
  if (now.title !== record.after.title || now.name !== record.after.name) {
    throw changed(path);
  }
}

/** Return the move's title change, or null if the move has no linked title change. */
async function renameRetitle(
  record: TransferRecord,
  context: PlanContext,
): Promise<RetitleRecord | null> {
  if (!record.retitleId) return null;
  const change = await findChange(context.nestRoot, record.retitleId);
  if (change?.kind !== "retitle")
    throw new UndoError("changed", undoText.changed(record.targetPath));
  return change.record;
}

/**
 * Refuses a transfer that can't be undone. One finished by recovery is refused, since its record
 * can't say whether a Replace moved something to trash, unless `replacedNothing`: an undo's own
 * moves never replace anything.
 */
async function checkTransfer(
  record: TransferRecord,
  context: UndoContext,
  replacedNothing: boolean,
) {
  if (record.outcome === "rolled-back") {
    throw new UndoError("unfinished", undoText.rolledBack(record.targetPath));
  }
  if (record.outcome !== "complete") {
    throw new UndoError("unfinished", undoText.unfinished(record.targetPath));
  }
  if (!transferCanBeUndone(record.operation, record.source)) {
    throw new UndoError("other-nest", undoText.otherNest(record.targetPath));
  }
  if (record.schema === "nido.transfer-audit.v2") {
    throw new UndoError("too-old", undoText.tooOld(record.targetPath));
  }
  if (record.recovered && !replacedNothing) {
    throw new UndoError("refused", undoText.recovered(record.targetPath));
  }
  await assertUnchanged(context, record.targetPath, record.digest);
  for (const file of record.editedFiles) {
    await assertFileUnchanged(context, file.path, file.sha256);
  }
  if (record.replacedTrashEntryId) {
    await assertInTrash(context, record.replacedTrashEntryId, record.targetPath);
  }
  const retitle = await renameRetitle(record, context);
  if (retitle) await assertTitleUnchanged(context, record.targetPath, retitle);
}

/** Each kind of change knows its undo: the opposite action, until history can restore it exactly. */
export const CHANGE_UNDO: { [K in ChangeKind]: ChangeUndo<Extract<Change, { kind: K }>> } = {
  transfer: {
    check: ({ record }, context) => checkTransfer(record, context, false),
    // Trash a copy or reverse a move, including any linked title change. Then restore any item that
    // Replace sent to the trash.
    async plan({ record }, context) {
      const actions: UndoAction[] = [];
      if (record.operation === "copy") {
        actions.push({ action: "trash", path: record.targetPath });
      } else if (record.source.scope === "nest") {
        const retitle = await renameRetitle(record, context);
        actions.push({
          action: "move",
          from: record.targetPath,
          to: record.source.path,
          ...(retitle ? { retitle: retitle.before } : {}),
        });
      } else {
        throw new UndoError("other-nest", undoText.otherNest(record.targetPath));
      }
      if (record.replacedTrashEntryId) {
        actions.push({
          action: "restore",
          entryId: record.replacedTrashEntryId,
          path: record.targetPath,
        });
      }
      return actions;
    },
  },
  trash: {
    async check({ record }, context) {
      await assertInTrash(context, record.id, record.path);
    },
    async plan({ record }) {
      return [{ action: "restore", entryId: record.id, path: record.path }];
    },
  },
  restore: {
    async check({ record }, context) {
      await assertUnchanged(context, record.path, record.digest);
      if (record.replacedTrashEntryId) {
        await assertInTrash(context, record.replacedTrashEntryId, record.path);
      }
    },
    async plan({ record }) {
      const actions: UndoAction[] = [{ action: "trash", path: record.path }];
      if (record.replacedTrashEntryId) {
        actions.push({
          action: "restore",
          entryId: record.replacedTrashEntryId,
          path: record.path,
        });
      }
      return actions;
    },
  },
  upload: {
    // Everything it added goes to the trash. Each item it replaced: what took its place goes to the
    // trash, and the old one comes back.
    async check({ record }, context) {
      if (record.schema === "nido.upload-audit.v1") {
        throw new UndoError("too-old", undoText.tooOld(record.folder));
      }
      for (const item of record.added) await assertUnchanged(context, item.path, item.digest);
      for (const item of record.replaced) {
        if (!item.trashEntryId) continue;
        await assertUnchanged(context, item.path, item.digest ?? null);
        await assertInTrash(context, item.trashEntryId, item.path);
      }
    },
    async plan({ record }) {
      const actions: UndoAction[] = record.added
        .slice()
        .reverse()
        .map((item) => ({ action: "trash", path: item.path }));
      for (const item of record.replaced.slice().reverse()) {
        if (!item.trashEntryId) continue;
        actions.push({ action: "trash", path: item.path });
        actions.push({ action: "restore", entryId: item.trashEntryId, path: item.path });
      }
      return actions;
    },
  },
  undo: {
    // Undoing an undo undoes its steps, newest first: that redoes what it undid.
    async check({ record }, context) {
      if (record.steps.some(({ action }) => action === "move-blocks")) {
        await assertNotUndone(context, record.id);
      }
      for (const step of record.steps) {
        const change = await stepChange(step, context);
        // Its moves never replace anything, so one finished by recovery can be redone too.
        if (step.action === "move" && change.kind === "transfer") {
          await checkTransfer(change.record, context, true);
        } else if (step.action === "move-blocks" && step.blocks === "unconfirmed") {
          throw new UndoError("changed", undoText.changed(step.path));
        } else {
          await checkChange(change, context);
        }
      }
    },
    async plan({ record }, context) {
      const actions: UndoAction[] = [];
      for (const step of record.steps.slice().reverse()) {
        actions.push(...(await planChange(await stepChange(step, context), context)));
      }
      return actions;
    },
  },
  retitle: {
    check: ({ record }, context) => assertTitleUnchanged(context, record.path, record),
    async plan({ record }) {
      return [{ action: "retitle", path: record.path, ...record.before }];
    },
  },
  "block-move": {
    async check({ record }, context) {
      await assertNotUndone(context, record.id);
      await planBlockMoveUndo(context.nestRoot, record);
    },
    // Put the blocks back before the new pages go to the trash. A page edited since stays.
    async plan({ record }, context) {
      const { unchanged, changed } = await createdPages(context.nestRoot, record);
      return [
        {
          action: "move-blocks",
          changeId: record.id,
          path: blockMovePath(record),
          restores: record.pages.some(({ role }) => role === "source"),
          keep: changed,
        },
        ...unchanged.map((path): UndoAction => ({ action: "trash", path })),
      ];
    },
  },
  delete: {
    async check({ record }) {
      throw new UndoError("deleted", undoText.deleted(record.path));
    },
    async plan({ record }) {
      throw new UndoError("deleted", undoText.deleted(record.path));
    },
  },
};

/** The page the blocks go back to, or that they leave again when new pages come back. */
const blockMovePath = ({ pages }: BlockMoveRecord): string =>
  (pages.find(({ role }) => role === "source") ?? pages[0])?.path ?? "";

/** The change an undo's step made, by its ID. */
async function stepChange(step: UndoStep, context: PlanContext): Promise<Change> {
  const change = await findChange(context.nestRoot, step.id);
  if (!change) {
    throw new UndoError("changed", undoText.changed(step.action === "move" ? step.to : step.path));
  }
  return change;
}

export function checkChange(change: Change, context: UndoContext): Promise<void> {
  switch (change.kind) {
    case "transfer":
      return CHANGE_UNDO.transfer.check(change, context);
    case "trash":
      return CHANGE_UNDO.trash.check(change, context);
    case "restore":
      return CHANGE_UNDO.restore.check(change, context);
    case "upload":
      return CHANGE_UNDO.upload.check(change, context);
    case "undo":
      return CHANGE_UNDO.undo.check(change, context);
    case "delete":
      return CHANGE_UNDO.delete.check(change, context);
    case "retitle":
      return CHANGE_UNDO.retitle.check(change, context);
    case "block-move":
      return CHANGE_UNDO["block-move"].check(change, context);
  }
}

export function planChange(change: Change, context: PlanContext): Promise<UndoAction[]> {
  switch (change.kind) {
    case "transfer":
      return CHANGE_UNDO.transfer.plan(change, context);
    case "trash":
      return CHANGE_UNDO.trash.plan(change, context);
    case "restore":
      return CHANGE_UNDO.restore.plan(change, context);
    case "upload":
      return CHANGE_UNDO.upload.plan(change, context);
    case "undo":
      return CHANGE_UNDO.undo.plan(change, context);
    case "delete":
      return CHANGE_UNDO.delete.plan(change, context);
    case "retitle":
      return CHANGE_UNDO.retitle.plan(change, context);
    case "block-move":
      return CHANGE_UNDO["block-move"].plan(change, context);
  }
}

/** A trash action's refusal keeps its own sentence; anything else is said as an undo's. */
function refusal(error: unknown): UndoError {
  if (error instanceof UndoError) return error;
  if (error instanceof TrashError) {
    const taken = error.code === "name-taken" ? "name-taken" : null;
    return new UndoError("refused", error.message, null, null, taken);
  }
  return new UndoError(
    "refused",
    undoText.refused(error instanceof Error ? error.message : String(error)),
  );
}

/**
 * Map conflicts the client can explain to specific causes. Keep the original reason for other
 * conflicts.
 */
const causeOf = (conflict: ContentTransferConflict | undefined): UndoCause | null => {
  if (conflict?.code === "target-exists") return "name-taken";
  return conflict?.code === "target-parent-missing" ? "folder-missing" : null;
};

const conflictReason = (conflict: ContentTransferConflict) =>
  conflict.code === "target-exists" ? restoreNameTakenText(conflict.path) : conflict.message;

/** A move an undo ran that stopped: `transferId` finishes it, as `nido recover` does. */
export class UndoMoveStopped extends UndoError {
  constructor(
    readonly transferId: string,
    message: string,
  ) {
    super("unfinished", message, null, "stopped");
  }
}

/**
 * A transfer writes a transaction before changing files. If neither a transaction nor an audit
 * record exists, the transfer never started.
 */
export async function hasTransferStarted(nestRoot: string, id: string): Promise<boolean> {
  if (await findChange(nestRoot, id)) return true;
  return (await listTransferTransactionIds(nodeFileSystem, nestRoot)).includes(id);
}

/**
 * Runs one action through Core's own move, trash and restore, as a person's would run, and gives
 * the step it made: the action with the ID it got as a change of its own. Once planning succeeds,
 * `beforeMove` receives the move ID before any files move. `blocks` does the same for moved blocks,
 * and names the one to go on with after a stop.
 */
export async function runAction(
  action: UndoAction,
  context: UndoContext,
  beforeMove: (transferId: string) => Promise<void>,
  blocks: { resume: string | null; onStart: (id: string) => Promise<void> },
): Promise<UndoStep> {
  const options = { authority: context.authority, sender: context.sender, now: context.now };
  if (action.action === "trash") {
    const entry = await moveToTrash(
      context.nestRoot,
      absolute(context.nestRoot, action.path),
      options,
    ).catch((error: unknown) => {
      throw refusal(error);
    });
    return { action: "trash", id: entry.id, path: entry.path };
  }
  if (action.action === "restore") {
    // A taken name is refused, never kept beside or replaced.
    const result = await restoreTrashEntry(context.nestRoot, action.entryId, options).catch(
      (error: unknown) => {
        throw refusal(error);
      },
    );
    if (!result.changeId) {
      throw new UndoError(
        "refused",
        undoText.refused(`\`${result.path}\` is back, but Nido couldn't save its record.`),
      );
    }
    return { action: "restore", id: result.changeId, path: result.path };
  }
  if (action.action === "retitle") {
    const { title, name } = action;
    const record = await retitlePage(context.nestRoot, action.path, { title, name }, options).catch(
      (error: unknown) => {
        throw refusal(error);
      },
    );
    return { action: "retitle", id: record.id, path: record.path };
  }
  if (action.action === "move-blocks") {
    const change = await findChange(context.nestRoot, action.changeId);
    if (change?.kind !== "block-move") {
      throw new UndoError("changed", undoText.changed(action.path));
    }
    const { record, areBack, kept } = await undoBlockMove(context.nestRoot, change.record, {
      ...options,
      ...blocks,
    }).catch((error: unknown) => {
      if (!(error instanceof BlockMoveUndoStopped)) throw refusal(error);
      throw new UndoMoveStopped(error.id, undoText.refused(error.message));
    });
    return {
      action: "move-blocks",
      id: record.id,
      path: action.path,
      blocks: areBack ? (action.restores ? "restored" : "removed") : "unconfirmed",
      kept: [...action.keep, ...kept],
    };
  }
  return move(context, action, beforeMove);
}

/** Moves the item at `from` to `to`, as `nido move` does, links updated again. */
async function move(
  context: UndoContext,
  { from, to, retitle }: Extract<UndoAction, { action: "move" }>,
  beforeMove: (transferId: string) => Promise<void>,
): Promise<UndoStep> {
  const source = absolute(context.nestRoot, from);
  // Check the old folder name before writing the title so a name conflict leaves the page
  // untouched.
  if (retitle && (await nodeFileSystem.stat(absolute(context.nestRoot, to)))) {
    throw new UndoError(
      "refused",
      undoText.refused(restoreNameTakenText(to)),
      null,
      null,
      "name-taken",
    );
  }
  // Restore the title before moving the folder so the move includes the restored metadata.
  const retitled = retitle
    ? await retitlePage(context.nestRoot, from, retitle, context).catch((error: unknown) => {
        throw refusal(error);
      })
    : null;
  const putBack = async () => {
    if (retitled) {
      await retitlePage(context.nestRoot, from, retitled.before, context).catch(() => undefined);
    }
  };
  const plan = await planContentTransfer(
    "move",
    dirname(source),
    basename(source),
    context.nestRoot,
    to,
  ).catch(async (error: unknown) => {
    await putBack();
    throw refusal(error);
  });
  const [conflict] = plan.conflicts;
  if (conflict) {
    await putBack();
    throw new UndoError(
      "refused",
      undoText.refused(conflictReason(conflict)),
      null,
      null,
      causeOf(conflict),
    );
  }
  await beforeMove(plan.id).catch(async (error: unknown) => {
    await putBack();
    throw refusal(error);
  });
  const result = await executeContentTransfer(plan, {
    confirmed: true,
    planId: plan.id,
    authority: context.authority,
    sender: context.sender,
    ...(retitled ? { retitleId: retitled.id } : {}),
  }).catch(async (error: unknown) => {
    // If the move may have started, leave it for recovery. Otherwise, restore the title and report
    // the refusal.
    if (await hasTransferStarted(context.nestRoot, plan.id).catch(() => true)) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new UndoMoveStopped(
        plan.id,
        undoText.refused(`moving \`${from}\` back stopped: ${reason}`),
      );
    }
    await putBack();
    throw refusal(error);
  });
  if (result.status === "blocked") {
    await putBack();
    const [blocked] = result.conflicts;
    throw new UndoError(
      "refused",
      undoText.refused(blocked ? conflictReason(blocked) : `\`${from}\` couldn't be moved.`),
      null,
      null,
      causeOf(blocked),
    );
  }
  if (result.status === "interrupted") {
    const message = undoText.refused(`moving \`${from}\` back stopped: ${result.message}`);
    // Rolled back, nothing moved. Otherwise it's partway, and recovery finishes it.
    if (result.recovery === "rolled-back") {
      await putBack();
      throw new UndoError("refused", message, null, "rolled-back");
    }
    throw new UndoMoveStopped(result.id, message);
  }
  return { action: "move", id: result.id, from, to };
}
