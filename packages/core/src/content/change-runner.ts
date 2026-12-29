import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "../filesystem/process-liveness.js";

// A change can stop while its process stays alive, so for this process's own changes only this set
// says which are still running.
const runningHere = new Set<string>();

/**
 * Names this process as the change's runner, to save in its record. Clear the saved runner when the
 * change ends, also after an error, and then call `releaseChange`.
 */
export async function claimChange(id: string): Promise<ProcessIdentity> {
  const runner = await currentProcessIdentity();
  runningHere.add(id);
  return runner;
}

/** Forgets the claim in this process only. The record on disk stays as it is. */
export function releaseChange(id: string): void {
  runningHere.delete(id);
}

/** Whether a process is running the change right now, this one or another. */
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
