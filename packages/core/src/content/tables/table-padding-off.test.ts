import { describe, expect, test } from "bun:test";
import type { EditInline, EditTableCell, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";

const text = (value: string): EditInline => ({ type: "text", value });

/** The table at `key` sent back with every cell kept but those in `changed`, keyed "row,column". */
function cellEdit(source: string, key: string, changed: Record<string, string>): PageEdit {
  const table = readDocument(source, mdastParser).byKey.get(key);
  if (table?.data.type !== "table") throw new Error(`No table at ${key}`);
  const rows = table.data.rows.map((row, rowIndex) =>
    row.map((_, column): EditTableCell => {
      const value = changed[`${rowIndex},${column}`];
      return value === undefined
        ? { kind: "keep", row: rowIndex, column }
        : { kind: "new", inline: value === "" ? [] : [text(value)] };
    }),
  );
  const align = table.data.align.map((_, column) => ({ kind: "keep" as const, column }));
  const parts = key.split(".");
  const index = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  return {
    parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
    from: index,
    to: index + 1,
    blocks: [{ kind: "new", data: { type: "table", align, rows }, continues: key, children: [] }],
  };
}

function written(source: string, edit: PageEdit, tableColumnPadding?: boolean): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser, tableColumnPadding });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const off = (source: string, changed: Record<string, string>, key = "b0") =>
  written(source, cellEdit(source, key, changed), false);

const LINED = `| Name  | Qty |
| ----- | --: |
| apple |   1 |
| pear  |  22 |
`;

describe("column padding", () => {
  test("is on when the setting is missing: the table is lined up again", () => {
    expect(written(LINED, cellEdit(LINED, "b0", { "1,0": "pineapple" }))).toBe(`| Name      | Qty |
| --------- | --: |
| pineapple |   1 |
| pear      |  22 |
`);
  });
});

describe("a changed cell with column padding off", () => {
  test("a shorter cell is filled to its width, and nothing else changes", () => {
    expect(off(LINED, { "1,0": "fig" })).toBe(`| Name  | Qty |
| ----- | --: |
| fig   |   1 |
| pear  |  22 |
`);
  });

  test("a longer cell makes its line wider, and the other lines stay", () => {
    expect(off(LINED, { "1,0": "pineapple" })).toBe(`| Name  | Qty |
| ----- | --: |
| pineapple |   1 |
| pear  |  22 |
`);
  });

  test("a right-aligned cell is filled on the left, a centered one on both sides", () => {
    expect(off(LINED, { "2,1": "3" })).toBe(`| Name  | Qty |
| ----- | --: |
| apple |   1 |
| pear  |   3 |
`);
    const centered = "| Name    |\n| :-----: |\n| apricot |\n";
    expect(off(centered, { "1,0": "fig" })).toBe("| Name    |\n| :-----: |\n|   fig   |\n");
    expect(off(centered, { "1,0": "figs" })).toBe("| Name    |\n| :-----: |\n|  figs   |\n");
  });

  test("a table that isn't lined up keeps its spacing", () => {
    expect(off("|a|b|\n|-|-|\n|1|2|\n", { "1,1": "two" })).toBe("|a|b|\n|-|-|\n|1|two|\n");
    expect(off("a | b\n--|--\n1 | 2\n", { "1,0": "one" })).toBe("a | b\n--|--\none | 2\n");
  });

  test("an empty cell filled and a cell emptied keep their width", () => {
    const source = "| a     | b   |\n| ----- | --- |\n|       | 2   |\n";
    expect(off(source, { "1,0": "x" })).toBe("| a     | b   |\n| ----- | --- |\n| x     | 2   |\n");
    expect(off(source, { "1,1": "" })).toBe("| a     | b   |\n| ----- | --- |\n|       |     |\n");
  });

  test("the header, a wide character and an escaped pipe", () => {
    expect(off(LINED, { "0,0": "名前" })).toBe(`| 名前  | Qty |
| ----- | --: |
| apple |   1 |
| pear  |  22 |
`);
    expect(off(LINED, { "1,0": "a|b" })).toBe(`| Name  | Qty |
| ----- | --: |
| a\\|b  |   1 |
| pear  |  22 |
`);
  });

  test("in a list item and in a quote, each line keeps its front", () => {
    const listed = "- item\n\n  | a   | b   |\n  | --- | --- |\n  | 1   | 2   |\n";
    expect(off(listed, { "1,1": "9" }, "b0.0.0")).toBe(
      "- item\n\n  | a   | b   |\n  | --- | --- |\n  | 1   | 9   |\n",
    );
    const quoted = "> | a   | b   |\n>| --- | --- |\n> | 1   | 2   |\r\n";
    expect(off(quoted, { "1,0": "x" }, "b0.0")).toBe(
      "> | a   | b   |\n>| --- | --- |\n> | x   | 2   |\r\n",
    );
  });

  test("an emptied cell at a line's edge gets a pipe there, in a table without outer pipes", () => {
    expect(off("a | b\n--|--\nc | d\n", { "1,0": "" })).toBe("a | b\n--|--\n|  | d\n");
    expect(off(" a | b \n --|-- \n c | d \n", { "1,0": "" })).toBe(" a | b \n --|-- \n |  | d \n");
    expect(off("a | b\n--|--\nc | d\n", { "1,1": "" })).toBe("a | b\n--|--\nc |  |\n");
  });

  test("a right-aligned or centered first cell filled on its left gets a leading pipe, in a table without outer pipes", () => {
    const right = "   Name |    Qty\n-------: | ----:\n   pear |      2\n";
    expect(off(right, { "0,0": "N" })).toBe(
      "   |   N |    Qty\n-------: | ----:\n   pear |      2\n",
    );
    expect(off(right, { "1,0": "p" })).toBe(
      "   Name |    Qty\n-------: | ----:\n   |   p |      2\n",
    );
    const centered = " Name  | Qty\n:-----: | ---\n apple  | 1\n";
    expect(off(centered, { "0,0": "N" })).toBe(" |  N   | Qty\n:-----: | ---\n apple  | 1\n");
    expect(off(centered, { "1,0": "fig" })).toBe(" Name  | Qty\n:-----: | ---\n | fig   | 1\n");
  });

  test("the same in a list item and in a quote", () => {
    const listed = "- item\n\n     Name |    Qty\n  -------: | ----:\n     pear |      2\n";
    expect(off(listed, { "0,0": "N" }, "b0.0.0")).toBe(
      "- item\n\n     |   N |    Qty\n  -------: | ----:\n     pear |      2\n",
    );
    expect(off(listed, { "1,0": "p" }, "b0.0.0")).toBe(
      "- item\n\n     Name |    Qty\n  -------: | ----:\n     |   p |      2\n",
    );
    const quoted = ">    Name |    Qty\n> -------: | ----:\n>    pear |      2\n";
    expect(off(quoted, { "1,0": "p" }, "b0.0")).toBe(
      ">    Name |    Qty\n> -------: | ----:\n>    |   p |      2\n",
    );
  });

  test("a new table is still written lined up", () => {
    const result = applyPageEdits(
      "Text.\n",
      [
        {
          parent: null,
          from: 1,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: {
                type: "table",
                align: [{ kind: "new", align: null }],
                rows: [
                  [{ kind: "new", inline: [text("a")] }],
                  [{ kind: "new", inline: [text("long")] }],
                ],
              },
              continues: null,
              children: [],
            },
          ],
        },
      ],
      { parser: mdastParser, tableColumnPadding: false },
    );
    if (!result.ok) throw new Error("Refused");
    expect(result.text).toBe("Text.\n\n| a    |\n| ---- |\n| long |\n");
  });
});
