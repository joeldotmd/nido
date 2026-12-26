/**
 * Follow earlier pairs into the newly saved file. Insertions and deletions shift later keys.
 * Within an edit, follow only a block the edit keeps or continues. Check that the block's text is
 * unchanged. For a table row, require exactly one row that copies all its cells with the same
 * text. Count pairs we can't locate rather than marking a different edit.
 */

import type {
  EditBlock,
  KeptBefore,
  MergeReport,
  PageBlock,
  PageEdit,
  TableRowReport,
} from "../content-contract.js";
import type { StartDocument } from "../page-edit/start-document.js";
import { startRows } from "../tables/table-edit.js";
import { indexOf, parentKeyOf } from "./merge-places.js";
import { sameContent } from "./merge-page-edits.js";

/** An edit as written on the file, and how many blocks it wrote: null when that isn't known. */
export type WrittenEdit = { edit: PageEdit; writes: number | null };

export type CarriedPairs = Pick<MergeReport, "keptBoth" | "tableRows"> & { unplaced: number };

/** How many pairs `before` holds: each of `keptBoth`, and each kept-both row. */
export function pairsIn(before: KeptBefore): number {
  return (
    before.keptBoth.length +
    before.tableRows.reduce(
      (sum, { rows }) => sum + rows.filter((row) => row.kind === "kept-both").length,
      0,
    )
  );
}

/** Where a block of `current` is in `written`, and the new block that continues it, if one does. */
type Followed = { key: string; continued: Extract<EditBlock, { kind: "new" }> | null };

/**
 * `before`'s pairs by key in `written`, the file written from `current` with `edits`. `current`
 * must be the file at `before.revision`.
 */
export function carryKeptBefore(
  before: KeptBefore,
  current: StartDocument,
  written: StartDocument,
  edits: WrittenEdit[],
): CarriedPairs {
  const followed = new Map<string, Followed | null>();
  const follow = (key: string): Followed | null => {
    if (!followed.has(key)) followed.set(key, followKey(key));
    return followed.get(key)!;
  };
  const childrenOf = (document: StartDocument, parent: string | null): PageBlock[] | undefined =>
    parent === null ? document.blocks : document.byKey.get(parent)?.children;

  function followKey(key: string): Followed | null {
    if (!current.byKey.has(key)) return null;
    const parent = parentKeyOf(key);
    let writtenParent: string | null = null;
    if (parent !== null) {
      const up = follow(parent);
      // A parent rewritten as a new block holds new children: they aren't followed.
      if (up === null || up.continued !== null) return null;
      writtenParent = up.key;
    }
    const under: { edit: PageEdit; writes: number }[] = [];
    // The edits under one parent must account for its children exactly, or no place is sure.
    let count = childrenOf(current, parent)?.length ?? -1;
    for (const { edit, writes } of edits) {
      if (edit.parent !== parent) continue;
      if (writes === null) return null;
      under.push({ edit, writes });
      count += writes - (edit.to - edit.from);
    }
    if (count !== childrenOf(written, writtenParent)?.length) return null;
    const index = indexOf(key);
    let shift = 0;
    let at: number | null = null;
    let continued: Followed["continued"] = null;
    for (const { edit, writes } of [...under].sort((a, b) => a.edit.from - b.edit.from)) {
      if (edit.from <= index && index < edit.to) {
        // Inside an edit: only a block kept as it was, or the one that continues it.
        if (writes !== edit.blocks.length) return null;
        const offset = edit.blocks.findIndex(
          (block) =>
            (block.kind === "keep" && block.key === key) ||
            (block.kind === "new" && block.continues === key),
        );
        if (offset < 0) return null;
        const block = edit.blocks[offset]!;
        continued = block.kind === "new" ? block : null;
        at = edit.from + shift + offset;
        break;
      }
      // An edit before the block, or blocks put in right before it, moves it.
      if (edit.to > index) break;
      shift += writes - (edit.to - edit.from);
    }
    at ??= index + shift;
    return { key: writtenParent === null ? `b${at}` : `${writtenParent}.${at}`, continued };
  }

  /**
   * Check the content at the block's new key in `written`. Inserting an item above it can
   * change its number without changing its words.
   */
  const place = (key: string): string | null => {
    const to = follow(key);
    return to !== null && sameContent(current, key, written, to.key) ? to.key : null;
  };
  const placeAll = (keys: string[]): string[] | null => {
    const placed = keys.map(place).filter((key) => key !== null);
    return placed.length === keys.length ? placed : null;
  };

  // Count a pair if we lose track of the other version. If we find it but the user changed or
  // deleted their own version, the editor shows the other as an outside change with no prompt.
  const carried: CarriedPairs = { keptBoth: [], tableRows: [], unplaced: 0 };
  for (const { theirs, mine } of before.keptBoth) {
    const theirsNow = placeAll(theirs);
    const mineNow = placeAll(mine);
    if (theirsNow === null) carried.unplaced++;
    else if (mineNow !== null) carried.keptBoth.push({ theirs: theirsNow, mine: mineNow });
  }

  for (const { table, rows } of before.tableRows) {
    const pairs = rows.flatMap((row) => (row.kind === "kept-both" ? [row] : []));
    const rowOf = tableRowsOf(table);
    if (rowOf === null) {
      carried.unplaced += pairs.length;
      continue;
    }
    const now: TableRowReport[] = [];
    for (const row of pairs) {
      const theirsRow = rowOf.row(row.theirs);
      const mineRow = rowOf.row(row.mine);
      if (theirsRow === null) carried.unplaced++;
      else if (mineRow !== null) now.push({ kind: "kept-both", theirs: theirsRow, mine: mineRow });
    }
    if (now.length > 0) carried.tableRows.push({ table: rowOf.key, rows: now });
  }
  return carried;

  /** A table of `current` in `written`, and where each of its rows is there, the header being 0. */
  function tableRowsOf(key: string): { key: string; row: (row: number) => number | null } | null {
    const to = follow(key);
    const was = current.byKey.get(key);
    if (to === null || was === undefined) return null;
    const now = written.byKey.get(to.key);
    if (was.data.type !== "table" || now?.data.type !== "table") return null;
    const wasParts = current.tableParts(was);
    const nowParts = written.tableParts(now);
    if (wasParts === null || nowParts === null) return null;
    const wasRows = startRows(wasParts);
    const nowRows = startRows(nowParts);
    const data = to.continued?.data;
    const sameCells = (from: number, at: number) =>
      wasRows[from] !== undefined &&
      nowRows[at] !== undefined &&
      wasRows[from]!.length === nowRows[at]!.length &&
      wasRows[from]!.every((cell, column) => cell === nowRows[at]![column]);
    const row = (from: number): number | null => {
      if (!Number.isInteger(from) || from < 0) return null;
      let at: number | null = from;
      if (to.continued !== null) {
        if (data?.type !== "table") return null;
        // The written table's row that copies every cell of this row, and no other row does.
        const copies = data.rows.flatMap((cells, index) =>
          cells.length > 0 && cells.every((cell) => cell.kind === "keep" && cell.row === from)
            ? [index]
            : [],
        );
        at = copies.length === 1 ? copies[0]! : null;
      }
      return at !== null && sameCells(from, at) ? at : null;
    };
    return { key: to.key, row };
  }
}
