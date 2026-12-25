/**
 * Two same-size writes inside one tick of the file system's clock leave the same stamp, and a
 * tick is 2s on FAT.
 */
const YOUNG_MS = 2_000;

/** Whether a stamp read at `now` can be trusted: its modified time is known and at least 2s old. */
export function isStampTrusted(mtimeMs: number | undefined, now: number): boolean {
  return mtimeMs !== undefined && now - mtimeMs >= YOUNG_MS;
}
