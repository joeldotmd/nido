import { useEffect } from "react";
import { isRecord } from "@nido/ui";
import { readStored, writeStored } from "@/lib/browser-storage";
import { hashText, roundLength } from "./placeholder-shapes";

/** The layout of a sidebar row without its label or icon artwork. */
export type RowShape = {
  depth: number;
  /** Use the expansion state to draw the arrow, or `null` to omit it. */
  arrow: "open" | "closed" | null;
  icon: boolean;
  /** Label length in characters. Round it up to a multiple of four before saving. */
  length: number;
};

type RememberedRows = {
  rows: RowShape[];
  /**
   * Save the selected index with a hash of the item key so a different item won’t inherit the
   * highlight.
   */
  active: { key: number; index: number } | null;
};

/** Cap the saved list at 100 rows, enough to fill a tall window. */
export const MOST_ROWS = 100;
const MOST_FOLDERS = 200;

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isRowShape = (value: unknown): value is RowShape =>
  isRecord(value) &&
  isCount(value.depth) &&
  isCount(value.length) &&
  typeof value.icon === "boolean" &&
  (value.arrow === null || value.arrow === "open" || value.arrow === "closed");

const isRememberedRows = (value: unknown): value is RememberedRows =>
  isRecord(value) &&
  Array.isArray(value.rows) &&
  value.rows.length <= MOST_ROWS &&
  value.rows.every(isRowShape) &&
  (value.active === null ||
    (isRecord(value.active) &&
      typeof value.active.key === "number" &&
      isCount(value.active.index)));

const isCounts = (value: unknown): value is Record<string, number> =>
  isRecord(value) && Object.values(value).every(isCount);

const rowsKey = (nestId: string, list: string) => `nido.listRows.${nestId}.${list}`;
const countsKey = (nestId: string) => `nido.folderCounts.${nestId}`;

/**
 * Save row layouts and the selection for the next reload in this tab. Pass `null` for `rows` while
 * the list is incomplete to keep the previous layout.
 */
export function useRememberRows(
  nestId: string,
  list: string,
  rows: readonly RowShape[] | null,
  active: { key: string; index: number } | null,
) {
  const shapes = rows
    ?.slice(0, MOST_ROWS)
    .map((row) => ({ ...row, length: roundLength(row.length) }));
  const selected = active && { key: hashText(active.key), index: active.index };
  const saved =
    shapes && JSON.stringify({ rows: shapes, active: selected } satisfies RememberedRows);
  useEffect(() => {
    if (saved) writeStored(rowsKey(nestId, list), JSON.parse(saved), "sessionStorage");
  }, [nestId, list, saved]);
}

/**
 * Return the saved rows, or `null` if the list is missing, empty, or invalid. Restore the
 * selection only if the active key still matches.
 */
export function rememberedRows(
  nestId: string,
  list: string,
  active: string | null,
): { rows: RowShape[]; active: number | null } | null {
  const saved = readStored(rowsKey(nestId, list), isRememberedRows, "sessionStorage");
  if (!saved || saved.rows.length === 0) return null;
  const same = active !== null && saved.active?.key === hashText(active);
  return { rows: saved.rows, active: same ? (saved.active?.index ?? null) : null };
}

// Prefix the hash with `f` so JavaScript keeps insertion order when we drop the oldest counts.
const countKey = (folder: string) => `f${hashText(folder)}`;

const readCounts = (nestId: string) =>
  readStored(countsKey(nestId), isCounts, "sessionStorage") ?? {};

/**
 * Save this tab’s last item count for the folder. A zero count means the folder was empty. A null
 * count leaves the saved value alone.
 */
export function useRememberCount(nestId: string, folder: string, count: number | null) {
  useEffect(() => {
    if (folder === "" || count === null) return;
    const counts = readCounts(nestId);
    const key = countKey(folder);
    if (counts[key] === count) return;
    const others = Object.entries(counts).filter(([other]) => other !== key);
    const kept = [...others.slice(1 - MOST_FOLDERS), [key, count] as const];
    writeStored(countsKey(nestId), Object.fromEntries(kept), "sessionStorage");
  }, [nestId, folder, count]);
}

export const rememberedCount = (nestId: string, folder: string): number | null =>
  readCounts(nestId)[countKey(folder)] ?? null;
