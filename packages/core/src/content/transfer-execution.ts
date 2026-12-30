import { dirname, posix, relative, resolve, sep } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { inspectPathChain, resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { refreshNestCatalog } from "./catalog.js";
import { writeCopiedPages } from "./copied-pages.js";
import type { CatalogStateFileSystem } from "./catalog-state.js";
import {
  loadIdentityRecords,
  removeItemIdentityRecord,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import {
  assertWritable,
  copyFileExclusive,
  hashFile,
  requireTransferFs,
  type ExecutableTransferFileSystem,
} from "./transfer-filesystem.js";
import {
  currentPlanConflicts,
  isTransferredRecord,
  loadTransferredRecords,
  transferConflict,
} from "./transfer-plan.js";
import {
  absoluteFromSnapshot,
  scanExistingSourceRemainder,
  verifySnapshotAt,
} from "./transfer-snapshot.js";
import { transferLinkResult, updateTransferLinks } from "./transfer-links.js";
import { moveToTrash } from "./trash.js";
import { putBackFromTrash } from "./trash-restore.js";
import { releaseTrashAudit } from "./trash-state.js";
import type { TrashEntry } from "./trash-types.js";
import { releaseChange } from "./change-runner.js";
import { readNestIdAndName } from "../nests/nest-details.js";
import { claimTransfer, releaseTransfer } from "./transfer-runner.js";
import {
  auditSource,
  checkpointTransfer,
  otherSourceNest,
  recordTransferProgress,
  removeTransferTransaction,
  saveTransferTransaction,
  transferCanBeUndone,
  tryWriteTransferAudit,
  writeTransferAudit,
  writeTransferSourceRecord,
} from "./transfer-state.js";
import type {
  ContentIdentityMigration,
  ContentTransferApproval,
  ContentTransferExecutionResult,
  ContentTransferOptions,
  ContentTransferPlan,
  TransferProgress,
  TransferSnapshotEntry,
  TransferTransaction,
} from "./transfer-types.js";

function domainRelative(root: string, absolute: string): string {
  const value = relative(resolve(root), resolve(absolute)).split(sep).join("/");
  return value === "" ? "." : value;
}

async function refreshTransferRootCatalogs(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  source: "on-demand" | "nido-operation",
): Promise<void> {
  const roots = new Set<string>();
  if (tx.sourceNestRootPath) roots.add(resolve(tx.sourceNestRootPath));
  roots.add(resolve(tx.nestRootPath));

  if (source === "on-demand") {
    for (const root of roots) {
      await refreshNestCatalog(root, { fs, source });
    }
    return;
  }

  if (
    tx.operation === "move" &&
    tx.sourceNestRootPath &&
    resolve(tx.sourceNestRootPath) === resolve(tx.nestRootPath)
  ) {
    const sourceAbsolute = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
    const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
    await refreshNestCatalog(tx.nestRootPath, {
      fs,
      source,
      intents: [
        {
          type: "move",
          fromPath: domainRelative(tx.nestRootPath, sourceAbsolute),
          toPath: domainRelative(tx.nestRootPath, targetAbsolute),
        },
      ],
    });
    return;
  }

  if (tx.sourceNestRootPath) {
    await refreshNestCatalog(tx.sourceNestRootPath, { fs, source });
  }
  if (!tx.sourceNestRootPath || resolve(tx.sourceNestRootPath) !== resolve(tx.nestRootPath)) {
    // The catalog may still list a returning item as missing. Keep the refresh from marking its ID
    // record missing again.
    const migrations = otherSourceNest(tx) === null ? [] : transferMigrations(tx);
    await refreshNestCatalog(tx.nestRootPath, {
      fs,
      source,
      intents: migrations.map(({ id, targetPath }) => ({ type: "restore", id, path: targetPath })),
    });
  }
}

/** Combine both migration fields, keeping one record per ID. */
function transferMigrations(tx: TransferTransaction): ContentIdentityMigration[] {
  return [
    ...(tx.identityMigrations ?? []),
    ...(tx.identityMigration ? [tx.identityMigration] : []),
  ].filter(
    (migration, index, all) =>
      all.findIndex((candidate) => candidate.id === migration.id) === index,
  );
}

async function migrateTransferIdentity(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
): Promise<void> {
  const migrations = transferMigrations(tx);
  if (migrations.length === 0) return;
  const stateFs: CatalogStateFileSystem = fs;
  for (const migration of migrations) {
    const targetId = migration.targetId ?? migration.id;
    const sameNest =
      resolve(migration.sourceNestRootPath) === resolve(migration.targetNestRootPath);
    const sourceRecords = await loadTransferredRecords(migration.sourceNestRootPath, stateFs);
    // Every kind, for the ID: they all share `.nido/content/<id>.json`.
    const targetRecords = await loadIdentityRecords(migration.targetNestRootPath, stateFs);
    const sourceRecord = sourceRecords.find(
      (record) => record.id === migration.id && record.status === "active",
    );
    const targetRecord = targetRecords.find((record) => record.id === targetId);
    const targetPathConflict = targetRecords.find(
      (record) =>
        isTransferredRecord(record) &&
        record.status === "active" &&
        record.path === migration.targetPath &&
        record.id !== targetId,
    );

    if (targetPathConflict) {
      throw new Error(`Target identity path is already owned: "${migration.targetPath}"`);
    }

    if (tx.operation === "copy") {
      if (
        !sourceRecord ||
        sourceRecord.path !== migration.sourcePath ||
        sourceRecord.kind !== migration.kind
      ) {
        throw new Error(`Source identity changed before copy finalization: "${migration.id}"`);
      }
      if (
        targetRecord &&
        (targetRecord.path !== migration.targetPath || targetRecord.kind !== migration.kind)
      ) {
        throw new Error(`Target copy identity UUID is already bound elsewhere: "${targetId}"`);
      }
      if (!targetRecord) {
        await saveItemIdentityRecord(
          migration.targetNestRootPath,
          {
            schema: "nido.item-identity.v1",
            id: targetId,
            kind: migration.kind,
            path: migration.targetPath,
            status: "active",
          },
          stateFs,
        );
      }
      continue;
    }

    if (sameNest) {
      if (!sourceRecord) {
        throw new Error(`Source identity disappeared before migration: "${migration.id}"`);
      }
      if (
        sourceRecord.kind !== migration.kind ||
        (sourceRecord.path !== migration.sourcePath && sourceRecord.path !== migration.targetPath)
      ) {
        throw new Error(`Source identity changed before migration: "${migration.id}"`);
      }
      if (sourceRecord.path !== migration.targetPath) {
        await saveItemIdentityRecord(
          migration.targetNestRootPath,
          {
            schema: "nido.item-identity.v1",
            id: migration.id,
            kind: migration.kind,
            path: migration.targetPath,
            status: "active",
          },
          stateFs,
        );
      }
      continue;
    }

    if (
      targetRecord &&
      (targetRecord.path !== migration.targetPath || targetRecord.kind !== migration.kind)
    ) {
      throw new Error(`Target identity UUID is already bound elsewhere: "${migration.id}"`);
    }
    if (
      sourceRecord &&
      (sourceRecord.path !== migration.sourcePath || sourceRecord.kind !== migration.kind)
    ) {
      throw new Error(`Source identity changed before migration: "${migration.id}"`);
    }
    if (!sourceRecord && !targetRecord) {
      throw new Error(`Source identity disappeared before migration: "${migration.id}"`);
    }

    if (!targetRecord) {
      await saveItemIdentityRecord(
        migration.targetNestRootPath,
        {
          schema: "nido.item-identity.v1",
          id: migration.id,
          kind: migration.kind,
          path: migration.targetPath,
          status: "active",
        },
        stateFs,
      );
    }
    if (sourceRecord) {
      await removeItemIdentityRecord(migration.sourceNestRootPath, migration.id, stateFs);
    }
  }
}

export async function finalizeTransferDomainState(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
): Promise<void> {
  await migrateTransferIdentity(fs, tx);
  await refreshTransferRootCatalogs(fs, tx, "nido-operation");
}

async function copySnapshot(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<void> {
  const sourceRoot = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  const targetRoot = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;

  // Each line of the progress log records the entry just copied and names the next one, so a big
  // folder costs one line per entry instead of two. A crash between them leaves the copied entry
  // pending, as a crash right after copying it always did, and rollback checks it before removing.
  let created: string | null = null;
  const step = (pendingTargetPath: string | null): TransferProgress => {
    const progress: TransferProgress = { pendingTargetPath };
    if (created !== null) progress.createdTargetPath = created;
    created = null;
    return progress;
  };
  for (const entry of tx.snapshot.entries) {
    const source = absoluteFromSnapshot(sourceRoot, entry.path);
    const target = absoluteFromSnapshot(targetRoot, entry.path);
    await recordTransferProgress(fs, tx, step(entry.path), now);
    await assertWritable(fs, dirname(target), "Transfer destination parent");

    try {
      if (entry.kind === "directory") {
        await fs.mkdirExclusive(target);
      } else {
        await copyFileExclusive(fs, source, target);
      }
    } catch (error) {
      // EEXIST means Nido never established ownership of the destination path.
      // Clear the pending path so rollback cannot delete another writer's file.
      if (fileErrorCode(error) === "EEXIST") {
        await recordTransferProgress(fs, tx, { pendingTargetPath: null }, now);
      }
      throw error;
    }
    created = entry.path;
  }
  if (created !== null) await recordTransferProgress(fs, tx, step(null), now);
}

/**
 * Remove what the transfer created at the target. With `keepOnlyCopies`, leave a file or an empty
 * folder in place if its source is missing or has changed. A matching hash at the destination can't prove the transfer
 * put the file there. `kept` lists what stayed by snapshot path. Folders that hold nothing else
 * stay too.
 */
export async function rollbackCreatedTarget(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  { keepOnlyCopies = false } = {},
): Promise<{ complete: boolean; message?: string; kept: string[] }> {
  const targetRoot = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  const created = new Set(tx.createdTargetPaths);
  if (tx.pendingTargetPath) created.add(tx.pendingTargetPath);
  // Someone may have moved the whole item back, including files the transfer hadn't copied yet.
  const entries = new Map(tx.snapshot.entries.map((entry) => [entry.path, entry]));
  const candidates = keepOnlyCopies ? [...entries.keys()] : [...created];
  const kept: string[] = [];
  /** What `kept` lists and the folders that hold it. */
  const staying = new Set<string>();
  const keep = (path: string) => {
    kept.push(path);
    staying.add(path);
  };
  const stop = (message: string) => ({ complete: false, message, kept });

  for (const relativePath of candidates.reverse()) {
    const expected = entries.get(relativePath);
    if (!expected) continue;
    const absolute = absoluteFromSnapshot(targetRoot, relativePath);
    const stat = await fs.stat(absolute);
    if (!stat) continue;

    if (!created.has(relativePath)) {
      // Never remove these. Anything that isn't part of the item stops the rollback at its folder.
      if (stat.kind !== expected.kind) continue;
      if (expected.kind === "file") {
        const isSame = (await hashFile(fs, absolute)).sha256 === expected.sha256;
        if (isSame && !(await sourceHasEntry(fs, tx, expected))) keep(relativePath);
        continue;
      }
      const names = await fs.readdir(absolute);
      if (names.length === 0) {
        if (!(await sourceHasEntry(fs, tx, expected))) keep(relativePath);
      } else if (names.every((name) => staying.has(posix.join(relativePath, name)))) {
        staying.add(relativePath);
      }
      continue;
    }
    await assertWritable(fs, dirname(absolute), "Transfer rollback parent");

    if (expected.kind === "file") {
      if (stat.kind !== "file") {
        return stop(`Rollback blocked by changed target: "${relativePath}"`);
      }
      const hashed = await hashFile(fs, absolute);
      if (hashed.sha256 !== expected.sha256) {
        return stop(`Rollback refused to remove changed target: "${relativePath}"`);
      }
      if (keepOnlyCopies && !(await sourceHasEntry(fs, tx, expected))) {
        keep(relativePath);
        continue;
      }
      await fs.removeFile(absolute);
      continue;
    }

    if (stat.kind !== "directory") {
      return stop(`Rollback blocked by changed target: "${relativePath}"`);
    }
    const names = await fs.readdir(absolute);
    if (names.length > 0) {
      if (names.every((name) => staying.has(posix.join(relativePath, name)))) {
        staying.add(relativePath);
        continue;
      }
      return stop(`Rollback refused to remove non-empty target: "${relativePath}"`);
    }
    if (keepOnlyCopies && !(await sourceHasEntry(fs, tx, expected))) {
      keep(relativePath);
      continue;
    }
    await fs.removeDirectory(absolute);
  }
  return { complete: true, kept: kept.reverse() };
}

/** Checks that the source entry still matches the snapshot without following symlinks. */
async function sourceHasEntry(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  expected: TransferSnapshotEntry,
): Promise<boolean> {
  const sourceRoot = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  const source = absoluteFromSnapshot(sourceRoot, expected.path);
  const { relativePath: fromRoot } = resolvePathWithinRoot(tx.sourceRootPath, source);
  if (await inspectPathChain(fs, tx.sourceRootPath, fromRoot)) return false;
  if ((await fs.stat(source))?.kind !== expected.kind) return false;
  return expected.kind === "directory" || (await hashFile(fs, source)).sha256 === expected.sha256;
}

export async function removeSourceSafely(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<void> {
  const sourceRoot = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  const current = await scanExistingSourceRemainder(fs, sourceRoot, tx.snapshot);
  if (!current) return;

  // One line per entry, as in `copySnapshot`: each records the entry just removed and names the next.
  let removed: string | null = null;
  const step = (pendingSourcePath: string | null): TransferProgress => {
    const progress: TransferProgress = { pendingSourcePath };
    if (removed !== null) progress.removedSourcePath = removed;
    removed = null;
    return progress;
  };
  const entries = current.entries.slice().reverse();
  for (const entry of entries) {
    const absolute = absoluteFromSnapshot(sourceRoot, entry.path);
    await recordTransferProgress(fs, tx, step(entry.path), now);
    const stat = await fs.stat(absolute);
    if (!stat) continue;
    await assertWritable(fs, dirname(absolute), "Move source parent");

    if (entry.kind === "file") {
      if (stat.kind !== "file") throw new Error(`Source changed before removal: "${entry.path}"`);
      const hashed = await hashFile(fs, absolute);
      if (hashed.sha256 !== entry.sha256) {
        throw new Error(`Source changed before removal: "${entry.path}"`);
      }
      await fs.removeFile(absolute);
    } else {
      if (stat.kind !== "directory") {
        throw new Error(`Source changed before removal: "${entry.path}"`);
      }
      if ((await fs.readdir(absolute)).length > 0) {
        throw new Error(`Source directory gained new content before removal: "${entry.path}"`);
      }
      await fs.removeDirectory(absolute);
    }
    removed = entry.path;
  }
  if (entries.length > 0) await recordTransferProgress(fs, tx, step(null), now);
}

export async function completeTransferTransaction(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  recovered: boolean,
  now: () => string,
  replacedTrashEntryId: string | null = null,
): Promise<ContentTransferExecutionResult> {
  const auditPath = await writeTransferAudit(
    fs,
    tx,
    "complete",
    recovered,
    now,
    replacedTrashEntryId,
  );
  await removeTransferTransaction(fs, tx.nestRootPath, tx.id);
  const source = auditSource(tx);
  const otherNest = otherSourceNest(tx);
  // Undo needs both Nest IDs so it can start from either Nest.
  const canBeUndone =
    transferCanBeUndone(tx.operation, source) && (otherNest === null || tx.targetNestId !== null);
  return {
    status: "complete",
    id: tx.id,
    operation: tx.operation,
    sourcePath: tx.sourcePath,
    targetPath: tx.targetPath,
    auditPath,
    recovered,
    links: transferLinkResult(tx),
    // A transfer finished by recovery can't be undone: its record can't say what a Replace trashed.
    undo:
      !recovered && canBeUndone
        ? {
            nestRootPath: tx.nestRootPath,
            fromOtherNest: !(source.scope === "nest" && source.relation === "same"),
            ...(otherNest !== null && { movedFromNest: otherNest }),
          }
        : null,
  };
}

export async function executeContentTransfer(
  plan: ContentTransferPlan,
  approval: ContentTransferApproval,
  options: ContentTransferOptions = {},
): Promise<ContentTransferExecutionResult> {
  const fs = options.fs ?? nodeFileSystem;
  requireTransferFs(fs);
  const now = options.now ?? (() => new Date().toISOString());
  if (plan.status !== "ready") return { status: "blocked", conflicts: plan.conflicts };
  if (!approval.confirmed || approval.planId !== plan.id) {
    return {
      status: "blocked",
      conflicts: [
        transferConflict(
          "stale-source",
          "Transfer approval does not match the reviewed plan",
          plan.sourcePath,
          "approval-mismatch",
        ),
      ],
    };
  }

  // Replace: everything else is checked first, so the item at the target goes to trash only for a
  // transfer that can run. Errors moving it pass through, with nothing changed.
  let replaced: TrashEntry | undefined;
  const nestRoot = plan.nestRootPath;
  if (plan.replacesTarget && nestRoot) {
    const conflicts = await currentPlanConflicts(plan, fs, true);
    if (conflicts.length > 0) return { status: "blocked", conflicts };
    const target = resolvePathWithinRoot(plan.targetRootPath, plan.targetPath).absolutePath;
    // Gone since the plan: there's nothing to replace.
    if (await fs.stat(target)) {
      replaced = await moveToTrash(nestRoot, target, {
        authority: approval.authority,
        sender: approval.sender,
        now: () => new Date(now()),
        partOfChange: true,
      });
    }
  }
  if (!replaced || !nestRoot) return runPlannedTransfer(fs, plan, approval, now);
  try {
    return await runReplacingTransfer(fs, plan, approval, now, nestRoot, replaced);
  } finally {
    await releaseTrashAudit(nodeFileSystem, nestRoot, replaced.id);
  }
}

/** Runs the transfer after Replace has moved the previous target to the trash. */
async function runReplacingTransfer(
  fs: ExecutableTransferFileSystem,
  plan: ContentTransferPlan,
  approval: ContentTransferApproval,
  now: () => string,
  nestRoot: string,
  replaced: TrashEntry,
): Promise<ContentTransferExecutionResult> {
  /** Brings back what Replace moved to trash. False when it can't, such as when its place is taken. */
  const putBack = (entry: TrashEntry) =>
    putBackFromTrash(nestRoot, entry.id, {
      authority: approval.authority,
      sender: approval.sender,
      now: () => new Date(now()),
    });

  let result: ContentTransferExecutionResult;
  try {
    result = await runPlannedTransfer(fs, plan, approval, now, replaced.id);
  } catch (error) {
    // Nothing took the target's place yet.
    await putBack(replaced);
    throw error;
  }
  // Blocked, or rolled back: the target is empty, so the replaced item goes back there. When it
  // can't, the result names it as still in the trash, as it does once a transfer is done or needs
  // recovery.
  const stopped =
    result.status === "blocked" ||
    (result.status === "interrupted" && result.recovery === "rolled-back");
  if (stopped && (await putBack(replaced))) return result;
  return { ...result, replaced };
}

/** Checks the plan once more and runs it, from its record. */
async function runPlannedTransfer(
  fs: ExecutableTransferFileSystem,
  plan: ContentTransferPlan,
  approval: ContentTransferApproval,
  now: () => string,
  replacedTrashEntryId: string | null = null,
): Promise<ContentTransferExecutionResult> {
  const freshConflicts = await currentPlanConflicts(plan, fs);
  if (freshConflicts.length > 0) return { status: "blocked", conflicts: freshConflicts };
  if (!plan.snapshot || !plan.nestRootPath) {
    return {
      status: "blocked",
      conflicts: [
        transferConflict(
          "stale-source",
          "Plan is not executable",
          plan.sourcePath,
          "plan-incomplete",
        ),
      ],
    };
  }

  const startedAt = now();
  const otherNest = otherSourceNest({
    operation: plan.operation,
    sourceNestRootPath: plan.sourceNestRootPath ?? null,
    nestRootPath: plan.nestRootPath,
  });
  const sourceNest = otherNest === null ? null : await readNestIdAndName(otherNest);
  const targetNest = otherNest === null ? null : await readNestIdAndName(plan.nestRootPath);
  const tx: TransferTransaction = {
    schema: "nido.transfer-transaction.v5",
    id: plan.id,
    operation: plan.operation,
    stage: "copying",
    authority: approval.authority,
    sender: approval.sender ?? null,
    startedAt,
    updatedAt: startedAt,
    runner: null,
    sourceRootPath: plan.sourceRootPath,
    sourcePath: plan.sourcePath,
    targetRootPath: plan.targetRootPath,
    targetPath: plan.targetPath,
    nestRootPath: plan.nestRootPath,
    sourceNestRootPath: plan.sourceNestRootPath ?? null,
    sourceNestId: sourceNest?.id ?? null,
    sourceNestName: sourceNest?.name ?? null,
    targetNestId: targetNest?.id ?? null,
    targetNestName: targetNest?.name ?? null,
    identityMigrations: plan.identityMigrations ?? [],
    copiedPages: plan.copiedPages ?? [],
    snapshot: plan.snapshot,
    createdTargetPaths: [],
    removedSourcePaths: [],
    pendingTargetPath: null,
    pendingSourcePath: null,
    linkFiles: plan.links?.files ?? [],
    linkOutcomes: [],
    pendingLinkFile: null,
    retitleId: approval.retitleId ?? null,
  };
  await refreshTransferRootCatalogs(fs, tx, "on-demand");
  await claimTransfer(tx);
  let transactionPath: string;
  try {
    transactionPath = await saveTransferTransaction(fs, tx, true);
  } catch (error) {
    // The record may be another transfer's, so leave it as it is.
    releaseChange(tx.id);
    throw error;
  }

  try {
    // Save the transaction first so recovery can find the move if the process stops here.
    await writeTransferSourceRecord(fs, tx, "interrupted", false, now).catch(async (error) => {
      // No files have been copied yet. Recovery can handle any transaction left behind.
      await removeTransferTransaction(fs, tx.nestRootPath, tx.id).catch(() => undefined);
      throw error;
    });
    return await runTransfer(fs, tx, transactionPath, now, replacedTrashEntryId);
  } finally {
    await releaseTransfer(fs, tx, now);
  }
}

async function runTransfer(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  transactionPath: string,
  now: () => string,
  /** The trash entry of the item a Replace moved out of the target, for the audit record. */
  replacedTrashEntryId: string | null,
): Promise<ContentTransferExecutionResult> {
  try {
    await copySnapshot(fs, tx, now);
    tx.stage = "verifying";
    await checkpointTransfer(fs, tx, now);
    const sourceAbsolute = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
    const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
    if (!(await verifySnapshotAt(fs, targetAbsolute, tx.snapshot))) {
      throw new Error("Post-transfer destination verification failed");
    }
    if (!(await verifySnapshotAt(fs, sourceAbsolute, tx.snapshot))) {
      throw new Error("Transfer source changed during execution");
    }

    if (tx.operation === "copy") {
      tx.stage = "updating-links";
      await checkpointTransfer(fs, tx, now);
      await updateTransferLinks(fs, tx, now);
      tx.stage = "finalizing";
      await checkpointTransfer(fs, tx, now);
      await writeCopiedPages(fs, tx);
      await finalizeTransferDomainState(fs, tx);
      return await completeTransferTransaction(fs, tx, false, now, replacedTrashEntryId);
    }

    tx.stage = "removing-source";
    await checkpointTransfer(fs, tx, now);
    await removeSourceSafely(fs, tx, now);
    if (await fs.stat(sourceAbsolute)) throw new Error("Move source still exists after cleanup");
    if (!(await verifySnapshotAt(fs, targetAbsolute, tx.snapshot))) {
      throw new Error("Move destination changed during source cleanup");
    }
    tx.stage = "updating-links";
    await checkpointTransfer(fs, tx, now);
    await updateTransferLinks(fs, tx, now);
    tx.stage = "finalizing";
    await checkpointTransfer(fs, tx, now);
    await finalizeTransferDomainState(fs, tx);
    return await completeTransferTransaction(fs, tx, false, now, replacedTrashEntryId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (tx.stage === "copying" || tx.stage === "verifying") {
      const rollback = await rollbackCreatedTarget(fs, tx);
      if (rollback.complete) {
        const audited = await tryWriteTransferAudit(fs, tx, "rolled-back", false, now);
        if (audited) {
          await removeTransferTransaction(fs, tx.nestRootPath, tx.id);
          return {
            status: "interrupted",
            id: tx.id,
            message,
            recovery: "rolled-back",
            transactionPath: null,
          };
        }
        return {
          status: "interrupted",
          id: tx.id,
          message: `${message}; rollback completed but audit finalization still requires recovery`,
          recovery: "required",
          transactionPath,
        };
      }
      await tryWriteTransferAudit(fs, tx, "interrupted", false, now);
      return {
        status: "interrupted",
        id: tx.id,
        message: rollback.message ?? message,
        recovery: "required",
        transactionPath,
      };
    }
    await tryWriteTransferAudit(fs, tx, "interrupted", false, now);
    return { status: "interrupted", id: tx.id, message, recovery: "required", transactionPath };
  }
}
