import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { fileLockPath, fileLockTakeoverPath, takeFileLock } from "../filesystem/file-lock.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isNidoTempName, nidoTempName } from "../filesystem/nest-exclusions.js";
import { inspectPathChain, resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { isValidUuidv7 } from "../utils/id.js";
import { isChangeRunning } from "./change-runner.js";
import { copiedPagePaths, writeCopiedPages } from "./copied-pages.js";
import { requireTransferFs, type ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import {
  completeTransferTransaction,
  finalizeTransferDomainState,
  removeSourceSafely,
  rollbackCreatedTarget,
} from "./transfer-execution.js";
import {
  linkEditedSnapshotPaths,
  linkEditedSourcePaths,
  updateTransferLinks,
} from "./transfer-links.js";
import { claimTransfer, lockRecovery, releaseTransfer } from "./transfer-runner.js";
import { absoluteFromSnapshot, verifySnapshotAt } from "./transfer-snapshot.js";
import {
  TransferRecordError,
  auditSource,
  checkpointTransfer,
  listTransferTransactionIds,
  loadTransferTransaction,
  peekTransferTransaction,
  removeTransferTransaction,
  transactionRelativePath,
  tryWriteTransferAudit,
  writeTransferSourceRecord,
} from "./transfer-state.js";
import type { UnfinishedTransfer, UnreadableTransfer } from "./move-review.js";
import type {
  ContentTransferExecutionResult,
  ContentTransferOptions,
  ContentTransferSnapshot,
  TransferTransaction,
} from "./transfer-types.js";

export type { UnfinishedTransfer, UnreadableTransfer };

function unfinishedTransfer(
  tx: TransferTransaction,
  id: string,
): Omit<UnfinishedTransfer, "running"> {
  // Recovery finds a record by its file name, so a record naming another ID can't be recovered.
  if (tx.id !== id)
    throw new TransferRecordError(
      "other-transfer",
      `The record names another transfer: "${tx.id}"`,
    );
  const source = auditSource(tx);
  const target = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  return {
    id: tx.id,
    operation: tx.operation,
    sourcePath: source.scope === "nest" ? source.path : source.name,
    targetPath: relative(tx.nestRootPath, target).split(sep).join("/") || ".",
    startedAt: tx.startedAt,
    recovery: tx.stage === "copying" ? "roll-back" : "finish",
  };
}

/**
 * Keep the reason from the record check. For file errors, report only a known permission failure.
 */
function unreadableReason(error: unknown): Pick<UnreadableTransfer, "reason"> {
  if (error instanceof TransferRecordError) return { reason: error.reason };
  const code = fileErrorCode(error);
  return code === "EACCES" || code === "EPERM" ? { reason: "not-allowed" } : {};
}

/**
 * Read the source Nest's root path from the unfinished transfer's record without changing anything.
 * Return null if the item came from outside every Nest or no unfinished transfer has this ID.
 */
export async function readTransferSourceNest(
  nestRootPath: string,
  id: string,
): Promise<string | null> {
  if (!isValidUuidv7(id)) return null;
  const tx = await peekTransferTransaction(nodeFileSystem, resolve(nestRootPath), id);
  return tx?.sourceNestRootPath ?? null;
}

/**
 * The Nest's unfinished transfers, oldest first. A record that can't be read is listed apart, so
 * it neither hides the others nor goes unnoticed.
 */
export async function listUnfinishedTransfers(
  nestRootPath: string,
  options: Pick<ContentTransferOptions, "fs"> = {},
): Promise<{ transfers: UnfinishedTransfer[]; unreadable: UnreadableTransfer[] }> {
  const fs = options.fs ?? nodeFileSystem;
  requireTransferFs(fs);
  const root = resolve(nestRootPath);
  const transfers: UnfinishedTransfer[] = [];
  const unreadable: UnreadableTransfer[] = [];
  for (const id of await listTransferTransactionIds(fs, root)) {
    try {
      // A transfer may be running: read it the way that's safe while it saves, and skip it once
      // it has finished.
      const tx = await peekTransferTransaction(fs, root, id);
      if (!tx) continue;
      const running = await isChangeRunning(tx);
      // A transfer can finish between reading its record and checking who’s running it.
      // If the record is gone, there’s nothing left to finish.
      if (!running && !(await peekTransferTransaction(fs, root, id))) continue;
      transfers.push({ ...unfinishedTransfer(tx, id), running });
    } catch (error) {
      unreadable.push({
        id,
        path: transactionRelativePath(id),
        message: error instanceof Error ? error.message : String(error),
        ...unreadableReason(error),
      });
    }
  }
  transfers.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return { transfers, unreadable };
}

/** The line clients show for each file in a result's `keptPaths`. */
export const keptPathText = (path: string) =>
  `Kept \`${path}\` because its original was changed or moved.`;

export async function recoverContentTransfer(
  nestRootPath: string,
  id: string,
  options: ContentTransferOptions = {},
): Promise<ContentTransferExecutionResult> {
  const fs = options.fs ?? nodeFileSystem;
  requireTransferFs(fs);
  const now = options.now ?? (() => new Date().toISOString());
  // The ID names a file under `.nido`, so nothing but an ID may reach the path.
  if (!isValidUuidv7(id)) throw new Error(`Unable to recover "${id}": it isn't a transfer ID.`);
  const noTransfer = new Error(
    `Unable to recover "${id}": this Nest has no unfinished transfer with that ID.`,
  );
  if (!(await listTransferTransactionIds(fs, resolve(nestRootPath))).includes(id)) throw noTransfer;
  const unlock = await lockRecovery(fs, resolve(nestRootPath), id);
  try {
    // Read only under the lock: a recovery that held it before may have finished the transfer.
    if (!(await listTransferTransactionIds(fs, resolve(nestRootPath))).includes(id)) {
      throw noTransfer;
    }
    const tx = await loadRecord(fs, nestRootPath, id);
    if (await isChangeRunning(tx)) {
      throw new Error(`Unable to recover "${id}": it's still running.`);
    }
    return await recoverClaimed(fs, tx, now);
  } finally {
    await unlock();
  }
}

async function loadRecord(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
): Promise<TransferTransaction> {
  return (
    loadTransferTransaction(fs, resolve(nestRootPath), id)
      // The list's checks too, so recovery never acts on a transfer other than the one named.
      .then((loaded) => {
        unfinishedTransfer(loaded, id);
        return loaded;
      })
      .catch((error) => {
        // A schema error can run over many lines; the record's path says where to look.
        const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
        throw new Error(
          `Unable to read transfer "${id}" (\`${transactionRelativePath(id)}\`): ${reason}`,
        );
      })
  );
}

async function recoverClaimed(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<ContentTransferExecutionResult> {
  const transactionPath = resolvePathWithinRoot(
    tx.nestRootPath,
    transactionRelativePath(tx.id),
  ).absolutePath;
  const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  const sourceAbsolute = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;

  // Named in the record, so another process doesn't recover it at the same time.
  await claimTransfer(tx);
  try {
    await checkpointTransfer(fs, tx, now);
    // Recovery can finish without updating the source record if the Nest is gone.
    await writeTransferSourceRecord(fs, tx, "interrupted", true, now).catch(() => undefined);
    return await recoverTransfer(fs, tx, transactionPath, targetAbsolute, sourceAbsolute, now);
  } finally {
    await releaseTransfer(fs, tx, now);
  }
}

/**
 * Before verifying the snapshot, remove matching temporary files and locks beside the files in
 * `edited`. These paths are relative to the snapshot root. Keep every entry in the snapshot,
 * including temporary files that came with the folder.
 *
 * Taking and releasing a lock can remove a stale copy of it. The snapshot comparison therefore
 * ignores locks for files in `edited`.
 */
async function removeInterruptedWrites(
  fs: ExecutableTransferFileSystem,
  contentRoot: string,
  rootAbsolute: string,
  snapshot: ContentTransferSnapshot,
  edited: ReadonlySet<string>,
): Promise<void> {
  const expected = new Set(snapshot.entries.map((entry) => entry.path));
  const found = new Map<string, string[]>();
  for (const path of edited) {
    const file = absoluteFromSnapshot(rootAbsolute, path);
    const folder = dirname(file);
    if (!found.has(folder)) {
      const names = await fs.readdir(folder).catch(() => []);
      found.set(
        folder,
        names.filter(
          (name) => isNidoTempName(name) && !expected.has(posix.join(posix.dirname(path), name)),
        ),
      );
    }
    const lock = basename(fileLockPath(file));
    const takeover = basename(fileLockTakeoverPath(file));
    const left = found.get(folder)!.filter((name) => {
      const id = name.slice(-".tmp".length - 36, -".tmp".length);
      // For very long names, the temporary file name contains only the suffix. The lock name still
      // identifies the file.
      return (
        name === lock ||
        name === takeover ||
        (isValidUuidv7(id) && name === nidoTempName(basename(file), id))
      );
    });
    if (left.length === 0) continue;
    // Skip cleanup through symlinks inside the item. Taking a lock or deleting a file there could
    // affect files outside the Nest. The snapshot check rejects these symlinks.
    const { relativePath } = resolvePathWithinRoot(contentRoot, folder);
    if (await inspectPathChain(fs, contentRoot, relativePath)) continue;
    // Take over a stale lock or wait for the current writer. Skip cleanup if the lock is still
    // busy.
    const letGo = await takeFileLock(
      fs,
      file,
      (ms) => new Promise<void>((done) => setTimeout(done, ms)),
    );
    if (!letGo) continue;
    try {
      for (const name of left) {
        // The snapshot check will stop recovery if an unexpected file remains.
        if (name !== lock) await fs.removeFile(join(folder, name)).catch(() => undefined);
      }
    } finally {
      await letGo();
    }
  }
}

async function recoverTransfer(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  transactionPath: string,
  targetAbsolute: string,
  sourceAbsolute: string,
  now: () => string,
): Promise<ContentTransferExecutionResult> {
  try {
    // The snapshot check starts at the item and misses symlinks above it. Check the full
    // destination path from the Nest root before writing or deleting files.
    if (await inspectPathChain(fs, tx.targetRootPath, tx.targetPath)) {
      throw new Error("Unable to verify the transfer destination during recovery");
    }
    // Rollback checks each source path as it reads the file. A move no longer needs the
    // source once it starts updating links.
    const usesSource =
      tx.stage !== "copying" &&
      (tx.operation === "copy" || (tx.stage !== "updating-links" && tx.stage !== "finalizing"));
    if (usesSource && (await inspectPathChain(fs, tx.sourceRootPath, tx.sourcePath))) {
      throw new Error(
        tx.operation === "copy"
          ? "Recovery found changed copy source"
          : "Unable to finish cleaning up the move's source during recovery",
      );
    }
    if (tx.stage === "copying") {
      // Someone may have moved the only copy back to the destination after the transfer stopped.
      const rollback = await rollbackCreatedTarget(fs, tx, { keepOnlyCopies: true });
      if (!rollback.complete) {
        await tryWriteTransferAudit(fs, tx, "interrupted", true, now);
        return {
          status: "interrupted",
          id: tx.id,
          message: rollback.message ?? "Transfer rollback requires manual resolution",
          recovery: "required",
          transactionPath,
        };
      }
      const targetPath = unfinishedTransfer(tx, tx.id).targetPath;
      const keptPaths = rollback.kept.map((path) => posix.join(targetPath, path));
      const audited = await tryWriteTransferAudit(fs, tx, "rolled-back", true, now, keptPaths);
      if (!audited) {
        return {
          status: "interrupted",
          id: tx.id,
          message: "Transfer rollback completed but audit finalization still requires recovery",
          recovery: "required",
          transactionPath,
        };
      }
      await removeTransferTransaction(fs, tx.nestRootPath, tx.id);
      return {
        status: "interrupted",
        id: tx.id,
        message: "Interrupted transfer rolled back safely",
        recovery: "rolled-back",
        ...(keptPaths.length > 0 && { keptPaths }),
        transactionPath: null,
      };
    }

    // Once the link step has started, moved files may hold their new links, and once a copy is
    // finalizing, its Pages may hold their new IDs.
    const edited =
      tx.stage === "updating-links" || tx.stage === "finalizing"
        ? new Set([...linkEditedSnapshotPaths(tx), ...copiedPagePaths(tx)])
        : new Set<string>();
    await removeInterruptedWrites(fs, tx.targetRootPath, targetAbsolute, tx.snapshot, edited);
    if (!(await verifySnapshotAt(fs, targetAbsolute, tx.snapshot, edited))) {
      throw new Error("Unable to verify the transfer destination during recovery");
    }
    if (tx.operation === "copy") {
      // Once the link step has started, the original's files may hold their fixed links too.
      const editedSource =
        tx.stage === "updating-links" || tx.stage === "finalizing"
          ? linkEditedSourcePaths(tx)
          : new Set<string>();
      await removeInterruptedWrites(
        fs,
        tx.sourceRootPath,
        sourceAbsolute,
        tx.snapshot,
        editedSource,
      );
      if (!(await verifySnapshotAt(fs, sourceAbsolute, tx.snapshot, editedSource))) {
        throw new Error("Recovery found changed copy source");
      }
      // The link step runs first: its edits were planned from the copied bytes, and a Page's new ID
      // and title leave its links as they are.
      if (tx.stage !== "finalizing") {
        tx.stage = "updating-links";
        await checkpointTransfer(fs, tx, now);
        await updateTransferLinks(fs, tx, now);
        tx.stage = "finalizing";
        await checkpointTransfer(fs, tx, now);
      }
      await writeCopiedPages(fs, tx);
      await finalizeTransferDomainState(fs, tx);
      return await completeTransferTransaction(fs, tx, true, now);
    }

    if (tx.stage !== "updating-links" && tx.stage !== "finalizing") {
      tx.stage = "removing-source";
      await checkpointTransfer(fs, tx, now);
      await removeSourceSafely(fs, tx, now);
      if (await fs.stat(sourceAbsolute)) {
        throw new Error("Unable to finish cleaning up the move's source during recovery");
      }
      if (!(await verifySnapshotAt(fs, targetAbsolute, tx.snapshot))) {
        throw new Error("Recovery destination verification failed after move cleanup");
      }
    }
    if (tx.stage !== "finalizing") {
      tx.stage = "updating-links";
      await checkpointTransfer(fs, tx, now);
      await updateTransferLinks(fs, tx, now);
    }
    await finalizeTransferDomainState(fs, tx);
    return await completeTransferTransaction(fs, tx, true, now);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const systemCode = fileErrorCode(error);
    await tryWriteTransferAudit(fs, tx, "interrupted", true, now);
    return {
      status: "interrupted",
      id: tx.id,
      message,
      ...(systemCode !== undefined && { systemCode }),
      recovery: "required",
      transactionPath,
    };
  }
}
