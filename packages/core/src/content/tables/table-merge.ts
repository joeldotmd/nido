/**
 * Merges row by row. My rows match the start table's by the cells they keep, theirs by their
 * cells' text, so lining a table up again isn't a change. One row changed on both sides is merged
 * word by word; when the same words changed, both rows stay, theirs first. Rows next to each other
 * that were all replaced elsewhere are never merged: mine stays right after their row that's
 * surely its other version, or where it was when that isn't sure. A changed row survives the other
 * side's delete. Kept cells are theirs, as the file is now. Both tables stay when columns or the
 * header changed elsewhere, alignment or row order changed on both sides, or the rows are past the
 * comparison's limit.
 */

import type { EditInline, EditTableCell, TableRowReport } from "../content-contract.js";

export type { TableRowReport } from "../content-contract.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { editInlineOf, mergeWords } from "../page-merge/block-merge.js";
import { lineUpKeys } from "../page-merge/line-up.js";
import type { MarkdownStyle } from "../page-edit/markdown-style.js";
import { readDocument } from "../page-edit/start-document.js";
import { newCellText, startRows, type TableEditData } from "./table-edit.js";
import { columnAlign, tableColumns, type TableSource } from "./table-source.js";

export type TableMerge = { data: TableEditData; rows: TableRowReport[] };

export type TableMergeOptions = {
  parser: MarkdownSourceParser;
  style: MarkdownStyle;
  maxChanges?: number;
};

const EMPTY: EditTableCell = { kind: "new", inline: [] };

/** A cell's text as the editor would send it, read as the cell of a table; null if it can't be. */
function cellInline(text: string, parser: MarkdownSourceParser): EditInline[] | null {
  if (text === "") return [];
  const source = `| ${text} |\n| --- |\n`;
  const [only, ...more] = readDocument(source, parser).blocks;
  if (more.length > 0 || only?.data.type !== "table") return null;
  const cell = only.data.rows[0]?.[0];
  return cell === undefined || only.data.rows[0]!.length !== 1 ? null : editInlineOf(cell, source);
}

/** Each of my columns' start column, or null for a new one. */
function columnOrigins(mine: TableEditData): (number | null)[] {
  return mine.align.map((align, column) => {
    for (const row of mine.rows) {
      const cell = row[column];
      if (cell?.kind === "keep") return cell.column;
    }
    return align.kind === "keep" ? align.column : null;
  });
}

/**
 * A row that keeps no cell counts as a start row changed in every cell only when it alone stands
 * where exactly one start row is missing between its neighbors. `rows` is the start table's row
 * count, header included.
 */
function withLoneRows(origins: (number | null)[], rows: number): (number | null)[] {
  const used = new Set(origins.filter((origin): origin is number => origin !== null));
  return origins.map((origin, index) => {
    if (origin !== null || index === 0) return origin;
    const before = origins[index - 1];
    const after = index + 1 < origins.length ? origins[index + 1] : rows;
    if (before === null || before === undefined || after === null || after === undefined) {
      return null;
    }
    const between = before + 1;
    return after - before === 2 && between < rows && !used.has(between) ? between : null;
  });
}

/** The start row a row of my edit keeps cells from, or null for a new row. */
function rowOrigin(row: EditTableCell[]): number | null {
  const kept = row.find((cell) => cell.kind === "keep");
  return kept?.kind === "keep" ? kept.row : null;
}

const rowKey = (cells: string[]) => JSON.stringify(cells);

class NoMerge extends Error {}

/**
 * Merges my edit of the `start` table with `theirs`, the table now, and reports what happened to
 * its rows. Returns null when both tables must stay.
 */
export function mergeTable(
  start: TableSource,
  theirs: TableSource,
  mine: TableEditData,
  options: TableMergeOptions,
): TableMerge | null {
  try {
    return merge(start, theirs, mine, options);
  } catch (error) {
    if (error instanceof NoMerge) return null;
    throw error;
  }
}

function merge(
  start: TableSource,
  theirs: TableSource,
  mine: TableEditData,
  { parser, style, maxChanges }: TableMergeOptions,
): TableMerge {
  const startCells = startRows(start);
  const theirCells = startRows(theirs);
  const columns = tableColumns(start);
  // Columns changed elsewhere: never a guess.
  if (tableColumns(theirs) !== columns) throw new NoMerge();
  if (rowKey(startCells[0]!) !== rowKey(theirCells[0]!)) throw new NoMerge();
  const theirAlign = Array.from(
    { length: columns },
    (_, column) => columnAlign(theirs, column) !== columnAlign(start, column),
  ).some(Boolean);
  if (theirAlign && mine.align.some((align) => align.kind === "new")) throw new NoMerge();

  // Their body rows lined up with the start table's.
  const lined = lineUpKeys(startCells.slice(1).map(rowKey), theirCells.slice(1).map(rowKey), {
    maxChanges,
    sameKind: () => true,
  });
  if (lined.limitReached) throw new NoMerge();
  const theirsMoved = lined.reordered.size > 0;
  /** A start row's row in their table, and whether it changed there. */
  const theirRow = new Map<number, { row: number; changed: boolean }>([
    [0, { row: 0, changed: false }],
  ]);
  /** A start row that can't be placed, and their row in its place that's surely its other version. */
  const inItsPlace = new Map<number, number>();
  lined.results.forEach((result, index) => {
    if (result.status === "unchanged" || result.status === "changed-outside") {
      theirRow.set(index + 1, {
        row: result.current + 1,
        changed: result.status === "changed-outside",
      });
    } else if (result.status === "cant-place" && result.inItsPlace !== undefined) {
      inItsPlace.set(index + 1, result.inItsPlace + 1);
    }
  });

  const origins = columnOrigins(mine);
  /** My row for each start row it keeps cells from. */
  const myRow = new Map<number, number>();
  const myOrigins = withLoneRows(mine.rows.map(rowOrigin), startCells.length);
  myOrigins.forEach((origin, index) => {
    if (index === 0 || origin === null) return;
    if (origin === 0 || myRow.has(origin)) throw new NoMerge();
    myRow.set(origin, index);
  });
  const kept = myOrigins.slice(1).filter((origin): origin is number => origin !== null);
  const mineMoved = kept.some((origin, index) => index > 0 && origin < kept[index - 1]!);
  if (theirsMoved && mineMoved) throw new NoMerge();
  // Adding a column creates cells in every row without editing those rows.
  const changedByMe = (index: number) =>
    mine.rows[index]!.some((cell, column) => cell.kind === "new" && origins[column] !== null);

  // Each side's body as a list of row names: `s` a start row, `t` a row only theirs, `m` mine.
  const startOf = new Map<number, number>();
  for (const [origin, found] of theirRow) if (origin > 0) startOf.set(found.row, origin);
  const theirOrder = theirCells.slice(1).map((_, index) => {
    const origin = startOf.get(index + 1);
    return origin === undefined ? `t${index + 1}` : `s${origin}`;
  });
  const myOrder = myOrigins
    .slice(1)
    .map((origin, index) => (origin === null ? `m${index + 1}` : `s${origin}`));
  /** Whether a start row stays: kept on both sides, changed on the side that kept it. */
  const stays = (origin: number): boolean => {
    const there = theirRow.get(origin);
    const here = myRow.get(origin);
    if (there !== undefined && here !== undefined) return true;
    if (there !== undefined) return there.changed;
    if (here !== undefined) return changedByMe(here);
    return false;
  };

  // Take the order of the side that moved rows, or theirs if neither did. The other side's rows go
  // in after the row that was before them on that side.
  const [spine, other] = mineMoved ? [myOrder, theirOrder] : [theirOrder, myOrder];
  const spineOnly = mineMoved ? "m" : "t";
  const order = [...spine];
  other.forEach((name, index) => {
    if (order.includes(name)) return;
    const isStart = name.startsWith("s");
    if (isStart && !stays(Number(name.slice(1)))) return;
    // My changed row whose place their row took goes right after that row, so both stay.
    const theirsThere = isStart && !mineMoved ? inItsPlace.get(Number(name.slice(1))) : undefined;
    if (theirsThere !== undefined) {
      order.splice(order.indexOf(`t${theirsThere}`) + 1, 0, name);
      return;
    }
    let at = 0;
    for (let before = index - 1; before >= 0; before--) {
      const found = order.indexOf(other[before]!);
      if (found !== -1) {
        at = found + 1;
        break;
      }
    }
    while (at < order.length && order[at]!.startsWith(spineOnly)) at++;
    order.splice(at, 0, name);
  });
  const body = order.filter((name) => !name.startsWith("s") || stays(Number(name.slice(1))));

  /** Their row in my columns: their cells kept, a new column empty. */
  const asTheirs = (row: number): EditTableCell[] => {
    const cells = origins.map((origin): EditTableCell | undefined =>
      origin === null
        ? EMPTY
        : theirCells[row]![origin] === undefined
          ? undefined
          : { kind: "keep", row, column: origin },
    );
    while (cells.length > 1 && cells[cells.length - 1] === undefined) cells.pop();
    return cells.map((cell) => cell ?? EMPTY);
  };
  /**
   * My row as I wrote it. The start row is no longer in the file, so each cell I kept is written
   * with its exact start text, and a cell I never touched isn't rewritten.
   */
  const asMine = (index: number): EditTableCell[] =>
    mine.rows[index]!.map((cell): EditTableCell => {
      if (cell.kind === "new") return cell;
      const text = startCells[cell.row]![cell.column]!;
      return { kind: "new", inline: text === "" ? [] : [{ type: "html", source: text }] };
    });
  /** My row merged with theirs, cell by cell; null when the same words changed on both sides. */
  const merged = (index: number, origin: number, row: number): EditTableCell[] | null => {
    const cells = mine.rows[index]!.map((cell, column): EditTableCell | null => {
      const from = origins[column] ?? null;
      if (cell.kind === "keep") {
        return theirCells[row]![cell.column] === undefined
          ? EMPTY
          : { kind: "keep", row, column: cell.column };
      }
      if (from === null) return cell;
      const was = startCells[origin]![from] ?? "";
      const now = theirCells[row]![from] ?? "";
      if (now === was) return cell;
      const text = mergeWords(was, newCellText(cell.inline, style), now);
      if (text === null) return null;
      const inline = cellInline(text, parser);
      return inline === null ? null : { kind: "new", inline };
    });
    if (cells.some((cell) => cell === null)) return null;
    const result = cells.filter((cell): cell is EditTableCell => cell !== null);
    // A cell filled in elsewhere past the end of my row.
    for (let column = result.length; column < origins.length; column++) {
      const from = origins[column];
      if (from === null || from === undefined) continue;
      if (theirCells[row]![from] !== undefined && startCells[origin]![from] === undefined) {
        while (result.length < column) result.push(EMPTY);
        result.push({ kind: "keep", row, column: from });
      }
    }
    return result;
  };

  const header = merged(0, 0, 0);
  if (header === null) throw new NoMerge();
  const rows: EditTableCell[][] = [header];
  const reports: TableRowReport[] = [];
  for (const [place, name] of body.entries()) {
    const number = Number(name.slice(1));
    if (name.startsWith("t")) {
      rows.push(asTheirs(number));
      continue;
    }
    if (name.startsWith("m")) {
      rows.push(mine.rows[number]!);
      continue;
    }
    const there = theirRow.get(number);
    const here = myRow.get(number);
    if (there !== undefined && here !== undefined) {
      const cells = merged(here, number, there.row);
      if (cells !== null) {
        rows.push(cells);
        continue;
      }
      reports.push({ kind: "kept-both", theirs: rows.length, mine: rows.length + 1 });
      rows.push(asTheirs(there.row), asMine(here));
    } else if (there !== undefined) {
      reports.push({ kind: "kept-against-delete", row: rows.length });
      rows.push(asTheirs(there.row));
    } else {
      const theirsThere = mineMoved ? undefined : inItsPlace.get(number);
      reports.push(
        theirsThere === undefined || body[place - 1] !== `t${theirsThere}`
          ? { kind: "kept", row: rows.length }
          : { kind: "kept-both", theirs: rows.length - 1, mine: rows.length },
      );
      rows.push(asMine(here!));
    }
  }
  return { data: { type: "table", align: mine.align, rows }, rows: reports };
}
