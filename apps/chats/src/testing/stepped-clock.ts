/**
 * For reproducible runs, start `new Date()` at `start` and advance one second per read. Leave
 * `Date.now()` and `new Date(value)` unchanged so waits and timeouts use real time. Return a
 * function that restores the clock.
 */
export function useSteppedClock(start: string): () => void {
  const RealDate = Date;
  let next = RealDate.parse(start);
  if (Number.isNaN(next)) throw new Error(`Unable to read the clock's start time: ${start}`);
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      if (args.length > 0) return Reflect.construct(target, args, newTarget);
      const now = next;
      next += 1000;
      return Reflect.construct(target, [now], newTarget);
    },
  });
  return () => {
    globalThis.Date = RealDate;
  };
}
