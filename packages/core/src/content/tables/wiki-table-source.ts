/**
 * The first edit replaces the wiki source with Markdown. Escape cell pipes, supply any missing
 * header, and preserve whole-table centering. Other opening styles are lost.
 */

import type { TableAlign } from "../content-contract.js";
import type { ParsedBlock } from "../markdown/markdown-parser.js";
import {
  escapePipes,
  type TableCellSource,
  type TableLineSource,
  type TableSource,
} from "./table-source.js";

/** The text in front of the line `offset` is on: a list item's indent, a quote's marks. */
function frontOf(source: string, offset: number): string {
  return source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
}

/** `source`'s line break after the table's first line, or `\n`. */
function lineBreakAfter(source: string, offset: number): string {
  const at = source.indexOf("\n", offset);
  return at > 0 && source[at - 1] === "\r" ? "\r\n" : "\n";
}

/** Whether the line `offset` is on holds only spaces and quote marks. */
function blankLine(source: string, offset: number): boolean {
  const start = source.lastIndexOf("\n", offset - 1) + 1;
  const end = source.indexOf("\n", offset);
  return /^[ \t>\r]*$/u.test(source.slice(start, end === -1 ? undefined : end));
}

/**
 * Separate a converted table from text that touches it with blank lines, so Markdown won't take
 * the text as rows. Each blank line keeps the table's front, without its trailing spaces.
 */
export function apartFromText(
  source: string,
  range: { start: number; end: number },
  text: string,
  parts: TableSource,
): { start: number; end: number; text: string } {
  const ending = parts.lines[0]!.ending || "\n";
  const front = parts.lines[1]?.front ?? "";
  const lineStart = source.lastIndexOf("\n", range.start - 1) + 1;
  // The blank line above is written from the line's start, so it takes the front without spaces.
  const opening = source.slice(lineStart, range.start);
  // A list marker in front already starts a new block, so no blank line is needed above.
  const apart = lineStart > 0 && /^[ \t>]*$/u.test(opening) && !blankLine(source, lineStart - 1);
  const before = apart ? `${opening.trimEnd()}${ending}${opening}` : "";
  const next = source.indexOf("\n", range.end);
  const after =
    next !== -1 && next + 1 < source.length && !blankLine(source, next + 1)
      ? `${ending}${front.trimEnd()}`
      : "";
  return {
    start: apart ? lineStart : range.start,
    end: range.end,
    text: `${before}${text}${after}`,
  };
}

export function wikiTableSource(source: string, table: ParsedBlock): TableSource {
  const [header, ...body] = table.children;
  const cellsOf = (row: ParsedBlock): TableCellSource[] =>
    row.children.map((cell) => ({
      before: " ",
      text: escapePipes(source.slice(cell.range.start, cell.range.end)),
      after: " ",
    }));
  const headerCells = header === undefined ? [] : cellsOf(header);
  const align = headerCells.map((_, column): TableAlign =>
    header?.children[column]?.attributes.align === "center" ? "center" : null,
  );
  // A row line's front, from a row written in the file; the empty header isn't.
  const written = body[0] ?? header;
  const front = written === undefined ? "" : frontOf(source, written.range.start);
  const ending = lineBreakAfter(source, table.range.start);
  const line = (cells: TableCellSource[], index: number): TableLineSource => ({
    front: index === 0 ? "" : front,
    leadingPipe: true,
    cells,
    trailingPipe: true,
    tail: "",
    ending,
  });
  const alignment = align.map((): TableCellSource => ({ before: " ", text: "---", after: " " }));
  const lines = [headerCells, alignment, ...body.map(cellsOf)].map(line);
  lines[lines.length - 1] = { ...lines[lines.length - 1]!, ending: "" };
  return { lines, align, linedUp: false, fromWiki: true };
}
