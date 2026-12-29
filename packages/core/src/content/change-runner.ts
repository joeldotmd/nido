import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "../filesystem/process-liveness.js";

// This process can outlive its changes, so check local IDs even if the record still names us.
const runningHere = new Set<string>();

/**
 * Track the change locally and save the returned process identity in its record.
 * On success or failure, clear the saved runner before calling `releaseChange`.
 */
export async function claimChange(id: string): Promise<ProcessIdentity> {
  const runner = await currentProcessIdentity();
  runningHere.add(id);
  return runner;
}

/** Releases only the local claim. The caller updates the record on disk. */
export function releaseChange(id: string): void {
  runningHere.delete(id);
}

/** Checks the local claim for this process or the saved process identity for another. */
export async function isChangeRunning(change: {
  id: string;
  runner: ProcessIdentity | null;
}): Promise<boolean> {
  if (change.runner === null) return false;
  const self = await currentProcessIdentity();
  if (change.runner.pid === self.pid && change.runner.startedAt === self.startedAt) {
    return runningHere.has(change.id);
  }
  return isProcessRunning(change.runner);
}
