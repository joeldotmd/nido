import { fileErrorCode } from "../filesystem/file-errors.js";
import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "../filesystem/process-liveness.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { claimChange, releaseChange } from "./change-runner.js";
import type { ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import {
  assertManagedFileSafe,
  checkpointTransfer,
  recoveryLockRelativePath,
  releaseTransferSourceRecord,
  transactionRelativePath,
} from "./transfer-state.js";
import type { TransferTransaction } from "./transfer-types.js";

/** Names this process as the transfer's runner. Call `releaseTransfer` once it stops. */
export async function claimTransfer(tx: TransferTransaction): Promise<void> {
  tx.runner = await claimChange(tx.id);
}

/**
 * Release interrupted transfers for recovery. A failed write can leave the recorded claim in place
 * until this process exits.
 */
export async function releaseTransfer(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<void> {
  try {
    await releaseTransferSourceRecord(fs, tx).catch(() => undefined);
    // A transfer that finished, or rolled back, has no record left to write.
    const record = resolvePathWithinRoot(tx.nestRootPath, transactionRelativePath(tx.id));
    if (!(await fs.stat(record.absolutePath).catch(() => null))) return;
    tx.runner = null;
    await checkpointTransfer(fs, tx, now).catch(() => undefined);
  } finally {
    // Releasing earlier could let recovery in this process take over while the transfer record
    // still names us.
    releaseChange(tx.id);
  }
}

/**
 * Give the process time to write its identity. After 1m, assume it crashed.
 */
const UNREADABLE_LOCK_AGE_MS = 60_000;

/** The change or its recovery may still be running. */
export class StillRunningError extends Error {
  constructor(id: string) {
    super(`Unable to recover "${id}": it's still running.`);
    this.name = "StillRunningError";
  }
}

/**
 * Allow only one recovery per transfer or undo. An undo supplies its own lock path. Reclaim locks
 * left by dead processes and return a callback that releases the lock.
 */
export async function lockRecovery(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
  lockRelativePath = recoveryLockRelativePath(id),
): Promise<() => Promise<void>> {
  const path = await assertManagedFileSafe(fs, nestRootPath, lockRelativePath);
  const self = JSON.stringify(await currentProcessIdentity());
  // Twice: once more after taking over a lock left by a process that's gone.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.writeTextExclusive(path, self);
      return () => fs.removeFile(path).catch(() => undefined);
    } catch (error) {
      if (fileErrorCode(error) !== "EEXIST") throw error;
    }
    const held = await fs.readText(path).catch(() => null);
    let holder: ProcessIdentity | null = null;
    try {
      holder = held === null ? null : (JSON.parse(held) as ProcessIdentity);
    } catch {
      // The process may still be writing its identity or may have crashed mid-write.
    }
    let isHeld = true;
    if (typeof holder?.pid === "number") {
      isHeld = await isProcessRunning(holder);
    } else if (held !== null) {
      const { mtimeMs = Date.now() } = (await fs.describe(path)) ?? {};
      isHeld = Date.now() - mtimeMs < UNREADABLE_LOCK_AGE_MS;
    }
    if (isHeld) throw new StillRunningError(id);
    // Recheck ownership before removal. Two recoveries racing over a stale lock could still remove
    // a replacement between this read and unlink.
    if ((await fs.readText(path).catch(() => null)) === held) {
      await fs.removeFile(path).catch(() => undefined);
    }
  }
  throw new StillRunningError(id);
}
