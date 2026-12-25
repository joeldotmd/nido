import { fileErrorCode } from "../filesystem/file-errors.js";
import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "../filesystem/process-liveness.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import type { ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import {
  assertManagedFileSafe,
  checkpointTransfer,
  recoveryLockRelativePath,
  transactionRelativePath,
} from "./transfer-state.js";
import type { TransferTransaction } from "./transfer-types.js";

// A transfer can stop while its process stays alive, so for this process's own transfers only
// this set says which are still running.
const runningHere = new Set<string>();

/** Names this process as the transfer's runner. Call `releaseTransfer` once it stops. */
export async function claimTransfer(tx: TransferTransaction): Promise<void> {
  tx.runner = await currentProcessIdentity();
  runningHere.add(tx.id);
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
    // A transfer that finished, or rolled back, has no record left to write.
    const record = resolvePathWithinRoot(tx.nestRootPath, transactionRelativePath(tx.id));
    if (!(await fs.stat(record.absolutePath).catch(() => null))) return;
    tx.runner = null;
    await checkpointTransfer(fs, tx, now).catch(() => undefined);
  } finally {
    // Releasing earlier could let recovery in this process take over while the transfer record
    // still names us.
    releaseTransferHere(tx.id);
  }
}

/** Forgets the claim in this process only, leaving the record as it is. */
export function releaseTransferHere(id: string): void {
  runningHere.delete(id);
}

/** Whether a process is running the transfer right now, this one or another. */
export async function isTransferRunning(tx: TransferTransaction): Promise<boolean> {
  if (tx.runner === null) return false;
  const self = await currentProcessIdentity();
  if (tx.runner.pid === self.pid && tx.runner.startedAt === self.startedAt) {
    return runningHere.has(tx.id);
  }
  return isProcessRunning(tx.runner);
}

function stillRunning(id: string): Error {
  return new Error(`Unable to recover "${id}": it's still running.`);
}

/**
 * Only one recovery may proceed. Reclaim locks from dead processes and return a release callback.
 */
export async function lockRecovery(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
): Promise<() => Promise<void>> {
  const path = await assertManagedFileSafe(fs, nestRootPath, recoveryLockRelativePath(id));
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
      // Being written right now, or cut short: either way, not ours to take.
    }
    if (holder === null || typeof holder.pid !== "number" || (await isProcessRunning(holder))) {
      throw stillRunning(id);
    }
    // Recheck ownership before removal. Two recoveries racing over a stale lock could still remove
    // a replacement between this read and unlink.
    if ((await fs.readText(path).catch(() => null)) === held) {
      await fs.removeFile(path).catch(() => undefined);
    }
  }
  throw stillRunning(id);
}
