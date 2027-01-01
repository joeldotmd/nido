/** When a save is due. Times are milliseconds on a clock that only goes forward. */
import type { SaveReason } from "./save-message.js";
import type { VersionHistorySettings } from "./version-history-settings.js";

const MINUTE_MS = 60_000;

/** How long a big change can hold back saves in its Nest. */
export const CHANGE_LIMIT_MS = 30 * MINUTE_MS;

const WHOLE_SAVE_INTERVAL_MS = 24 * 60 * MINUTE_MS;
/** Daily saves and housekeeping wait when another save is due this soon. */
const QUIET_MS = MINUTE_MS;

const RETRY_MINUTES = [1, 2, 5, 10, 30] as const;

/** When the first and the last change happened that no version has yet. */
export type UnsavedChanges = { firstAt: number; lastAt: number };

export function addChange(unsaved: UnsavedChanges | null, at: number): UnsavedChanges {
  return { firstAt: unsaved?.firstAt ?? at, lastAt: at };
}

/** Joins what a failed save took with what changed since. */
export function joinChanges(
  taken: UnsavedChanges | null,
  since: UnsavedChanges | null,
): UnsavedChanges | null {
  if (taken === null || since === null) return taken ?? since;
  return { firstAt: taken.firstAt, lastAt: since.lastAt };
}

export function nextSave(
  { firstAt, lastAt }: UnsavedChanges,
  settings: Pick<VersionHistorySettings, "saveDelayMinutes" | "maximumDelayMinutes">,
): { at: number; reason: Extract<SaveReason, "delay" | "max-delay"> } {
  const quietAt = lastAt + settings.saveDelayMinutes * MINUTE_MS;
  const latestAt = firstAt + settings.maximumDelayMinutes * MINUTE_MS;
  return quietAt <= latestAt
    ? { at: quietAt, reason: "delay" }
    : { at: latestAt, reason: "max-delay" };
}

/** The wait after this many failed saves in a row. */
export function retryDelayMs(failures: number): number {
  const minutes = RETRY_MINUTES[Math.max(failures, 1) - 1] ?? 30;
  return minutes * MINUTE_MS;
}

/** `nextSaveAt` is null when nothing waits to be saved. */
export function isQuiet(now: number, nextSaveAt: number | null): boolean {
  return nextSaveAt === null || nextSaveAt - now > QUIET_MS;
}

/** `nextSaveAt` is null when nothing waits to be saved. */
export function isDailySaveDue(now: number, lastWholeAt: number, nextSaveAt: number | null) {
  return isQuiet(now, nextSaveAt) && now - lastWholeAt >= WHOLE_SAVE_INTERVAL_MS;
}
