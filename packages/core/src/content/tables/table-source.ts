import type { TableAlign } from "../content-contract.js";
import { maskWikiLinkBars } from "../markdown/wiki-link-bars.js";
import type { ParsedBlock, SourceRange } from "../markdown/markdown-parser.js";
import { textWidth } from "./text-width.js";

/** One cell of a table line: its text, and the spaces between it and its pipes. */
export type TableCellSource = { before: string; text: string; after: string };

/** One line of a table, in parts that give back its exact text. */
export type TableLineSource = {
  /**
   * A list item's indent or a quote's marks. Empty on the first line, which starts where the table
   * does.
   */
  front: string;
  leadingPipe: boolean;
  cells: TableCellSource[];
  trailingPipe: boolean;
  /** Spaces after the trailing pipe. */
  tail: string;
  /** `\n`, `\r\n` or `\r`; empty on the last line. */
  ending: string;
};

/** Why a table can't be edited: its text can't be taken apart into cells and put back byte for byte. */
export type TableLock = "unreadable";

export type TableSource = {
  /** The header line, the alignment line, then the body rows. */
  lines: TableLineSource[];
  /** One entry a column, from the alignment line. */
  align: TableAlign[];
  /**
   * Every line has outer pipes, and each column takes the same width on screen on every line.
   * Cells past the header's don't count.
   */
  linedUp: boolean;
  /** Set for an old wiki table. `lines` isn't its text but the Markdown table an edit writes. */
  fromWiki?: true;
};

const LINE = /[^\r\n]*(\r\n|\r|\n|$)/gu;
/** Indentation and quote marks in front of a table line. */
const FRONT = /^[ \t>]*/u;
const SPACES = /^([ \t]*)(.*?)([ \t]*)$/su;
const ALIGNMENT = /^:?-+:?$/u;

/** The table's lines, each with its ending; the last has none. */
function linesOf(text: string): { content: string; ending: string }[] {
  const lines: { content: string; ending: string }[] = [];
  for (const match of text.matchAll(LINE)) {
    const ending = match[1] ?? "";
    lines.push({ content: match[0].slice(0, match[0].length - ending.length), ending });
    if (ending === "") break;
  }
  return lines;
}

/** An escaped pipe stays in its cell even inside code. */
function splitAtPipes(row: string): string[] {
  const pieces: string[] = [];
  // A wiki link's `|` isn't a cell's end, as the parser reads it.
  const masked = maskWikiLinkBars(row);
  let start = 0;
  for (let index = 0; index < row.length; index++) {
    if (masked[index] === "\\") index++;
    else if (masked[index] === "|") {
      pieces.push(row.slice(start, index));
      start = index + 1;
    }
  }
  pieces.push(row.slice(start));
  return pieces;
}

function cellOf(raw: string): TableCellSource {
  const [, before = "", text = "", after = ""] = SPACES.exec(raw) ?? [];
  return { before, text, after };
}

/** A line after its front, as pipes and cells. */
function lineOf(front: string, row: string, ending: string): TableLineSource {
  const leadingPipe = row.startsWith("|");
  const pieces = splitAtPipes(leadingPipe ? row.slice(1) : row);
  const last = pieces[pieces.length - 1]!;
  // Spaces after the last pipe are no cell: the pipe closes the row.
  const trailingPipe = pieces.length > 1 && /^[ \t]*$/u.test(last);
  const tail = trailingPipe ? pieces.pop()! : "";
  return { front, leadingPipe, cells: pieces.map(cellOf), trailingPipe, tail, ending };
}

function alignOf(cell: TableCellSource): TableAlign | undefined {
  if (!ALIGNMENT.test(cell.text)) return undefined;
  const left = cell.text.startsWith(":");
  const right = cell.text.endsWith(":");
  return left && right ? "center" : left ? "left" : right ? "right" : null;
}

/** The text of a table line, from its parts. */
export function writeTableLine(line: TableLineSource): string {
  const cells = line.cells.map((cell) => `${cell.before}${cell.text}${cell.after}`).join("|");
  return `${line.front}${line.leadingPipe ? "|" : ""}${cells}${line.trailingPipe ? "|" : ""}${line.tail}${line.ending}`;
}

export function writeTableSource(table: TableSource): string {
  return table.lines.map(writeTableLine).join("");
}

function isLinedUp(lines: TableLineSource[]): boolean {
  if (!lines.every((line) => line.leadingPipe && line.trailingPipe)) return false;
  const widths = lines[0]!.cells.map((cell) => textWidth(cell.before + cell.text + cell.after));
  return lines.every((line) =>
    line.cells.every(
      (cell, column) =>
        column >= widths.length ||
        textWidth(cell.before + cell.text + cell.after) === widths[column],
    ),
  );
}

/** The cells' text as the parser read it, a row a list: the header, then the body rows. */
function parsedCells(table: ParsedBlock, source: string): { start: number; cells: string[] }[] {
  const text = (range: SourceRange) => source.slice(range.start, range.end);
  return table.children.map((row) => ({
    start: row.range.start,
    cells: row.children.map((cell) => text(cell.contentRange)),
  }));
}

/**
 * Returns null, so the table can't be edited, unless the parts match the parser's cells one for
 * one and give back the exact text.
 */
export function readTableSource(source: string, table: ParsedBlock): TableSource | null {
  const { start, end } = table.contentRange;
  const rows = parsedCells(table, source);
  const textLines = linesOf(source.slice(start, end));
  if (rows.length === 0 || textLines.length !== rows.length + 1) return null;

  let offset = start;
  const lines = textLines.map(({ content, ending }, index) => {
    const lineStart = offset;
    offset += content.length + ending.length;
    // The parser gives each row's start but not the alignment line's, so that line's front is its
    // leading spaces and quote marks.
    const row = index === 0 ? rows[0] : index === 1 ? undefined : rows[index - 1];
    const frontLength =
      index === 0 ? 0 : row ? row.start - lineStart : (FRONT.exec(content)?.[0].length ?? 0);
    if (frontLength < 0 || frontLength > content.length) return null;
    return lineOf(content.slice(0, frontLength), content.slice(frontLength), ending);
  });
  const parts = lines.filter((line): line is TableLineSource => line !== null);
  if (parts.length !== lines.length) return null;

  const [header, alignment, ...body] = parts;
  const align = alignment!.cells.map(alignOf).filter((value) => value !== undefined);
  if (align.length !== alignment!.cells.length) return null;
  if (align.length !== header!.cells.length) return null;
  const sameCells = [header!, ...body].every((line, index) => {
    const parsed = rows[index]!.cells;
    return (
      line.cells.length === parsed.length &&
      line.cells.every((cell, column) => cell.text === parsed[column])
    );
  });
  if (!sameCells) return null;

  const result: TableSource = {
    lines: parts,
    align,
    linedUp: isLinedUp(parts),
  };
  return writeTableSource(result) === source.slice(start, end) ? result : null;
}

/** Whether a table can be edited, and if not, why. An old wiki table is converted when edited. */
export function tableLock(source: string, table: ParsedBlock): TableLock | null {
  if (table.attributes.syntax === "wiki") return null;
  return readTableSource(source, table) === null ? "unreadable" : null;
}

/**
 * Counts the header's columns, then any extra ones up to the last that holds text in some row.
 * Empty cells past that aren't the table's.
 */
export function columnCount(filled: boolean[][]): number {
  let count = filled[0]?.length ?? 0;
  for (const row of filled) {
    for (let column = row.length - 1; column >= count; column--) {
      if (row[column]) {
        count = column + 1;
        break;
      }
    }
  }
  return count;
}

/** The table's lines with cells, the header first, the alignment line left out. */
function cellLines(parts: TableSource): TableLineSource[] {
  return parts.lines.filter((_, index) => index !== 1);
}

/** How many columns the table has (`columnCount`). */
export function tableColumns(parts: TableSource): number {
  return columnCount(cellLines(parts).map((line) => line.cells.map((cell) => cell.text !== "")));
}

/**
 * Rows of cell text, header first. The header is filled out with empty cells to every column, and
 * stray empty cells past the last column are left out.
 */
export function tableRows(parts: TableSource): string[][] {
  const columns = tableColumns(parts);
  return cellLines(parts).map((line, index) => {
    const cells = line.cells.slice(0, columns).map((cell) => cell.text);
    return index === 0 ? [...cells, ...Array<string>(columns - cells.length).fill("")] : cells;
  });
}

/** How many stray empty cells the table's rows hold past its last column. */
export function strayCells(parts: TableSource): number {
  const columns = tableColumns(parts);
  return cellLines(parts).reduce((sum, line) => sum + Math.max(line.cells.length - columns, 0), 0);
}

/** A column's alignment; a column past the alignment line's has none. */
export function columnAlign(parts: TableSource, column: number): TableAlign {
  return parts.align[column] ?? null;
}

/**
 * What a table says: its cells' text and each column's alignment, without the padding, outer pipes
 * or the alignment line's length. Two tables that are only lined up differently give the same.
 * `text` must end its lines in `\n` and have no container fronts.
 */
export function tableContentText(text: string): string {
  const lines = text.split("\n").map((line) => lineOf("", line, "").cells.map((cell) => cell.text));
  return JSON.stringify(
    lines.map((cells, index) =>
      index === 1
        ? cells.map((cell) => {
            const align = alignOf({ before: "", text: cell, after: "" });
            return align === undefined ? cell : String(align);
          })
        : cells,
    ),
  );
}

/** Escape pipes after an even number of backslashes. An odd count already protects the pipe. */
export function escapePipes(text: string): string {
  let result = "";
  let backslashes = 0;
  for (const character of text) {
    if (character === "|" && backslashes % 2 === 0) result += "\\";
    result += character;
    backslashes = character === "\\" ? backslashes + 1 : 0;
  }
  return result;
}
