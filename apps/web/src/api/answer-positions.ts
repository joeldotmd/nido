import { replaceEqualDeep } from "@tanstack/react-query";

/**
 * Each response object keeps the position at which the API began reading. Objects the app creates
 * or edits locally have no position, so the app checks the server again when live updates start.
 */
const positions = new WeakMap<object, string>();

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Records the position for `answer` or clears it if `position` is null. */
export function markPosition<T>(answer: T, position: string | null): T {
  if (!isObject(answer)) return answer;
  if (position === null) positions.delete(answer);
  else positions.set(answer, position);
  return answer;
}

/** Returns the position recorded for `answer`, or `null` if none was recorded. */
export function positionOf(answer: unknown): string | null {
  return isObject(answer) ? (positions.get(answer) ?? null) : null;
}

/**
 * Reuse unchanged parts of `old` as the cache normally does. Even if the cache reuses the entire
 * object, the latest read confirms its contents at the position recorded for `next`.
 */
export function keepPosition(old: unknown, next: unknown): unknown {
  return markPosition(replaceEqualDeep(old, next), positionOf(next));
}

/**
 * Returns true if the read began at or after `start` in the same API process. Counts in
 * `<process>:<count>` are comparable only within one process.
 */
export function readSince(answer: unknown, start: string): boolean {
  const [process, count] = positionOf(answer)?.split(":") ?? [];
  const [startProcess, startCount] = start.split(":");
  return process !== undefined && process === startProcess && Number(count) >= Number(startCount);
}
