// Run moves, renames, and undos one at a time in each Nest so each check sees the files left by the
// previous change. Keep the queue outside the Nest view so switching Nests doesn’t discard pending
// changes.

const last = new Map<string, Promise<void>>();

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

/** Clear all queues between tests. */
export const forgetLine = () => last.clear();
