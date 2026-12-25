/**
 * With padding off, keep untouched cells byte-for-byte even when rows or columns move. Fit edits
 * into existing widths and follow the header's style for additions. Keep short rows short. Add
 * outer pipes after column changes or where blank cells or indentation could lose a cell or turn a
 * row into code.
 */

import type { EditInline, EditTableCell, TableAlign } from "../content-contract.js";
import type { TableEditData } from "./table-edit.js";
import {
  columnAlign,
  tableColumns,
  type TableCellSource,
  type TableLineSource,
  type TableSource,
} from "./table-source.js";
import { textWidth } from "./text-width.js";

/**
 * Reuse the original display width and edge spaces where possible. Let wider text expand the cell.
 */
export function refilledCell(cell: TableCellSource, text: string, align: TableAlign): string {
  const width = textWidth(cell.before + cell.text + cell.after);
  const empty = cell.text === "";
  const lead = Math.min(empty ? width : cell.before.length, 1);
  const trail = Math.min(empty ? width - lead : cell.after.length, 1);
  return padded(text, width - lead - trail, align, lead, trail);
}

/** `text` filled to `room` on the side its alignment leaves, between `lead` and `trail` spaces. */
function padded(text: string, room: number, align: TableAlign, lead: number, trail: number) {
  const fill = Math.max(room - textWidth(text), 0);
  const left = align === "right" ? fill : align === "center" ? Math.floor(fill / 2) : 0;
  return `${" ".repeat(lead + left)}${text}${" ".repeat(fill - left + trail)}`;
}

/** An alignment cell's dashes and colons, `length` long or as short as the alignment allows. */
export function alignmentMark(align: TableAlign, length: number): string {
  const colons = align === "center" ? 2 : align === "left" || align === "right" ? 1 : 0;
  const dashes = "-".repeat(Math.max(length - colons, 1));
  if (align === "center") return `:${dashes}:`;
  if (align === "left") return `:${dashes}`;
  if (align === "right") return `${dashes}:`;
  return dashes;
}

/** A cell the writer kept, by its line and column in the written table, with its bytes. */
export type KeptBytes = { line: number; column: number; bytes: string };

const bytesOf = (cell: TableCellSource) => `${cell.before}${cell.text}${cell.after}`;

const blankCell = (cell: TableCellSource | undefined) =>
  cell !== undefined && bytesOf(cell).trim() === "";
const startsWithSpace = (cell: TableCellSource | undefined) =>
  cell !== undefined && /^[ \t]/u.test(`${cell.before}${cell.text}`);

/** A line's cells and outer pipes, with a pipe added at an end whose cell is blank. */
function withEdgePipes(
  line: Pick<TableLineSource, "leadingPipe" | "trailingPipe">,
  cells: TableCellSource[],
): Pick<TableLineSource, "leadingPipe" | "trailingPipe" | "cells"> {
  return {
    cells,
    leadingPipe: line.leadingPipe || blankCell(cells[0]) || startsWithSpace(cells[0]),
    trailingPipe: line.trailingPipe || (cells.length > 1 && blankCell(cells[cells.length - 1])),
  };
}
const asCell = (text: string): TableCellSource => ({ before: "", text, after: "" });

/**
 * Returns the lines without fronts or line endings, and the kept cells, whose bytes must read back
 * the same. `newText` writes a new cell's text.
 */
export function keptSpacingLines(
  data: TableEditData,
  parts: TableSource,
  newText: (inline: EditInline[]) => string,
): { lines: string[]; kept: KeptBytes[] } {
  const [header, alignment, ...body] = parts.lines;
  const startLine = (row: number): TableLineSource => (row === 0 ? header! : body[row - 1]!);
  const spaced = (line: TableLineSource) =>
    line.cells.some((cell) => cell.before !== "" || cell.after !== "") ? 1 : 0;
  const space = spaced(header!);
  const alignSpace = spaced(alignment!);
  // Each column's start column, or null for a new one.
  const origins = data.align.map((align, column): number | null => {
    for (const row of data.rows) {
      const cell = row[column];
      if (cell?.kind === "keep") return cell.column;
    }
    return align.kind === "keep" ? align.column : null;
  });
  const sameColumns =
    origins.length === tableColumns(parts) && origins.every((origin, column) => origin === column);
  const pipes = !sameColumns && parts.lines.some((line) => !line.leadingPipe || !line.trailingPipe);
  /** Spaces around a new cell: none at a line's start or end that has no pipe there. */
  const lead = (column: number, line: TableLineSource, room: number) =>
    column === 0 && !line.leadingPipe && !pipes ? 0 : room;
  const trail = (column: number, length: number, line: TableLineSource, room: number) =>
    column === length - 1 && !line.trailingPipe && !pipes ? 0 : room;
  const aligns = data.align.map((align) =>
    align.kind === "keep" ? columnAlign(parts, align.column) : align.align,
  );
  const texts = data.rows.map((row) =>
    row.map((cell) => (cell.kind === "new" ? newText(cell.inline) : null)),
  );
  // A new column's width in a lined-up table: its widest cell, and at least 3.
  const newWidth = origins.map((origin, column) =>
    origin !== null || !parts.linedUp
      ? 0
      : Math.max(3, ...texts.map((row) => textWidth(row[column] ?? ""))),
  );
  /** A new cell, in a column, in the table's style. */
  const styled = (text: string, column: number, length: number, line: TableLineSource) => {
    const origin = origins[column]!;
    if (!parts.linedUp) {
      return padded(text, 0, null, lead(column, line, space), trail(column, length, line, space));
    }
    if (origin === null) return padded(text, newWidth[column]!, aligns[column]!, space, space);
    // A column past the header's, which a table with longer rows has, has no width of its own.
    const head = header!.cells[origin];
    if (head === undefined) {
      return padded(text, 0, null, lead(column, line, space), trail(column, length, line, space));
    }
    return refilledCell(head, text, aligns[column]!);
  };

  const kept: KeptBytes[] = [];
  /** A row's cells: kept ones as they were, changed ones refilled, new ones styled. */
  const cellsOf = (
    row: EditTableCell[],
    index: number,
    line: number,
    start: number | null,
    template: TableLineSource,
  ) =>
    row.map((cell, column): TableCellSource => {
      const source = cell.kind === "keep" ? startLine(cell.row).cells[cell.column] : undefined;
      if (source !== undefined) {
        kept.push({ line, column, bytes: bytesOf(source) });
        return source;
      }
      // The header's empty cell past its own, in a table with longer rows.
      if (cell.kind === "keep") return asCell(styled("", column, row.length, template));
      const text = texts[index]![column]!;
      const origin = origins[column] ?? null;
      const was = origin === null || start === null ? undefined : startLine(start).cells[origin];
      return asCell(
        was === undefined
          ? styled(text, column, row.length, template)
          : refilledCell(was, text, aligns[column]!),
      );
    });

  const alignCells = data.align.map((align, column): TableCellSource => {
    const source = align.kind === "keep" ? alignment!.cells[align.column] : undefined;
    if (source !== undefined) {
      kept.push({ line: 1, column, bytes: bytesOf(source) });
      return source;
    }
    const origin = origins[column] ?? null;
    const was = origin === null ? undefined : alignment!.cells[origin];
    if (was !== undefined && align.kind === "new") {
      return { ...was, text: alignmentMark(align.align, was.text.length) };
    }
    const width = parts.linedUp && origin === null ? newWidth[column]! : 3;
    const length = data.align.length;
    const before = lead(column, alignment!, alignSpace);
    const after = trail(column, length, alignment!, alignSpace);
    const mark = alignmentMark(align.kind === "new" ? align.align : null, width);
    return asCell(padded(mark, 0, null, before, after));
  });

  const lineOf = (template: TableLineSource, cells: TableCellSource[], tail: string) =>
    writeLine({
      ...template,
      ...withEdgePipes(
        {
          leadingPipe: template.leadingPipe || pipes,
          trailingPipe: template.trailingPipe || pipes,
        },
        cells,
      ),
      tail,
    });
  const lines = data.rows.map((row, index) => {
    const line = index === 0 ? 0 : index + 1;
    const start = index === 0 ? 0 : rowOrigin(row);
    const template = start === null ? header! : startLine(start);
    const cells = cellsOf(row, index, line, start, template);
    return lineOf(template, cells, start === null ? "" : template.tail);
  });
  lines.splice(1, 0, lineOf(alignment!, alignCells, alignment!.tail));
  return { lines, kept };
}

/** The start row a row's kept cells come from, the header being 0; null for a new row. */
function rowOrigin(row: EditTableCell[]): number | null {
  const kept = row.find((cell) => cell.kind === "keep");
  return kept?.kind === "keep" ? kept.row : null;
}

function writeLine(line: TableLineSource): string {
  const cells = line.cells.map(bytesOf).join("|");
  return `${line.leadingPipe ? "|" : ""}${cells}${line.trailingPipe ? "|" : ""}${line.tail}`;
}
