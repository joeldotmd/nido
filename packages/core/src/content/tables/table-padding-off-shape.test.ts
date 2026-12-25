import { describe, expect, test } from "bun:test";
import type { EditTableAlign, EditTableCell, PageEdit, TableAlign } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
/** A start row kept (its index), a start row with cells changed by column, or a new row's text. */
type Row = number | string[] | { keep: number; change: Record<number, string> };
const cell = (value: string): EditTableCell => ({
  kind: "new",
  inline: value === "" ? [] : [{ type: "text", value }],
});
/** Column indices refer to the original table. Null adds a column. */
function tableEdit(
  source: string,
  rows: Row[],
  columns?: (number | null)[],
  align?: Record<number, TableAlign>,
  key = "b0",
): PageEdit {
  const table = readDocument(source, mdastParser).byKey.get(key);
  if (table?.data.type !== "table") throw new Error("no table");
  const start = table.data.rows;
  const origins = columns ?? table.data.align.map((_, c) => c);
  const cells = rows.map((row): EditTableCell[] => {
    if (Array.isArray(row)) return row.map(cell);
    const index = typeof row === "number" ? row : row.keep;
    const change = typeof row === "number" ? {} : row.change;
    const out = origins.map((origin, column): EditTableCell | null => {
      if (change[column] !== undefined) return cell(change[column]!);
      if (origin === null) return cell("");
      return origin < start[index]!.length ? { kind: "keep", row: index, column: origin } : null;
    });
    while (out.length > 1 && out[out.length - 1] === null) out.pop();
    return out.map((one) => one ?? cell(""));
  });
  const aligns = origins.map((origin, column): EditTableAlign =>
    align && column in align
      ? { kind: "new", align: align[column]! }
      : origin === null
        ? { kind: "new", align: null }
        : { kind: "keep", column: origin },
  );
  const parts = key.split(".");
  const at = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  return {
    parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
    from: at,
    to: at + 1,
    blocks: [
      {
        kind: "new",
        data: { type: "table", align: aligns, rows: cells },
        continues: key,
        children: [],
      },
    ],
  };
}
const LINED = "| Name  | Qty |\n| ----- | --: |\n| apple |   1 |\n| pear  |  22 |\n";
const LOOSE = "| Name | Qty |\n|---|--:|\n| apple | 1 |\n| pear | 22 |\n";
const BARE = "Name | Qty\n--- | --:\napple | 1\npear | 22\n";

function off(source: string, edit: PageEdit): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser, tableColumnPadding: false });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

describe("rows with column padding off", () => {
  test("a new row takes the table's style", () => {
    const added = (source: string) => off(source, tableEdit(source, [0, 1, ["fig", "3"], 2]));
    expect(added(LINED)).toBe(
      "| Name  | Qty |\n| ----- | --: |\n| apple |   1 |\n| fig   |   3 |\n| pear  |  22 |\n",
    );
    expect(added(LOOSE)).toBe(
      "| Name | Qty |\n|---|--:|\n| apple | 1 |\n| fig | 3 |\n| pear | 22 |\n",
    );
    expect(added(BARE)).toBe("Name | Qty\n--- | --:\napple | 1\nfig | 3\npear | 22\n");
  });

  test("a deleted row's line goes, and a moved row's line moves as it was", () => {
    expect(off(LOOSE, tableEdit(LOOSE, [0, 2]))).toBe("| Name | Qty |\n|---|--:|\n| pear | 22 |\n");
    expect(off(BARE, tableEdit(BARE, [0, 2, 1]))).toBe(
      "Name | Qty\n--- | --:\npear | 22\napple | 1\n",
    );
    expect(off(LINED, tableEdit(LINED, [0, 2, 1]))).toBe(
      "| Name  | Qty |\n| ----- | --: |\n| pear  |  22 |\n| apple |   1 |\n",
    );
  });

  test("a short row gets a cell only when one is typed in it, filled to its column in a lined-up table", () => {
    const short = "| a | b | c |\n|---|---|---|\n| 1 |\n| 2 |\n";
    expect(off(short, tableEdit(short, [0, { keep: 1, change: { 2: "x" } }, 2]))).toBe(
      "| a | b | c |\n|---|---|---|\n| 1 |   | x |\n| 2 |\n",
    );
  });

  test("a moved row keeps its front in a list item", () => {
    const listed = "- item\n\n  | a   |\n  | --- |\n  | 1   |\n  | 2   |\n";
    const result = applyPageEdits(
      listed,
      [{ ...tableEdit(listed, [0, 2, 1], undefined, undefined, "b0.0.0") }],
      { parser: mdastParser, tableColumnPadding: false },
    );
    if (!result.ok) throw new Error("Refused");
    expect(result.text).toBe("- item\n\n  | a   |\n  | --- |\n  | 2   |\n  | 1   |\n");
  });
});

describe("blank cells at a line's edge with column padding off", () => {
  test("a new or fully changed row keeps every cell in its column", () => {
    expect(off(BARE, tableEdit(BARE, [0, 1, ["", "x"], 2]))).toBe(
      "Name | Qty\n--- | --:\napple | 1\n| | x\npear | 22\n",
    );
    expect(off(BARE, tableEdit(BARE, [0, ["", "y"], 2]))).toBe(
      "Name | Qty\n--- | --:\n| | y\npear | 22\n",
    );
    expect(off(BARE, tableEdit(BARE, [0, 1, ["x", ""], 2]))).toBe(
      "Name | Qty\n--- | --:\napple | 1\nx | |\npear | 22\n",
    );
  });
});

describe("columns with column padding off", () => {
  const added = (source: string) =>
    off(
      source,
      tableEdit(
        source,
        [{ keep: 0, change: { 2: "Note" } }, { keep: 1, change: { 2: "crisp" } }, 2],
        [0, 1, null],
      ),
    );

  test("a new column in each style", () => {
    expect(added(LINED)).toBe(
      "| Name  | Qty | Note  |\n| ----- | --: | ----- |\n| apple |   1 | crisp |\n| pear  |  22 |       |\n",
    );
    expect(added(LOOSE)).toBe(
      "| Name | Qty | Note |\n|---|--:|---|\n| apple | 1 | crisp |\n| pear | 22 |  |\n",
    );
    expect(added(BARE)).toBe(
      "|Name | Qty| Note |\n|--- | --:| --- |\n|apple | 1| crisp |\n|pear | 22|  |\n",
    );
  });

  test("a deleted and a moved column keep every cell's bytes", () => {
    expect(off(LINED, tableEdit(LINED, [0, 1, 2], [1]))).toBe(
      "| Qty |\n| --: |\n|   1 |\n|  22 |\n",
    );
    expect(off(LINED, tableEdit(LINED, [0, 1, 2], [1, 0]))).toBe(
      "| Qty | Name  |\n| --: | ----- |\n|   1 | apple |\n|  22 | pear  |\n",
    );
    expect(off(LOOSE, tableEdit(LOOSE, [0, 1, 2], [1, 0]))).toBe(
      "| Qty | Name |\n|--:|---|\n| 1 | apple |\n| 22 | pear |\n",
    );
  });

  test("a table without outer pipes gets them when its columns change", () => {
    expect(off(BARE, tableEdit(BARE, [0, 1, 2], [1]))).toBe("| Qty|\n| --:|\n| 1|\n| 22|\n");
    expect(off(BARE, tableEdit(BARE, [0, 1, 2], [1, 0]))).toBe(
      "| Qty|Name |\n| --:|--- |\n| 1|apple |\n| 22|pear |\n",
    );
  });
});

describe("alignment with column padding off", () => {
  test("each of the four keeps the cell's length", () => {
    const aligned = (source: string, align: TableAlign) =>
      off(source, tableEdit(source, [0, 1, 2], undefined, { 0: align })).split("\n")[1];
    expect(aligned(LINED, "left")).toBe("| :---- | --: |");
    expect(aligned(LINED, "right")).toBe("| ----: | --: |");
    expect(aligned(LINED, "center")).toBe("| :---: | --: |");
    expect(aligned(LINED, null)).toBe("| ----- | --: |");
    expect(aligned(LOOSE, "center")).toBe("|:-:|--:|");
    expect(aligned(BARE, "left")).toBe(":-- | --:");
  });

  test("a mark too short for its alignment grows to the shortest that reads", () => {
    const tight = "|a|b|\n|-|-|\n|1|2|\n";
    expect(off(tight, tableEdit(tight, [0, 1], undefined, { 0: "center", 1: "right" }))).toBe(
      "|a|b|\n|:-:|-:|\n|1|2|\n",
    );
  });
});
