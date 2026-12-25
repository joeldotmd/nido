import { describe, expect, test } from "bun:test";
import type { EditTableAlign, EditTableCell, PageEdit, TableAlign } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";

/** Numbers keep the original column and alignment. New columns start with empty body cells. */
type Column = number | { keep: number; align: TableAlign } | { header: string; align: TableAlign };

/** An edit that sends the top-level table at `key` with `columns`, its rows as they are. */
function columnsEdit(source: string, key: string, columns: Column[]): PageEdit {
  const table = readDocument(source, mdastParser).byKey.get(key);
  if (table?.data.type !== "table") throw new Error(`No table at ${key}`);
  const rows = table.data.rows.map((row, rowIndex) =>
    columns.map((column): EditTableCell => {
      if (typeof column === "object" && "header" in column) {
        const value = rowIndex === 0 ? column.header : "";
        return { kind: "new", inline: [{ type: "text", value }] };
      }
      const from = typeof column === "number" ? column : column.keep;
      return from < row.length
        ? { kind: "keep", row: rowIndex, column: from }
        : { kind: "new", inline: [] };
    }),
  );
  const align = columns.map((column): EditTableAlign =>
    typeof column === "number" ? { kind: "keep", column } : { kind: "new", align: column.align },
  );
  const index = Number(key.slice(1));
  return {
    parent: null,
    from: index,
    to: index + 1,
    blocks: [{ kind: "new", data: { type: "table", align, rows }, continues: key, children: [] }],
  };
}

function written(source: string, edit: PageEdit): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const TABLE = `| Fruit | Qty | Note |
| :---- | --: | ---- |
| apple |   1 | red  |
| pear  |  22 |      |
`;

describe("saving column changes", () => {
  test("a column added at the start, in the middle and at the end", () => {
    const added = { header: "Shop", align: null };
    expect(written(TABLE, columnsEdit(TABLE, "b0", [added, 0, 1, 2])))
      .toBe(`| Shop | Fruit | Qty | Note |
| ---- | :---- | --: | ---- |
|      | apple |   1 | red  |
|      | pear  |  22 |      |
`);
    expect(written(TABLE, columnsEdit(TABLE, "b0", [0, added, 1, 2]))).toContain(
      "| Fruit | Shop | Qty | Note |\n| :---- | ---- | --: | ---- |\n",
    );
    expect(written(TABLE, columnsEdit(TABLE, "b0", [0, 1, 2, added]))).toContain(
      "| apple |   1 | red  |      |\n",
    );
  });

  test("a column deleted", () => {
    expect(written(TABLE, columnsEdit(TABLE, "b0", [0, 2]))).toBe(`| Fruit | Note |
| :---- | ---- |
| apple | red  |
| pear  |      |
`);
  });

  test("a column moved, every kept cell's text the same", () => {
    const source = "|a|`x \\| y`|\n|-|-|\n|**b**|[l](u)|\n";
    expect(written(source, columnsEdit(source, "b0", [1, 0]))).toBe(
      "| `x \\| y` | a     |\n| -------- | ----- |\n| [l](u)   | **b** |\n",
    );
  });

  test("alignment set to each of the four values, the column filled the new way", () => {
    const one = "| Name |\n| --- |\n| ab |\n";
    const aligned = (align: TableAlign) =>
      written(one, columnsEdit(one, "b0", [{ keep: 0, align }]));
    expect(aligned("left")).toBe("| Name |\n| :--- |\n| ab   |\n");
    expect(aligned("right")).toBe("| Name |\n| ---: |\n|   ab |\n");
    expect(aligned("center")).toBe("| Name |\n| :--: |\n|  ab  |\n");
    expect(aligned(null)).toBe("| Name |\n| ---- |\n| ab   |\n");
  });

  test("a short row with its column moved keeps the cells it has", () => {
    const short = "| a | b |\n|---|---|\n| 1 |\n";
    expect(written(short, columnsEdit(short, "b0", [1, 0]))).toBe(
      "| b   | a   |\n| --- | --- |\n|     | 1   |\n",
    );
  });
});

describe("refusing column changes", () => {
  const refused = (edit: PageEdit) => {
    const result = applyPageEdits(TABLE, [edit], { parser: mdastParser });
    return result.ok ? [] : result.refused.map((refusal) => refusal.reason);
  };

  test("the last column deleted: a table needs one", () => {
    const edit = columnsEdit(TABLE, "b0", []);
    const data = edit.blocks[0]!.kind === "new" ? edit.blocks[0]!.data : null;
    if (data?.type !== "table") throw new Error("Not a table");
    data.rows = [[{ kind: "new", inline: [] }]];
    expect(refused(edit)).toEqual(["malformed"]);
  });

  test("a start column used twice", () => {
    expect(refused(columnsEdit(TABLE, "b0", [0, 0, 1]))).toEqual(["malformed"]);
  });

  test("an alignment kept from a column the start table doesn't have", () => {
    const edit = columnsEdit(TABLE, "b0", [0, 1, 2]);
    const data = edit.blocks[0]!.kind === "new" ? edit.blocks[0]!.data : null;
    if (data?.type !== "table") throw new Error("Not a table");
    data.align[2] = { kind: "keep", column: 7 };
    expect(refused(edit)).toEqual(["malformed"]);
  });
});
