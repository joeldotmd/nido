export const MAX_TRIES_PER_VISITOR = 5;
export const TRIES_PAUSE_MS = 60_000;
const FORGET_AFTER_MS = 10 * 60_000;
const MAX_VISITORS = 1_000;

type Tries = { count: number; lastAt: number; pausedUntil: number };

/** Tracks attempts by visitor in this API process. A successful code clears the count. */
export type CodeTries = {
  start(visitor: string, now: number): number;
  pausedFor(visitor: string, now: number): number;
  clear(visitor: string): void;
};

/** Count each attempt before awaiting file access so simultaneous guesses share the limit. */
export function createCodeTries(): CodeTries {
  const visitors = new Map<string, Tries>();

  const current = (visitor: string, now: number): Tries | undefined => {
    const tries = visitors.get(visitor);
    if (!tries) return undefined;
    const paused = tries.pausedUntil > now;
    const over = tries.pausedUntil !== 0 && !paused;
    if (over || (!paused && now - tries.lastAt > FORGET_AFTER_MS)) {
      visitors.delete(visitor);
      return undefined;
    }
    return tries;
  };
  const pausedFor = (visitor: string, now: number) =>
    Math.max(0, (current(visitor, now)?.pausedUntil ?? 0) - now);

  return {
    pausedFor,
    start(visitor, now) {
      const paused = pausedFor(visitor, now);
      if (paused > 0) return paused;
      const count = (current(visitor, now)?.count ?? 0) + 1;
      visitors.delete(visitor);
      visitors.set(visitor, {
        count,
        lastAt: now,
        pausedUntil: count >= MAX_TRIES_PER_VISITOR ? now + TRIES_PAUSE_MS : 0,
      });
      if (visitors.size > MAX_VISITORS) visitors.delete(visitors.keys().next().value!);
      return 0;
    },
    clear: (visitor) => void visitors.delete(visitor),
  };
}
