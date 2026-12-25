import { describe, expect, test } from "bun:test";
import type { EditBlock, EditTableCell, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";

/** A new table: a header row, then body rows, each cell's text; no alignment. */
function newTable(rows: string[][]): EditBlock {
  const cells = rows.map((row) =>
    row.map((value): EditTableCell => ({ kind: "new", inline: [{ type: "text", value }] })),
  );
  const align = rows[0]!.map(() => ({ kind: "new" as const, align: null }));
  return {
    kind: "new",
    data: { type: "table", align, rows: cells },
    continues: null,
    children: [],
  };
}

const insert = (parent: string | null, at: number, block: EditBlock): PageEdit => ({
  parent,
  from: at,
  to: at,
  blocks: [block],
});

function written(source: string, edit: PageEdit): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const SMALL = newTable([
  ["Name", "Qty"],
  ["apple", "1"],
]);
const SMALL_TEXT = "| Name  | Qty |\n| ----- | --- |\n| apple | 1   |";

describe("writing a new table", () => {
  test("sizes from 1 by 1 to 5 by 20 read back as the table sent", () => {
    for (const [columns, rows] of [
      [1, 1],
      [2, 3],
      [5, 20],
    ] as const) {
      const cells = Array.from({ length: rows + 1 }, (_, row) =>
        Array.from({ length: columns }, (_, column) =>
          row === 0 ? `h${column}` : `${row}.${column}`,
        ),
      );
      const text = written("intro\n", insert(null, 1, newTable(cells)));
      const table = readDocument(text, mdastParser).blocks[1]!;
      expect(table.data.type === "table" && table.data.rows.length).toBe(rows + 1);
    }
  });

  test("under a paragraph, with a blank line between", () => {
    expect(written("intro\n", insert(null, 1, SMALL))).toBe(`intro\n\n${SMALL_TEXT}\n`);
  });

  test("at the start and at the end of a Page", () => {
    expect(written("", insert(null, 0, SMALL))).toBe(`${SMALL_TEXT}\n`);
    expect(written("# Title\n", insert(null, 1, SMALL))).toBe(`# Title\n\n${SMALL_TEXT}\n`);
  });

  test("between two tables, each standing apart", () => {
    const two = "| a |\n| - |\n\n| b |\n| - |\n";
    expect(written(two, insert(null, 1, SMALL))).toBe(
      `| a |\n| - |\n\n${SMALL_TEXT}\n\n| b |\n| - |\n`,
    );
  });

  test("text right below stays text: a blank line keeps it out of the table", () => {
    // The heading's next line is text; a table there would take it as a row.
    const text = written("# H\ntext\n", { parent: null, from: 0, to: 1, blocks: [SMALL] });
    expect(text).toBe(`${SMALL_TEXT}\n\ntext\n`);
    expect(readDocument(text, mdastParser).blocks.map((block) => block.data.type)).toEqual([
      "table",
      "paragraph",
    ]);
  });

  test("in a list item and in a quote", () => {
    expect(written("- item\n", insert("b0.0", 0, SMALL))).toBe(
      `- item\n\n  ${SMALL_TEXT.replaceAll("\n", "\n  ")}\n`,
    );
    expect(written("> quoted\n", insert("b0", 1, SMALL))).toBe(
      `> quoted\n>\n> ${SMALL_TEXT.replaceAll("\n", "\n> ")}\n`,
    );
  });
});

describe("refusing a new table", () => {
  test("one that keeps a cell or an alignment", () => {
    const keeps = newTable([["a"]]);
    if (keeps.kind !== "new" || keeps.data.type !== "table") throw new Error("Not a table");
    keeps.data.rows[0]![0] = { kind: "keep", row: 0, column: 0 };
    const result = applyPageEdits("intro\n", [insert(null, 1, keeps)], { parser: mdastParser });
    expect(result.ok ? [] : result.refused.map((refusal) => refusal.reason)).toEqual(["malformed"]);
  });
});
