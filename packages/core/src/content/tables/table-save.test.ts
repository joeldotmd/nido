import { describe, expect, test } from "bun:test";
import type { EditInline, EditTableCell, PageBlock, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits, type PageEditResult } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import { mergePageEdits } from "../page-merge/merge-page-edits.js";

const text = (value: string): EditInline => ({ type: "text", value });

/** The table at `key` in `source`. */
function tableAt(source: string, key: string): PageBlock {
  const block = readDocument(source, mdastParser).byKey.get(key);
  if (block?.data.type !== "table") throw new Error(`No table at ${key}`);
  return block;
}

/**
 * An edit that sends the table at `key` back with every cell kept, except the cells in `changed`,
 * keyed "row,column", which are new.
 */
function cellEdit(source: string, key: string, changed: Record<string, EditInline[]>): PageEdit {
  const table = tableAt(source, key);
  if (table.data.type !== "table") throw new Error("Not a table");
  const rows = table.data.rows.map((row, rowIndex) =>
    row.map((_, column): EditTableCell => {
      const inline = changed[`${rowIndex},${column}`];
      return inline ? { kind: "new", inline } : { kind: "keep", row: rowIndex, column };
    }),
  );
  const align = table.data.align.map((_, column) => ({ kind: "keep" as const, column }));
  const parts = key.split(".");
  const index = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  const parent = parts.length === 1 ? null : parts.slice(0, -1).join(".");
  return {
    parent,
    from: index,
    to: index + 1,
    blocks: [{ kind: "new", data: { type: "table", align, rows }, continues: key, children: [] }],
  };
}

const apply = (source: string, ...edits: PageEdit[]): PageEditResult =>
  applyPageEdits(source, edits, { parser: mdastParser });

function written(source: string, ...edits: PageEdit[]): string {
  const result = apply(source, ...edits);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const LINED = `| Name  | Qty |
| ----- | --- |
| apple | 1   |
| pear  | 22  |
`;

describe("saving a changed cell", () => {
  test("a table without outer pipes whose lines stand further in is lined up at its container's front", () => {
    const source = "  c68    | k69\n:------: | :-----\n  c70    | c71\n";
    expect(written(source, cellEdit(source, "b0", { "1,1": [text("x")] }))).toBe(
      "| c68 | k69 |\n| :-: | :-- |\n| c70 | x   |\n",
    );
    const listed = "- item\n\n    c68 | k69\n  ------ | ---\n    c70 | c71\n";
    expect(written(listed, cellEdit(listed, "b0.0.0", { "1,1": [text("x")] }))).toBe(
      "- item\n\n  | c68 | k69 |\n  | --- | --- |\n  | c70 | x   |\n",
    );
  });

  test("a shorter and a longer cell: the table is lined up again", () => {
    expect(written(LINED, cellEdit(LINED, "b0", { "1,0": [text("fig")] }))).toBe(`| Name | Qty |
| ---- | --- |
| fig  | 1   |
| pear | 22  |
`);
    expect(written(LINED, cellEdit(LINED, "b0", { "2,1": [text("12345")] })))
      .toBe(`| Name  | Qty   |
| ----- | ----- |
| apple | 1     |
| pear  | 12345 |
`);
  });

  test("a right-aligned and a centered column fill their cells on their side", () => {
    const source = "| a | b |\n| --: | :-: |\n| 1 | 2 |\n";
    expect(
      written(source, cellEdit(source, "b0", { "1,0": [text("long")], "1,1": [text("wider")] })),
    ).toBe(`|    a |   b   |
| ---: | :---: |
| long | wider |
`);
  });

  test("a table that wasn't lined up is lined up whole, every kept cell's text the same", () => {
    const source = "intro\n\n|Name|Qty|\n|:-|-:|\n|  **apple**  |1|\n| *pear* | `a \\| b` |\n";
    expect(written(source, cellEdit(source, "b1", { "1,1": [text("3")] }))).toBe(
      "intro\n\n| Name      |      Qty |\n| :-------- | -------: |\n| **apple** |        3 |\n| *pear*    | `a \\| b` |\n",
    );
  });

  test("a table without outer pipes gets them", () => {
    const source = "a | b\n--- | ---\n1 | 2\n";
    expect(written(source, cellEdit(source, "b0", { "1,0": [text("x")] }))).toBe(
      "| a   | b   |\n| --- | --- |\n| x   | 2   |\n",
    );
  });

  test("a short row stays short", () => {
    const source = "| a | b | c |\n|---|---|---|\n| 1 |\n";
    expect(written(source, cellEdit(source, "b0", { "0,0": [text("A")] }))).toBe(
      "| A   | b   | c   |\n| --- | --- | --- |\n| 1   |\n",
    );
  });

  test("an empty cell filled, and a cell emptied", () => {
    const source = "| a | b |\n|---|---|\n|  | 2 |\n";
    expect(written(source, cellEdit(source, "b0", { "1,0": [text("one")], "1,1": [] }))).toBe(
      "| a   | b   |\n| --- | --- |\n| one |     |\n",
    );
  });

  test("new text has every `|` escaped, in code too, and a wiki link stays as written", () => {
    const source = "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n";
    const link: EditInline = {
      type: "link",
      href: "https://example.com",
      title: null,
      children: [text("site")],
    };
    const edits = cellEdit(source, "b0", {
      "1,0": [text("x | y")],
      "1,1": [{ type: "code", value: "c | d" }, text(" "), link],
      "1,2": [{ type: "wiki-link", source: "[[Plan\\|the plan]]" }],
    });
    expect(written(source, edits)).toBe(
      "| a      | b                                    | c                  |\n" +
        "| ------ | ------------------------------------ | ------------------ |\n" +
        "| x \\| y | `c \\| d` [site](https://example.com) | [[Plan\\|the plan]] |\n",
    );
  });

  test("a table nobody changed in the save isn't touched", () => {
    const source = "|a|b|\n|-|-|\n|1|2|\n\n|c|d|\n|-|-|\n|3|4|\n";
    expect(written(source, cellEdit(source, "b1", { "1,0": [text("x")] }))).toBe(
      "|a|b|\n|-|-|\n|1|2|\n\n| c   | d   |\n| --- | --- |\n| x   | 4   |\n",
    );
  });

  test("in a list item and in a quote, each line keeps its front and line ending", () => {
    const inItem = "- item\n\n  |a|b|\n  |-|-|\n  |1|2|\n\n- next\n";
    expect(written(inItem, cellEdit(inItem, "b0.0.0", { "1,1": [text("two")] }))).toBe(
      "- item\n\n  | a   | b   |\n  | --- | --- |\n  | 1   | two |\n\n- next\n",
    );
    const inQuote = "> |a|b|\r\n>|-|-|\r\n>  |1|2|\r\n";
    expect(written(inQuote, cellEdit(inQuote, "b0.0", { "1,0": [text("one")] }))).toBe(
      "> | a   | b   |\r\n>| --- | --- |\r\n>  | one | 2   |\r\n",
    );
  });

  test("a table with a block ID keeps it", () => {
    const id = "<!-- nido:block-id=0192f0c8-7b1a-7c3e-9d2f-0123456789ab -->";
    const source = `${id}\n|a|\n|-|\n|1|\n`;
    expect(written(source, cellEdit(source, "b0", { "1,0": [text("x")] }))).toBe(
      `${id}\n| a   |\n| --- |\n| x   |\n`,
    );
  });

  test("spaces at a new cell's start are kept, written as a paragraph writes them", () => {
    const source = "| a |\n|---|\n| 1 |\n";
    expect(written(source, cellEdit(source, "b0", { "1,0": [text("  padded")] }))).toBe(
      "| a             |\n| ------------- |\n| &#x20; padded |\n",
    );
  });
});

describe("line breaks in a cell", () => {
  const br = { type: "break" } as const;

  test("a new break is written `<br>`, with no spaces before it", () => {
    const source = "| a |\n|---|\n| 1 |\n";
    expect(
      written(source, cellEdit(source, "b0", { "1,0": [text("one  "), br, text("two")] })),
    ).toBe("| a          |\n| ---------- |\n| one<br>two |\n");
  });

  test("two breaks in a row, and breaks at a cell's start and end", () => {
    const source = "| a |\n|---|\n| 1 |\n";
    expect(written(source, cellEdit(source, "b0", { "1,0": [br, text("x"), br, br] }))).toBe(
      "| a             |\n| ------------- |\n| <br>x<br><br> |\n",
    );
  });

  test("a break inside bold is written there", () => {
    const source = "| a |\n|---|\n| 1 |\n";
    const bold: EditInline = { type: "strong", children: [text("x"), br, text("y")] };
    expect(written(source, cellEdit(source, "b0", { "1,0": [bold] }))).toBe(
      "| a          |\n| ---------- |\n| **x<br>y** |\n",
    );
  });

  test("a kept cell keeps the form its break was written in", () => {
    const source = "| a | b |\n|---|---|\n| x<br/>y | 2 |\n";
    expect(written(source, cellEdit(source, "b0", { "1,1": [text("3")] }))).toBe(
      "| a       | b   |\n| ------- | --- |\n| x<br/>y | 3   |\n",
    );
  });
});

describe("refusing a table edit", () => {
  const reasons = (source: string, edit: PageEdit) => {
    const result = apply(source, edit);
    return result.ok ? [] : result.refused.map((refusal) => refusal.reason);
  };

  test("a line ending in a cell's text, which no row can hold", () => {
    const source = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    expect(reasons(source, cellEdit(source, "b0", { "1,0": [text("x\ny")] }))).toEqual([
      "malformed",
    ]);
  });

  test("two cells swapped in one row only: a column's cells come from one start column", () => {
    const source = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    const moved = cellEdit(source, "b0", {});
    const data = moved.blocks[0]!.kind === "new" ? moved.blocks[0]!.data : null;
    if (data?.type !== "table") throw new Error("Not a table");
    data.rows[1] = [data.rows[1]![1]!, data.rows[1]![0]!];
    expect(reasons(source, moved)).toEqual(["malformed"]);
  });

  test("a kept cell that isn't in the start table", () => {
    const source = "| a |\n|---|\n| 1 |\n";
    const missing = cellEdit(source, "b0", {});
    const data = missing.blocks[0]!.kind === "new" ? missing.blocks[0]!.data : null;
    if (data?.type !== "table") throw new Error("Not a table");
    data.rows[1]![0] = { kind: "keep", row: 5, column: 0 };
    expect(reasons(source, missing)).toEqual(["malformed"]);
  });
});

describe("a table changed elsewhere", () => {
  const merge = (start: string, current: string, edit: PageEdit) => {
    const result = mergePageEdits(start, current, [edit], { parser: mdastParser });
    if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
    return result;
  };

  test("a table whose spacing alone changed elsewhere takes my edit", () => {
    const start = "|a|b|\n|-|-|\n|1|2|\n";
    const current = "| a | b |\n| --- | --- |\n| 1 | 2 |\n";
    const result = merge(start, current, cellEdit(start, "b0", { "1,1": [text("two")] }));
    expect(result.text).toBe("| a   | b   |\n| --- | --- |\n| 1   | two |\n");
    expect(result.report.keptBoth).toEqual([]);
  });

  test("another cell of the row changed elsewhere: both apply in one table", () => {
    const start = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    const current = "| a | b |\n|---|---|\n| one | 2 |\n";
    const result = merge(start, current, cellEdit(start, "b0", { "1,1": [text("two")] }));
    expect(result.text).toBe("| a   | b   |\n| --- | --- |\n| one | two |\n");
    expect(result.report.keptBoth).toEqual([]);
  });

  test("columns changed elsewhere: both tables stay, mine right after theirs", () => {
    const start = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    const current = "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n";
    const result = merge(start, current, cellEdit(start, "b0", { "1,1": [text("two")] }));
    expect(result.text).toBe(
      "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n\n| a   | b   |\n| --- | --- |\n| 1   | two |\n",
    );
    expect(result.report.keptBoth).toHaveLength(1);
  });
});
