/** Pads each cell to its column's width in the terminal. Add colors afterwards. */
export function alignColumns(rows: readonly (readonly string[])[]): string[][] {
  const widthOf = (column: number) =>
    Math.max(...rows.map((row) => Bun.stringWidth(row[column] ?? "")));
  return rows.map((row) =>
    row.map((cell, column) => cell + " ".repeat(widthOf(column) - Bun.stringWidth(cell))),
  );
}
