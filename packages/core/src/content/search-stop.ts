/** Timers with longer delays fire immediately. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** The caller must call `clear` when the search ends. */
export function stopAfter({ signal, maxTimeMs }: { signal?: AbortSignal; maxTimeMs?: number }) {
  const timeUp = new AbortController();
  const timer =
    maxTimeMs === undefined
      ? undefined
      : setTimeout(() => timeUp.abort(), Math.min(maxTimeMs, LONGEST_TIMER_MS));
  const stop = signal ? AbortSignal.any([signal, timeUp.signal]) : timeUp.signal;
  return {
    signal: stop,
    /**
     * Resolves to null when the search stops, even if `work` never settles. Without cleanup
     * after each call, the signal would keep every file's text in memory until the search ends.
     */
    orStop: <T>(work: Promise<T>): Promise<T | null> =>
      new Promise((resolve, reject) => {
        const onStop = () => resolve(null);
        if (stop.aborted) onStop();
        else stop.addEventListener("abort", onStop, { once: true });
        work.then(resolve, reject).finally(() => stop.removeEventListener("abort", onStop));
      }),
    reason: (): "signal" | "time" => (signal?.aborted ? "signal" : "time"),
    clear: () => clearTimeout(timer),
  };
}
