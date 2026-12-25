/**
 * A table edit: checking it against the start table, and writing the table it makes. Cells, rows,
 * columns and alignment can all change. The table is written lined up, or in its own spacing when
 * column padding is off.
 */

import type {
  EditBlockData,
  EditInline,
  EditTableCell,
  PageBlock,
  TableAlign,
} from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import type { ParsedBlock } from "../markdown/markdown-parser.js";
import { inlineText, withoutTrailingSpace } from "../page-edit/block-writer.js";
import type { MarkdownStyle } from "../page-edit/markdown-style.js";
import { linedUpLines } from "./lined-up-table.js";
import { keptSpacingLines, type KeptBytes } from "./kept-spacing.js";
import {
  columnAlign,
  escapePipes,
  readTableSource,
  tableColumns,
  tableRows,
  type TableLineSource,
  type TableSource,
} from "./table-source.js";

export type TableEditData = Extract<EditBlockData, { type: "table" }>;

/** Why a table edit can't be saved, in the save's terms. */
export type TableEditProblem = { reason: "malformed" | "cannot-write"; message: string };

/** The start table an edit continues: its block and its text taken apart. */
export type StartTable = { block: PageBlock; parts: TableSource | null };

/** Literal line endings would split a row. Inline breaks are safe because they become `<br>`. */
function hasLineEnding(items: EditInline[]): boolean {
  return items.some((item) => {
    switch (item.type) {
      case "text":
      case "code":
        return item.value.includes("\n");
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
      case "link":
        return hasLineEnding(item.children);
      default:
        return false;
    }
  });
}

const problem = (reason: TableEditProblem["reason"], message: string): TableEditProblem => ({
  reason,
  message,
});

/** The start table's cells by row, header first, without the alignment line (`tableRows`). */
export function startRows(parts: TableSource): string[][] {
  return tableRows(parts);
}

/**
 * Drops the cells the Page filled a short row out with, so the row stays as short as it was. One
 * that comes before a cell the row has is written as an empty cell.
 */
export function withoutFilledCells(data: TableEditData, parts: TableSource): TableEditData {
  const rows = startRows(parts);
  const columns = tableColumns(parts);
  const filled = (cell: EditTableCell) =>
    cell.kind === "keep" &&
    rows[cell.row] !== undefined &&
    cell.column >= rows[cell.row]!.length &&
    cell.column < columns;
  return {
    ...data,
    rows: data.rows.map((row) => {
      let end = row.length;
      while (end > 1 && filled(row[end - 1]!)) end--;
      return row
        .slice(0, end)
        .map((cell): EditTableCell => (filled(cell) ? { kind: "new", inline: [] } : cell));
    }),
  };
}

/** What's wrong with the shape every table has: a header row with a cell for each column. */
function shapeProblem(data: TableEditData): TableEditProblem | null {
  if (data.align.length === 0) return problem("malformed", "A table keeps a column.");
  if (data.rows.length === 0) return problem("malformed", "A table keeps its header row.");
  if (data.rows[0]!.length !== data.align.length) {
    return problem("malformed", "The header row has one cell for each column.");
  }
  for (const row of data.rows) {
    if (row.length === 0) return problem("malformed", "A row keeps a cell.");
    if (row.length > data.align.length) {
      return problem("malformed", "A row can't have more cells than the header.");
    }
  }
  const newCells = data.rows.flat().flatMap((cell) => (cell.kind === "new" ? [cell.inline] : []));
  if (newCells.some(hasLineEnding)) {
    return problem("malformed", "A cell's text can't hold a line ending.");
  }
  return null;
}

/**
 * Returns null when the edit can be saved. Only an edit that continues a table Core can edit may
 * keep cells or alignment.
 */
export function tableEditProblem(
  data: TableEditData,
  children: number,
  start: StartTable | null,
): TableEditProblem | null {
  if (children > 0) return problem("malformed", "A table can't hold blocks.");
  if (start === null) {
    const keeps =
      data.rows.some((row) => row.some((cell) => cell.kind === "keep")) ||
      data.align.some((align) => align.kind === "keep");
    if (keeps) return problem("malformed", "A new table has no start table to keep from.");
    return shapeProblem(data);
  }
  if (start.block.data.type !== "table") {
    return problem("malformed", `Block ${start.block.key} isn't a table.`);
  }
  // A start table that's locked is refused before anything is asked of the edit.
  const { parts } = start;
  if (parts === null) {
    return problem("cannot-write", "This table's cells can't be read back byte for byte.");
  }
  const columns = tableColumns(parts);
  const rows = startRows(parts);
  const shape = shapeProblem(data);
  if (shape !== null) return shape;
  for (const row of data.rows) {
    for (const cell of row) {
      if (cell.kind !== "keep") continue;
      if (rows[cell.row]?.[cell.column] === undefined) {
        return problem("malformed", `The start table has no cell ${cell.row}, ${cell.column}.`);
      }
    }
  }
  for (const align of data.align) {
    if (align.kind === "keep" && (align.column < 0 || align.column >= columns)) {
      return problem("malformed", `The start table has no column ${align.column}.`);
    }
  }
  const used = new Set<string>();
  // Where each column's kept cells come from: a column is a start column, wherever it moved, or
  // a new one.
  const startColumn = new Map<number, number>();
  for (const row of data.rows) {
    const kept = row.flatMap((cell, column) => (cell.kind === "keep" ? [{ cell, column }] : []));
    // A row is a start row, kept or changed, or a new one: its kept cells come from one row.
    if (kept.some(({ cell }) => cell.row !== kept[0]!.cell.row)) {
      return problem("malformed", "A row's kept cells come from one start row.");
    }
    for (const { cell, column } of kept) {
      const from = startColumn.get(column);
      if (from !== undefined && from !== cell.column) {
        return problem("malformed", "A column's kept cells come from one start column.");
      }
      startColumn.set(column, cell.column);
    }
    for (const { cell } of kept) {
      const key = `${cell.row},${cell.column}`;
      if (used.has(key)) return problem("malformed", `Cell ${key} is used twice.`);
      used.add(key);
    }
  }
  const sources = [...startColumn.values()];
  if (new Set(sources).size !== sources.length) {
    return problem("malformed", "A start column is used twice.");
  }
  return null;
}

export { escapePipes } from "./table-source.js";

/** A cell's line break, as Markdown writes one in a table. */
const CELL_BREAK: EditInline = { type: "html", source: "<br>" };

/** Convert breaks even inside formatted text and links, trimming spaces before each break. */
function withCellBreaks(items: EditInline[]): EditInline[] {
  const lines: EditInline[][] = [[]];
  for (const item of items) {
    if (item.type === "break") lines.push([]);
    else if ("children" in item)
      lines[lines.length - 1]!.push({ ...item, children: withCellBreaks(item.children) });
    else lines[lines.length - 1]!.push(item);
  }
  return lines.flatMap((line, index) => {
    const text = index < lines.length - 1 ? withoutTrailingSpace(line) : line;
    return index === 0 ? text : [CELL_BREAK, ...text];
  });
}

/** A new cell's text: its inline content in the style, line breaks as `<br>`, every `|` escaped. */
export function newCellText(inline: EditInline[], style: MarkdownStyle): string {
  return escapePipes(inlineText(withCellBreaks(inline), style));
}

function cellText(cell: EditTableCell, rows: string[][], style: MarkdownStyle): string {
  return cell.kind === "keep" ? rows[cell.row]![cell.column]! : newCellText(cell.inline, style);
}

function alignOf(data: TableEditData, parts: TableSource | null): TableAlign[] {
  return data.align.map((align) =>
    align.kind === "keep" ? columnAlign(parts!, align.column) : align.align,
  );
}

/** Thrown when a written table doesn't keep a kept cell's text. */
export class KeptCellChanged extends Error {}

/** The first table in `text`, as the parser reads it, inside a list or quote too. */
function tableIn(text: string): ParsedBlock | undefined {
  const find = (blocks: ParsedBlock[]): ParsedBlock | undefined => {
    for (const block of blocks) {
      if (block.type === "table") return block;
      const inside = find(block.children);
      if (inside) return inside;
    }
    return undefined;
  };
  return find(mdastParser.parse(text, 0));
}

/**
 * Lined up with `padding` on, and in the start table's own spacing with it off. A new table or an
 * old wiki table is always lined up. The lines have no fronts or line endings. Throws
 * `KeptCellChanged` when they don't read back as one table, or a kept cell reads back with other
 * text (other bytes, with padding off).
 */
export function editedTableLines(
  data: TableEditData,
  parts: TableSource | null,
  style: MarkdownStyle,
  padding = true,
): string[] {
  // An old wiki table has no spacing to keep: it's written lined up either way.
  if (!padding && parts !== null && !parts.fromWiki) {
    const { lines, kept } = keptSpacingLines(data, parts, (inline) => newCellText(inline, style));
    checkedKeptSpacing(lines.join("\n"), lines.length, kept);
    return lines;
  }
  // When lining up, a kept cell's `|` inside a wiki link is escaped like a new cell's, so every
  // labeled link is written alike. With padding off, a kept cell keeps its bytes.
  const rows = (parts === null ? [] : startRows(parts)).map((row) => row.map(escapePipes));
  const cells = data.rows.map((row) => row.map((cell) => cellText(cell, rows, style)));
  const lines = linedUpLines({ align: alignOf(data, parts), rows: cells });
  const text = lines.join("\n");
  const table = tableIn(text);
  const written = table && readTableSource(text, table);
  if (!written || written.lines.length !== lines.length) throw new KeptCellChanged();
  const writtenRows = startRows(written);
  data.rows.forEach((row, index) =>
    row.forEach((cell, column) => {
      if (cell.kind === "keep" && writtenRows[index]?.[column] !== rows[cell.row]![cell.column]) {
        throw new KeptCellChanged();
      }
    }),
  );
  return lines;
}

/**
 * With padding off, every kept cell must read back with the same bytes, spaces included, or this
 * throws `KeptCellChanged`.
 */
function checkedKeptSpacing(text: string, lineCount: number, kept: KeptBytes[]): void {
  const table = tableIn(text);
  const written = table && readTableSource(text, table);
  if (!written || written.lines.length !== lineCount) throw new KeptCellChanged();
  for (const { line, column, bytes } of kept) {
    const cell = written.lines[line]?.cells[column];
    if (cell === undefined || `${cell.before}${cell.text}${cell.after}` !== bytes) {
      throw new KeptCellChanged();
    }
  }
}

/** The start row a row's kept cells come from, the header being 0; null for a new row. */
function startRowOf(row: EditTableCell[]): number | null {
  const kept = row.find((cell) => cell.kind === "keep");
  return kept?.kind === "keep" ? kept.row : null;
}

/**
 * A start row's front moves with it, and a new row takes the alignment line's. Line endings stay
 * by position: extra lines take the first line's ending, and the last line takes none.
 */
export function editedTableText(
  data: TableEditData,
  parts: TableSource,
  style: MarkdownStyle,
  padding = true,
  opening = "",
): string {
  const lines = editedTableLines(data, parts, style, padding);
  // Lined up, a line takes its container's front; with padding off, it keeps its own.
  const base = containerFront(parts);
  const frontOf = (line: TableLineSource) => (padding ? linedUpFront(line, base) : line.front);
  const continuation = frontOf(parts.lines[1]!);
  const lineBreak = parts.lines[0]!.ending;
  const text = lines
    .map((line, index) => {
      const row = index === 0 ? null : index === 1 ? null : startRowOf(data.rows[index - 1]!);
      const front =
        index === 0
          ? ""
          : index === 1
            ? continuation
            : row === null || row === 0
              ? continuation
              : frontOf(parts.lines[row + 1]!);
      const ending = index === lines.length - 1 ? "" : parts.lines[index]?.ending || lineBreak;
      return `${front}${line}${ending}`;
    })
    .join("");
  // Reparse with each line's actual indentation. Leave out only the front every line shares: it's
  // the container's, and outside the container it would count as extra indentation.
  if (!padding && !parts.fromWiki) {
    const written = `${opening}${text}`;
    const shared = sharedFront(written.split("\n").filter((line) => line.trim() !== ""));
    const relative = written
      .split("\n")
      .map((line) => line.slice(Math.min(shared.length, line.length)))
      .join("\n");
    const { kept } = keptSpacingLines(data, parts, (inline) => newCellText(inline, style));
    checkedKeptSpacing(relative, lines.length, kept);
  }
  return text;
}

/** The spaces, tabs and quote marks every line starts with. */
function sharedFront(lines: string[]): string {
  const fronts = lines.map((line) => /^[ \t>]*/u.exec(line)![0]);
  let shared = fronts[0] ?? "";
  for (const front of fronts) {
    let length = 0;
    while (length < shared.length && length < front.length && shared[length] === front[length]) {
      length++;
    }
    shared = shared.slice(0, length);
  }
  return shared;
}

/** The spaces, tabs and quote marks every line after the first starts with: its container's. */
export function containerFront(parts: TableSource): string {
  const fronts = parts.lines.slice(1).map((line) => line.front);
  let shared = fronts[0] ?? "";
  for (const front of fronts) {
    let length = 0;
    while (length < shared.length && shared[length] === front[length]) length++;
    shared = shared.slice(0, length);
  }
  return shared;
}

/**
 * Drop extra spaces before newly added pipes to align them without disturbing list indentation or
 * quote markers.
 */
export function linedUpFront(line: TableLineSource, base: string): string {
  const extra = line.front.slice(base.length);
  return !line.leadingPipe && line.front.startsWith(base) && /^[ \t]+$/u.test(extra)
    ? base
    : line.front;
}

/**
 * How many spaces to drop from `opening`, the text before the table on its first line, when that
 * line gets a leading pipe: those past its container's front. A list marker there stays.
 */
export function firstLineExtra(parts: TableSource, opening: string): number {
  const base = containerFront(parts);
  const first = parts.lines[0]!;
  if (first.leadingPipe || !/^[ \t>]*$/u.test(opening)) return 0;
  return linedUpFront({ ...first, front: opening }, base) === base
    ? opening.length - base.length
    : 0;
}
