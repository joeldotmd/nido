// Run moves, renames, and undos one at a time in each Nest so each check sees the files left by the
// previous change. Keep the queue outside the Nest view so switching Nests doesn’t discard pending
// changes.

const last = new Map<string, Promise<void>>();

// Track title saves, moves to trash, and restores that run outside the move queue in this window.
const beside = new Map<string, Set<Promise<unknown>>>();

// Track uploads that can replace items separately so a long upload won’t delay Undo for newer
// changes.
type Upload = { at: number; recorded: Promise<boolean> };
const uploads = new Map<string, Set<Upload>>();

// Count queued and running changes per Nest. Undo and Redo move existing steps between lists, so
// they don’t count as new changes.
const running = new Map<string, number>();

function countWhileRunning(nestId: string, change: Promise<unknown>): void {
  running.set(nestId, changesRunning(nestId) + 1);
  const forget = () => running.set(nestId, Math.max(0, changesRunning(nestId) - 1));
  change.then(forget, forget);
}

/** The number of changes running or waiting in this Nest, not counting Undo and Redo. */
export const changesRunning = (nestId: string) => running.get(nestId) ?? 0;

/** Whether this window has a change running or queued in this Nest. */
export const isLineBusy = (nestId: string) => last.has(nestId);

/**
 * Run `change` after earlier changes in this Nest finish, even if one failed. Set `isUndo` for Undo
 * and Redo.
 */
export function inLine<T>(nestId: string, change: () => Promise<T>, isUndo = false): Promise<T> {
  const before = last.get(nestId);
  const result = before ? before.then(change) : change();
  if (!isUndo) countWhileRunning(nestId, result);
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
 * Set `isUndo` when a restore reverses a move to trash. The shortcut must wait for it without
 * expecting a new history entry.
 */
export function besideLine<T>(nestId: string, change: Promise<T>, isUndo = false): Promise<T> {
  if (!isUndo) countWhileRunning(nestId, change);
  const others = beside.get(nestId) ?? new Set();
  beside.set(nestId, others.add(change));
  const forget = () => {
    others.delete(change);
    if (others.size === 0 && beside.get(nestId) === others) beside.delete(nestId);
  };
  change.then(forget, forget);
  return change;
}

/**
 * Use the upload’s start mark from `nextMark`. The caller must ensure `recorded` resolves to `true`
 * if the upload added an undo step and `false` otherwise, even on failure.
 */
export function trackUpload(nestId: string, at: number, recorded: Promise<boolean>): void {
  const running = uploads.get(nestId) ?? new Set();
  const upload = { at, recorded };
  uploads.set(nestId, running.add(upload));
  void recorded.then(() => running.delete(upload));
}

/** Among uploads still running, return the one with the latest start mark at or before `until`. */
export const newestUpload = (nestId: string, until = Infinity): Upload | undefined =>
  [...(uploads.get(nestId) ?? [])].filter(({ at }) => at <= until).sort((a, b) => b.at - a.at)[0];

/** Whether this Nest has queued changes or changes running outside the queue, not counting uploads. */
export const isChanging = (nestId: string) => last.has(nestId) || beside.has(nestId);

/**
 * Wait for this Nest’s changes to finish, including any that start while we wait. Handle uploads
 * separately.
 */
export async function changesSettled(nestId: string): Promise<void> {
  while (isChanging(nestId)) {
    await Promise.allSettled([last.get(nestId), ...(beside.get(nestId) ?? [])]);
  }
}

/** Clear all queues between tests. */
export function forgetLine(): void {
  last.clear();
  beside.clear();
  uploads.clear();
  running.clear();
}
