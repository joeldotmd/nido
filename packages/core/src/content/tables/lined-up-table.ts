import type { TableAlign } from "../content-contract.js";
import { textWidth } from "./text-width.js";

/** A table's content: each column's alignment, and each row's cells' text as written. */
export type TableCells = {
  align: TableAlign[];
  /** The header row first. A row may have fewer cells than the header, never more. */
  rows: string[][];
};

/** No column is narrower than this, so the alignment line always has room for `:-:`. */
const MIN_WIDTH = 3;

function alignmentCell(align: TableAlign, width: number): string {
  switch (align) {
    case "left":
      return `:${"-".repeat(width - 1)}`;
    case "right":
      return `${"-".repeat(width - 1)}:`;
    case "center":
      return `:${"-".repeat(width - 2)}:`;
    case null:
      return "-".repeat(width);
  }
}

/** A cell's text filled with spaces to the column's width, on the side its alignment leaves. */
function padded(text: string, align: TableAlign, width: number): string {
  const spare = width - textWidth(text);
  if (align === "right") return " ".repeat(spare) + text;
  if (align === "center") {
    const left = Math.floor(spare / 2);
    return " ".repeat(left) + text + " ".repeat(spare - left);
  }
  return text + " ".repeat(spare);
}

/**
 * Size columns by display width with a minimum of three. Centered cells put odd padding on the
 * right. Short rows stay short, and the lines have no fronts or line endings.
 */
export function linedUpLines(table: TableCells): string[] {
  const widths = table.align.map((_, column) =>
    Math.max(
      MIN_WIDTH,
      ...table.rows.map((row) => (row[column] === undefined ? 0 : textWidth(row[column]))),
    ),
  );
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const row = (cells: string[]) =>
    line(cells.map((text, column) => padded(text, table.align[column]!, widths[column]!)));
  const [header = [], ...body] = table.rows;
  return [
    row(header),
    line(table.align.map((align, column) => alignmentCell(align, widths[column]!))),
    ...body.map(row),
  ];
}
