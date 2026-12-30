import { useSyncExternalStore } from "react";

/** All screens in this window share install progress by ID. */
export function createInstallStore<Progress extends { kind: string }>(none: Progress) {
  let progress: Readonly<Record<string, Progress>> = {};
  const listeners = new Set<() => void>();
  const change = (next: typeof progress) => {
    progress = next;
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    get: (id: string): Progress => progress[id] ?? none,
    set: (id: string, next: Progress) => change({ ...progress, [id]: next }),
    /** When the stream opens, it sends the latest step for every running install again. */
    forgetRunning: () =>
      change(
        Object.fromEntries(Object.entries(progress).filter(([, { kind }]) => kind !== "running")),
      ),
    reset: () => change({}),
    use: (): ((id: string) => Progress) => {
      const current = useSyncExternalStore(subscribe, () => progress);
      return (id) => current[id] ?? none;
    },
  };
}

/** The failed request's message, or “Unknown error.” if it has none. */
export function refusalText(error: unknown): string {
  return error instanceof Error && error.message !== "" ? error.message : "Unknown error.";
}
