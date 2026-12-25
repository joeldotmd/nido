import type {
  EditBlockData,
  EditInline,
  EditTableAlign,
  EditTableCell,
  TableAlign,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { editInline } from "./tiptap-to-page-blocks";

/**
 * Turns a table in the editor into the rows and alignment a save sends. Comparing it with the start
 * table tells which cells are kept and which are new.
 */

/** A cell's text: its paragraphs as one line each, with a line break between. */
function cellInline(cell: ProseMirrorNode): EditInline[] {
  const inline: EditInline[] = [];
  cell.forEach((block, _offset, index) => {
    if (index > 0) inline.push({ type: "break" });
    inline.push(...editInline(block));
  });
  return inline;
}

/** A column's alignment, as its header cell holds it. */
function columnAlign(table: ProseMirrorNode, column: number): TableAlign {
  const align = table.firstChild?.maybeChild(column)?.attrs.align;
  return align === "left" || align === "center" || align === "right" ? align : null;
}

type CellPlace = { row: number; column: number };

/** Each cell's content as text, kept as long as the cell node lives: most cells stay unchanged. */
const cellKeys = new WeakMap<ProseMirrorNode, string>();

/** A cell's content, for telling equal cells; its alignment is its column's, not its own. */
function cellKey(cell: ProseMirrorNode): string {
  let key = cellKeys.get(cell);
  if (key === undefined) {
    key = JSON.stringify(cell.content.toJSON());
    cellKeys.set(cell, key);
  }
  return key;
}

/** A text found in more cells than this says little about where a cell came from. */
const MANY_MATCHES = 8;

/** The place with the most votes, `own` winning a tie; undefined without votes. */
function mostVoted(votes: Map<number, number>, own: number): number | undefined {
  let best: number | undefined;
  let most = 0;
  for (const [place, count] of votes) {
    if (count > most || (count === most && place === own)) {
      best = place;
      most = count;
    }
  }
  return best;
}

/** Counts a vote for `place`. */
const vote = (votes: Map<number, number>, place: number) =>
  votes.set(place, (votes.get(place) ?? 0) + 1);

/**
 * Where each cell of `table` was in `start`, for a cell whose text is still that start cell's; null
 * for any other. A row comes from the start row most of its cells match, and a column from the
 * start column its cells match within those rows, so moved rows and columns keep their cells. Core
 * takes a start cell once and a start column for one column only. `startColumns` maps each column
 * that keeps a cell to its start column.
 */
function keptPlaces(
  table: ProseMirrorNode,
  start: ProseMirrorNode,
): { kept: (CellPlace | null)[][]; startColumns: Map<number, number> } {
  const keysOf = (row: ProseMirrorNode) => {
    const keys: string[] = [];
    row.forEach((cell) => keys.push(cellKey(cell)));
    return keys;
  };
  const startRows: string[][] = [];
  start.forEach((row) => startRows.push(keysOf(row)));
  const rows: string[][] = [];
  table.forEach((row) => rows.push(keysOf(row)));
  const places = new Map<string, CellPlace[]>();
  startRows.forEach((keys, row) =>
    keys.forEach((key, column) => {
      const found = places.get(key);
      if (found === undefined) places.set(key, [{ row, column }]);
      else found.push({ row, column });
    }),
  );

  const fromRow = rows.map((keys, row) => {
    const votes = new Map<number, number>();
    keys.forEach((key, column) => {
      if (startRows[row]?.[column] === key) vote(votes, row);
      const found = places.get(key) ?? [];
      if (found.length > MANY_MATCHES) return;
      for (const place of found) {
        if (place.row !== row || place.column !== column) vote(votes, place.row);
      }
    });
    return mostVoted(votes, row);
  });
  const columns = Math.max(0, ...rows.map((keys) => keys.length));
  const taken = new Set<number>();
  const fromColumn = Array.from({ length: columns }, (_value, column) => {
    const votes = new Map<number, number>();
    rows.forEach((keys, row) => {
      const startKeys = startRows[fromRow[row] ?? -1];
      const key = keys[column];
      if (startKeys === undefined || key === undefined) return;
      const others = startKeys.flatMap((startKey, at) =>
        at !== column && startKey === key ? [at] : [],
      );
      if (startKeys[column] === key) vote(votes, column);
      if (others.length <= MANY_MATCHES) others.forEach((at) => vote(votes, at));
    });
    const from = mostVoted(votes, column);
    if (from === undefined || taken.has(from)) return undefined;
    taken.add(from);
    return from;
  });

  const used = new Set<string>();
  const startColumns = new Map<number, number>();
  const kept = rows.map((keys, at) =>
    keys.map((key, column): CellPlace | null => {
      const row = fromRow[at];
      const from = fromColumn[column];
      if (row === undefined || from === undefined || startRows[row]?.[from] !== key) return null;
      if (used.has(`${row},${from}`)) return null;
      used.add(`${row},${from}`);
      startColumns.set(column, from);
      return { row, column: from };
    }),
  );
  return { kept, startColumns };
}

/**
 * Cells whose text is still a start cell's are kept, and so is a column's alignment when its start
 * column had the same one. The rest is new, as is everything when `continued` isn't a table.
 */
export function tableData(
  table: ProseMirrorNode,
  continued: ProseMirrorNode | null,
): Extract<EditBlockData, { type: "table" }> {
  const start = continued?.type.name === "table" ? continued : null;
  const { kept, startColumns } =
    start === null
      ? { kept: [], startColumns: new Map<number, number>() }
      : keptPlaces(table, start);
  const rows: EditTableCell[][] = [];
  table.forEach((row, _offset, rowIndex) => {
    const cells: EditTableCell[] = [];
    row.forEach((cell, _cellOffset, column) => {
      const place = kept[rowIndex]?.[column] ?? null;
      cells.push(
        place === null ? { kind: "new", inline: cellInline(cell) } : { kind: "keep", ...place },
      );
    });
    rows.push(cells);
  });
  // A column with no kept cells was typed over whole. Take it for the start column at its place
  // only when the table has as many columns as before and no other column comes from that one.
  const columns = table.firstChild?.childCount ?? 0;
  const fromStart = new Set(startColumns.values());
  const align = Array.from({ length: columns }, (_value, column): EditTableAlign => {
    const now = columnAlign(table, column);
    let from = startColumns.get(column);
    if (from === undefined && start?.firstChild?.childCount === columns && !fromStart.has(column)) {
      from = column;
    }
    return from !== undefined && start !== null && columnAlign(start, from) === now
      ? { kind: "keep", column: from }
      : { kind: "new", align: now };
  });
  return { type: "table", align, rows };
}
