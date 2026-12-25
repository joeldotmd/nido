/**
 * Takes an old wiki table's lines apart into rows and cells (`wiki-table-syntax.ts` finds the
 * lines). A `||` or `!!` inside `[[…]]` or `{{…}}` belongs to the link or template and doesn't end
 * a cell.
 */

/** One line of the table: its text after any indent, and where that text starts in the source. */
export type WikiTableLine = { text: string; start: number };

/** A cell: its trimmed text and where that text starts and ends in the source. */
export type WikiTableCell = { text: string; start: number; end: number };

export type WikiTableRow = {
  cells: WikiTableCell[];
  /** Every line of the row starts with `!`. */
  header: boolean;
  /** Where the row's first line starts and its last line ends. */
  start: number;
  end: number;
};

export type WikiTableParts = {
  rows: WikiTableRow[];
  /** `text center=1` on the opening line: every column is centered. */
  centered: boolean;
  /** Whether the last line is `|}`. */
  closed: boolean;
};

const CENTERED = /text\s*center\s*=\s*1/u;

/** `content` split at each `separator` outside `[[…]]` and `{{…}}`, with each piece's offset. */
function pieces(content: string, separators: string[]): { text: string; at: number }[] {
  const found: { text: string; at: number }[] = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index < content.length; index++) {
    const pair = content.slice(index, index + 2);
    if (pair === "[[" || pair === "{{") {
      depth++;
      index++;
    } else if ((pair === "]]" || pair === "}}") && depth > 0) {
      depth--;
      index++;
    } else if (depth === 0 && separators.includes(pair)) {
      found.push({ text: content.slice(from, index), at: from });
      from = index + 2;
      index++;
    }
  }
  found.push({ text: content.slice(from), at: from });
  return found;
}

/** A piece of a line as a cell, trimmed, at its place in the source. */
function cellOf(piece: { text: string; at: number }, contentStart: number): WikiTableCell {
  const leading = piece.text.length - piece.text.trimStart().length;
  const text = piece.text.trim();
  const start = contentStart + piece.at + leading;
  return { text, start, end: start + text.length };
}

export function wikiTableParts(lines: WikiTableLine[]): WikiTableParts {
  const [opening, ...rest] = lines;
  const rows: WikiTableRow[] = [];
  let row: WikiTableRow | null = null;
  let closed = false;
  for (const line of rest) {
    const end = line.start + line.text.length;
    if (line.text.startsWith("|}")) {
      closed = true;
      break;
    }
    if (line.text.startsWith("|-")) {
      row = null;
      continue;
    }
    const header = line.text.startsWith("!");
    const cells = pieces(line.text.slice(1), header ? ["!!", "||"] : ["||"]).map((piece) =>
      cellOf(piece, line.start + 1),
    );
    if (row === null) {
      row = { cells: [], header, start: line.start, end };
      rows.push(row);
    }
    row.cells.push(...cells);
    row.header &&= header;
    row.end = end;
  }
  return { rows, centered: CENTERED.test(opening?.text ?? ""), closed };
}
