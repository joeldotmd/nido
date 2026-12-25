import { describe, expect, test } from "bun:test";
import type { EditInline, EditTableCell, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import { mergePageEdits } from "../page-merge/merge-page-edits.js";

const text = (value: string): EditInline => ({ type: "text", value });

/**
 * The first table sent back as the Page document has it, every cell kept but those in `changed`,
 * keyed "row,column", which are new.
 */
function cellEdit(source: string, changed: Record<string, string>): PageEdit {
  const table = readDocument(source, mdastParser).blocks.find((one) => one.data.type === "table");
  if (table?.data.type !== "table") throw new Error("No table");
  const rows = table.data.rows.map((row, rowIndex) =>
    row.map((_, column): EditTableCell => {
      const value = changed[`${rowIndex},${column}`];
      return value === undefined
        ? { kind: "keep", row: rowIndex, column }
        : { kind: "new", inline: [text(value)] };
    }),
  );
  const align = table.data.align.map((_, column) => ({ kind: "keep" as const, column }));
  const at = Number(table.key.slice(1));
  return {
    parent: null,
    from: at,
    to: at + 1,
    blocks: [
      {
        kind: "new",
        data: { type: "table", align, rows },
        continues: table.key,
        children: [],
      },
    ],
  };
}

function saved(source: string, edit: PageEdit, tableColumnPadding?: boolean) {
  const result = applyPageEdits(source, [edit], { parser: mdastParser, tableColumnPadding });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result;
}

const ONE = "| a |\n|---|\n| 1 | 2 |\n";
const THREE = "| a | b |\n|---|---|\n| 1 | 2 | 3 | 4 | 5 |\n| 6 | 7 |\n";
const STRAY = "| a | b |\n|---|---|\n| 1 | 2 | |\n| 3 | 4 ||\n| 5 | 6 |\n";

describe("a row longer than its header", () => {
  test("the first edit gives the header a blank cell for each extra column", () => {
    const result = saved(ONE, cellEdit(ONE, { "1,0": "x" }));
    expect(result.text).toBe("| a   |     |\n| --- | --- |\n| x   | 2   |\n");
    expect(result.strayCellsDropped).toBe(0);
  });

  test("three extra cells, a short row staying short", () => {
    expect(saved(THREE, cellEdit(THREE, { "2,0": "x" })).text).toBe(
      "| a   | b   |     |     |     |\n| --- | --- | --- | --- | --- |\n| 1   | 2   | 3   | 4   | 5   |\n| x   | 7   |\n",
    );
  });

  test("with column padding off, only the header, the alignment line and the edited cell change", () => {
    expect(saved(ONE, cellEdit(ONE, { "1,0": "x" }), false).text).toBe(
      "| a |  |\n|---|---|\n| x | 2 |\n",
    );
    expect(saved(THREE, cellEdit(THREE, { "2,0": "x" }), false).text).toBe(
      "| a | b |  |  |  |\n|---|---|---|---|---|\n| 1 | 2 | 3 | 4 | 5 |\n| x | 7 |\n",
    );
  });

  test("the empty cells the Page fills a short row out with stay out of the file until one is typed in", () => {
    const page = readDocument(THREE, mdastParser).blocks[0]!.data;
    expect(page.type === "table" && page.rows.map((row) => row.length)).toEqual([5, 5, 5]);
    expect(saved(THREE, cellEdit(THREE, { "2,3": "y" })).text).toBe(
      "| a   | b   |     |     |     |\n| --- | --- | --- | --- | --- |\n| 1   | 2   | 3   | 4   | 5   |\n| 6   | 7   |     | y   |\n",
    );
    expect(saved(THREE, cellEdit(THREE, { "2,3": "y" }), false).text).toBe(
      "| a | b |  |  |  |\n|---|---|---|---|---|\n| 1 | 2 | 3 | 4 | 5 |\n| 6 | 7 |  | y |\n",
    );
  });

  test("a new table's short row is written short, and reads back as sent", () => {
    const cell = (value: string): EditTableCell => ({ kind: "new", inline: [text(value)] });
    const result = saved("Text.\n", {
      parent: null,
      from: 1,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: {
            type: "table",
            align: [
              { kind: "new", align: null },
              { kind: "new", align: null },
            ],
            rows: [[cell("a"), cell("b")], [cell("1")]],
          },
          continues: null,
          children: [],
        },
      ],
    });
    expect(result.text).toBe("Text.\n\n| a   | b   |\n| --- | --- |\n| 1   |\n");
  });

  test("a save that doesn't touch the table leaves it as it is", () => {
    const source = `Text.\n\n${ONE}`;
    const result = saved(source, {
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: { type: "paragraph", inline: [text("New.")] },
          continues: "b0",
          children: [],
        },
      ],
    });
    expect(result.text).toBe(`New.\n\n${ONE}`);
  });
});

describe("stray empty cells", () => {
  test("are dropped on the table's first edit, and counted", () => {
    const result = saved(STRAY, cellEdit(STRAY, { "3,0": "x" }));
    expect(result.text).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |\n| x   | 6   |\n",
    );
    expect(result.strayCellsDropped).toBe(2);
  });

  test("with column padding off, only the rows that had them change", () => {
    const result = saved(STRAY, cellEdit(STRAY, { "3,0": "x" }), false);
    expect(result.text).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n| x | 6 |\n");
    expect(result.strayCellsDropped).toBe(2);
  });

  test("next to extra text in another row: the text is a column, the empty cells past it go", () => {
    const mixed = "| a | b |\n|---|---|\n| 1 | 2 | x |\n| 3 | 4 | | |\n";
    const result = saved(mixed, cellEdit(mixed, { "1,0": "y" }));
    expect(result.text).toBe(
      "| a   | b   |     |\n| --- | --- | --- |\n| y   | 2   | x   |\n| 3   | 4   |     |\n",
    );
    expect(result.strayCellsDropped).toBe(1);
  });
});

describe("a table with long rows changed elsewhere too", () => {
  test("their change to an extra cell and my change to another row both apply", () => {
    const start = "| a |\n|---|\n| 1 | 2 |\n| 3 | 4 |\n";
    const current = "| a |\n|---|\n| 1 | 20 |\n| 3 | 4 |\n";
    const result = mergePageEdits(start, current, [cellEdit(start, { "2,0": "x" })], {
      parser: mdastParser,
    });
    if (!result.ok) throw new Error("Refused");
    expect(result.text).toBe("| a   |     |\n| --- | --- |\n| 1   | 20  |\n| x   | 4   |\n");
  });

  test("the merge's report counts the stray cells dropped", () => {
    const current = STRAY.replace("| 5 | 6 |", "| 5 | 60 |");
    const result = mergePageEdits(STRAY, current, [cellEdit(STRAY, { "1,0": "x" })], {
      parser: mdastParser,
    });
    if (!result.ok) throw new Error("Refused");
    expect(result.text).toBe(
      "| a   | b   |\n| --- | --- |\n| x   | 2   |\n| 3   | 4   |\n| 5   | 60  |\n",
    );
    expect(result.report.strayCellsDropped).toBe(2);
  });
});
