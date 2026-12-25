import { describe, expect, test } from "bun:test";
import type { EditTableCell, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";

/** A row of the edit: a start row kept whole (its index, the header being 0), or new cells' text. */
type Row = number | string[] | { keep: number; change: Record<number, string> };

/** An edit that sends the table at `key` with `rows`, its columns as they are. */
function rowsEdit(source: string, key: string, rows: Row[]): PageEdit {
  const table = readDocument(source, mdastParser).byKey.get(key);
  if (table?.data.type !== "table") throw new Error(`No table at ${key}`);
  const start = table.data.rows;
  const cells = rows.map((row): EditTableCell[] => {
    if (Array.isArray(row)) {
      return row.map((value) => ({ kind: "new", inline: [{ type: "text", value }] }));
    }
    const index = typeof row === "number" ? row : row.keep;
    const change = typeof row === "number" ? {} : row.change;
    const width = Math.max(
      start[index]!.length,
      ...Object.keys(change).map((at) => Number(at) + 1),
    );
    return Array.from({ length: width }, (_, column): EditTableCell =>
      change[column] !== undefined || column >= start[index]!.length
        ? { kind: "new", inline: [{ type: "text", value: change[column] ?? "" }] }
        : { kind: "keep", row: index, column },
    );
  });
  const align = table.data.align.map((_, column) => ({ kind: "keep" as const, column }));
  const parts = key.split(".");
  const index = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  return {
    parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
    from: index,
    to: index + 1,
    blocks: [
      { kind: "new", data: { type: "table", align, rows: cells }, continues: key, children: [] },
    ],
  };
}

function written(source: string, edit: PageEdit): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

function refused(source: string, edit: PageEdit): string[] {
  const result = applyPageEdits(source, [edit], { parser: mdastParser });
  return result.ok ? [] : result.refused.map((refusal) => refusal.reason);
}

const TABLE = `| Fruit | Qty |
| ----- | --- |
| apple | 1   |
| pear  | 2   |
`;

describe("saving row changes", () => {
  test("a row added at the top, in the middle and at the end", () => {
    expect(written(TABLE, rowsEdit(TABLE, "b0", [0, ["fig", "3"], 1, 2]))).toBe(`| Fruit | Qty |
| ----- | --- |
| fig   | 3   |
| apple | 1   |
| pear  | 2   |
`);
    expect(written(TABLE, rowsEdit(TABLE, "b0", [0, 1, ["fig", "3"], 2]))).toContain(
      "| apple | 1   |\n| fig   | 3   |\n| pear  | 2   |\n",
    );
    expect(written(TABLE, rowsEdit(TABLE, "b0", [0, 1, 2, ["fig", "3"]]))).toBe(`| Fruit | Qty |
| ----- | --- |
| apple | 1   |
| pear  | 2   |
| fig   | 3   |
`);
  });

  test("a row holding a column's widest cell, added and then deleted", () => {
    const wider = written(TABLE, rowsEdit(TABLE, "b0", [0, 1, ["watermelon", "3"], 2]));
    expect(wider).toBe(`| Fruit      | Qty |
| ---------- | --- |
| apple      | 1   |
| watermelon | 3   |
| pear       | 2   |
`);
    expect(written(wider, rowsEdit(wider, "b0", [0, 1, 3]))).toBe(TABLE);
  });

  test("the last body row deleted: the table keeps its header", () => {
    const one = "| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter\n";
    expect(written(one, rowsEdit(one, "b0", [0]))).toBe("| a   | b   |\n| --- | --- |\n\nafter\n");
  });

  test("a row moved", () => {
    expect(written(TABLE, rowsEdit(TABLE, "b0", [0, 2, 1]))).toBe(`| Fruit | Qty |
| ----- | --- |
| pear  | 2   |
| apple | 1   |
`);
  });

  test("a row added and a cell changed in one save", () => {
    expect(
      written(TABLE, rowsEdit(TABLE, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, ["fig", ""]])),
    ).toBe(`| Fruit | Qty |
| ----- | --- |
| apple | 10  |
| pear  | 2   |
| fig   |     |
`);
  });

  test("a short row stays short, and gets its missing cells when one is typed in", () => {
    const short = "| a | b | c |\n|---|---|---|\n| 1 |\n";
    expect(written(short, rowsEdit(short, "b0", [0, 1, ["x"]]))).toBe(
      "| a   | b   | c   |\n| --- | --- | --- |\n| 1   |\n| x   |\n",
    );
    expect(written(short, rowsEdit(short, "b0", [0, { keep: 1, change: { 2: "3" } }]))).toBe(
      "| a   | b   | c   |\n| --- | --- | --- |\n| 1   |     | 3   |\n",
    );
  });

  test("in a quote, a moved row keeps its quote marks and a new row takes the alignment line's", () => {
    const quoted = "> |a|\n>|-|\n>  |1|\n> |2|\n";
    expect(written(quoted, rowsEdit(quoted, "b0.0", [0, 2, ["3"], 1]))).toBe(
      "> | a   |\n>| --- |\n> | 2   |\n>| 3   |\n>  | 1   |\n",
    );
  });

  test("Windows line endings, with a row added at the end", () => {
    const crlf = "| a |\r\n| --- |\r\n| 1 |\r\n\r\nafter\r\n";
    expect(written(crlf, rowsEdit(crlf, "b0", [0, 1, ["2"]]))).toBe(
      "| a   |\r\n| --- |\r\n| 1   |\r\n| 2   |\r\n\r\nafter\r\n",
    );
  });
});

describe("refusing row changes", () => {
  test("a row with more cells than the header, and one with none", () => {
    expect(refused(TABLE, rowsEdit(TABLE, "b0", [0, ["a", "b", "c"]]))).toEqual(["malformed"]);
    expect(refused(TABLE, rowsEdit(TABLE, "b0", [0, []]))).toEqual(["malformed"]);
  });

  test("a start row used twice, and a row made of two start rows' cells", () => {
    expect(refused(TABLE, rowsEdit(TABLE, "b0", [0, 1, 1]))).toEqual(["malformed"]);
    const mixed = rowsEdit(TABLE, "b0", [0, 1]);
    const data = mixed.blocks[0]!.kind === "new" ? mixed.blocks[0]!.data : null;
    if (data?.type !== "table") throw new Error("Not a table");
    data.rows[1]![1] = { kind: "keep", row: 2, column: 1 };
    expect(refused(TABLE, mixed)).toEqual(["malformed"]);
  });

  test("a header row with fewer cells than the table has columns", () => {
    expect(refused(TABLE, rowsEdit(TABLE, "b0", [["Fruit"], 1, 2]))).toEqual(["malformed"]);
  });

  test("no rows at all", () => {
    expect(refused(TABLE, rowsEdit(TABLE, "b0", []))).toEqual(["malformed"]);
  });
});
