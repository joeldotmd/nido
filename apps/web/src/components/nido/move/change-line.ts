// Run moves, renames, and undos one at a time in each Nest so each check sees the files left by the
// previous change. Keep the queue outside the Nest view so switching Nests doesn’t discard pending
// changes.

const last = new Map<string, Promise<void>>();

// Track title saves, moves to trash, and restores that run outside the move queue in this window.
const beside = new Map<string, Set<Promise<unknown>>>();

/** Whether this window has a change running or queued in this Nest. */
export const isLineBusy = (nestId: string) => last.has(nestId);

/** Run `change` after earlier changes in this Nest finish, even if one failed. */
export function inLine<T>(nestId: string, change: () => Promise<T>): Promise<T> {
  const before = last.get(nestId);
  const result = before ? before.then(change) : change();
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  last.set(nestId, settled);
  void settled.then(() => {
    if (last.get(nestId) === settled) last.delete(nestId);
  });
  return result;
}

/**
 * Track this change so keyboard Undo and Redo can wait for it without adding it to the move queue.
 */
export function besideLine<T>(nestId: string, change: Promise<T>): Promise<T> {
  const running = beside.get(nestId) ?? new Set();
  beside.set(nestId, running.add(change));
  const forget = () => {
    running.delete(change);
    if (running.size === 0 && beside.get(nestId) === running) beside.delete(nestId);
  };
  change.then(forget, forget);
  return change;
}

/** Whether this Nest has queued changes or changes running outside the queue. */
export const isChanging = (nestId: string) => last.has(nestId) || beside.has(nestId);

/** Wait for all tracked changes in this Nest, including any that start while we wait. */
export async function changesSettled(nestId: string): Promise<void> {
  while (isChanging(nestId)) {
    await Promise.allSettled([last.get(nestId), ...(beside.get(nestId) ?? [])]);
  }
}

/** Clear all queues between tests. */
export function forgetLine(): void {
  last.clear();
  beside.clear();
}
