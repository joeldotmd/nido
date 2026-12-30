// Browser clients share these words, so import only modules that never touch files.

import { formatDuration, type DurationText } from "../durations.js";
import {
  trashRetentionMs,
  trashRetentionText,
  type TrashRetention,
} from "../settings/setting-choices.js";

/** “draft-letter” already exists in `inbox`, or in the Nest's top folder. `path` uses `/`. */
export function restoreNameTakenText(path: string): string {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const where = slash === -1 ? "the Nest's top folder" : `\`${path.slice(0, slash)}\``;
  return `“${name}” already exists in ${where}.`;
}

/** Sentences about version history for the Delete confirmation. */
export const VERSION_HISTORY = {
  kept: "You can still find earlier versions in this Nest's version history.",
  "deleted-too": "The version history for this folder will be deleted too.",
} as const;

/**
 * Pass the client's formatted path or name. Count folder contents but treat a Page and its
 * contents as one item.
 */
export function deleteQuestionText(
  shown: string,
  preview: {
    kind: string;
    items: number | null;
    versionHistory: "kept" | "deleted-too" | null;
  },
): string {
  const { kind, items, versionHistory } = preview;
  let line = `This will permanently delete ${shown}.`;
  if (kind === "container" && items !== null) {
    if (items === 0) line = `This will permanently delete the ${shown} folder.`;
    else if (items === 1)
      line = `This will permanently delete the ${shown} folder and its (1) item.`;
    else line = `This will permanently delete the ${shown} folder and all of its (${items}) items.`;
  }
  return versionHistory ? `${line} ${VERSION_HISTORY[versionHistory]}` : line;
}

/**
 * When the item is deleted permanently, as an ISO time. Null for "Never", and for a missing or
 * unreadable `trashedAt`.
 */
export function trashExpiresAt(trashedAt: string | null, retention: TrashRetention): string | null {
  const keep = trashRetentionMs(retention);
  const since = trashedAt === null ? Number.NaN : Date.parse(trashedAt);
  if (keep === null || !Number.isFinite(since)) return null;
  return new Date(since + keep).toISOString();
}

/** The time an item has left in the trash. `overdue`: its time is up and it's still there. */
export type TrashTimeLeft = DurationText & { overdue: boolean };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Round up to the largest applicable unit, promoting 59m 30s to 1h. Show `<1m` below a minute and
 * Overdue after expiry. Null means no deadline.
 */
export function trashTimeLeft(expiresAt: string | null, now: Date): TrashTimeLeft | null {
  if (expiresAt === null) return null;
  const left = Date.parse(expiresAt) - now.getTime();
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return { text: "Overdue", spoken: "Overdue for deletion", overdue: true };
  if (left < MINUTE_MS) return { text: "<1m", spoken: "less than 1 minute", overdue: false };
  const step = left >= DAY_MS ? DAY_MS : left >= HOUR_MS ? HOUR_MS : MINUTE_MS;
  // A whole number of `step`s, so only one part shows; 60m and 24h read as "1h" and "1d".
  return { ...formatDuration(Math.ceil(left / step) * step), overdue: false };
}

/** Return null for indefinite retention. Use past tense after the deletion deadline. */
export function trashExpirySentence(expiresAt: string | null, now: Date): string | null {
  const left = trashTimeLeft(expiresAt, now);
  if (left === null) return null;
  return left.overdue
    ? "It was due to be deleted permanently."
    : `It will be deleted permanently in ${left.spoken}.`;
}

/** The Trash's first line. */
export function trashRetentionLine(retention: TrashRetention): string {
  const time = trashRetentionText(retention);
  return time === null
    ? "Items stay in the trash until you delete them."
    : `Items are deleted permanently after ${time} in the trash.`;
}
