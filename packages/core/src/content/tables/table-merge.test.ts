import { describe, expect, test } from "bun:test";
import type { EditTableAlign, EditTableCell, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readDocument } from "../page-edit/start-document.js";
import { NIDO_MARKDOWN_STYLE } from "../page-edit/markdown-style.js";
import { mergePageEdits, type PageMergeResult } from "../page-merge/merge-page-edits.js";
import { mergeTable } from "./table-merge.js";

/** Numeric rows refer to the original table, with the header at zero. */
type Row = number | string[] | { keep: number; change: Record<number, string> };

const cell = (value: string): EditTableCell => ({ kind: "new", inline: [{ type: "text", value }] });

/**
 * Column indices refer to the original table. Null adds a column, and leaving `columns` out keeps
 * them as they were.
 */
function tableEdit(
  source: string,
  key: string,
  rows: Row[],
  columns?: (number | null)[],
  align?: EditTableAlign[],
): PageEdit {
  const table = readDocument(source, mdastParser).byKey.get(key);
  if (table?.data.type !== "table") throw new Error(`No table at ${key}`);
  const start = table.data.rows;
  const origins = columns ?? table.data.align.map((_, column) => column);
  const cells = rows.map((row): EditTableCell[] => {
    if (Array.isArray(row)) return row.map(cell);
    const index = typeof row === "number" ? row : row.keep;
    const change = typeof row === "number" ? {} : row.change;
    const kept = origins.map((origin, column): EditTableCell | null => {
      if (change[column] !== undefined) return cell(change[column]!);
      if (origin === null) return cell("");
      return origin < start[index]!.length ? { kind: "keep", row: index, column: origin } : null;
    });
    while (kept.length > 1 && kept[kept.length - 1] === null) kept.pop();
    return kept.map((one) => one ?? cell(""));
  });
  const parts = key.split(".");
  const index = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  return {
    parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
    from: index,
    to: index + 1,
    blocks: [
      {
        kind: "new",
        data: {
          type: "table",
          align:
            align ??
            origins.map((origin): EditTableAlign =>
              origin === null ? { kind: "new", align: null } : { kind: "keep", column: origin },
            ),
          rows: cells,
        },
        continues: key,
        children: [],
      },
    ],
  };
}

function merge(
  start: string,
  current: string,
  edit: PageEdit,
  maxChanges?: number,
  tableColumnPadding?: boolean,
): Extract<PageMergeResult, { ok: true }> {
  const result = mergePageEdits(start, current, [edit], {
    parser: mdastParser,
    maxChanges,
    tableColumnPadding,
  });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result;
}

const START = `| Fruit | Qty | Note  |
| ----- | --- | ----- |
| apple | 1   | red   |
| pear  | 2   | green |
| plum  | 3   | dark  |
`;

/** The start table with one line replaced, by its index (the header being 0, then the line). */
const withLine = (index: number, line: string | null) => {
  const lines = START.split("\n");
  if (line === null) lines.splice(index, 1);
  else lines[index] = line;
  return lines.join("\n");
};

describe("a table changed on both sides, row by row", () => {
  test("I changed a cell, that row is the same elsewhere: my edit applies", () => {
    const current = withLine(4, "| plum  | 30  | dark  |");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note  |
| ----- | --- | ----- |
| apple | 10  | red   |
| pear  | 2   | green |
| plum  | 30  | dark  |
`);
    expect(result.report.keptBoth).toEqual([]);
    expect(result.report.tableRows).toEqual([]);
  });

  test("another cell of the same row changed elsewhere: both apply", () => {
    const current = withLine(2, "| apple | 1   | crimson |");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]),
    );
    expect(result.text).toContain("| apple | 10  | crimson |");
    expect(result.report.tableRows).toEqual([]);
  });

  test("the same cell changed elsewhere in other words: one merged cell", () => {
    const start = "| a | b |\n|---|---|\n| big red apple | 1 |\n";
    const current = "| a | b |\n|---|---|\n| big red apple pie | 1 |\n";
    const result = merge(
      start,
      current,
      tableEdit(start, "b0", [0, { keep: 1, change: { 0: "small red apple" } }]),
    );
    expect(result.text).toContain("| small red apple pie | 1   |");
    expect(result.report.tableRows).toEqual([]);
  });

  test("the same words changed on both sides: both rows stay, theirs first, and are reported", () => {
    const current = withLine(2, "| apple | 5   | red   |");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note  |
| ----- | --- | ----- |
| apple | 5   | red   |
| apple | 10  | red   |
| pear  | 2   | green |
| plum  | 3   | dark  |
`);
    expect(result.report.keptBoth).toEqual([]);
    expect(result.report.tableRows).toEqual([
      { table: "b0", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
  });

  test("two rows next to each other, the same words on both sides: each kept beside its own", () => {
    const current = withLine(3, "| pear  | 20  | green |").replace(
      "| plum  | 3   | dark  |",
      "| plum  | 30  | dark  |",
    );
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [
        0,
        1,
        { keep: 2, change: { 1: "200" } },
        { keep: 3, change: { 1: "300" } },
      ]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note  |
| ----- | --- | ----- |
| apple | 1   | red   |
| pear  | 20  | green |
| pear  | 200 | green |
| plum  | 30  | dark  |
| plum  | 300 | dark  |
`);
    expect(result.report.tableRows).toEqual([
      {
        table: "b0",
        rows: [
          { kind: "kept-both", theirs: 2, mine: 3 },
          { kind: "kept-both", theirs: 4, mine: 5 },
        ],
      },
    ]);
  });

  test("one neighbor row surely theirs, the next not: both kept quietly, in my order", () => {
    const start = `| Name | Plan     | Day      |
| ---- | -------- | -------- |
| Anna | budget   | Monday   |
| Ben  | review   | Tuesday  |
`;
    const current = `| Name | Plan     | Day      |
| ---- | -------- | -------- |
| Lunch moved | bring water | - |
| Ben  | review   | Friday   |
`;
    const result = merge(
      start,
      current,
      tableEdit(start, "b0", [
        0,
        { keep: 1, change: { 2: "Thursday" } },
        { keep: 2, change: { 2: "Sunday" } },
      ]),
    );
    expect(result.text.indexOf("Thursday")).toBeLessThan(result.text.indexOf("Sunday"));
    expect(result.report.tableRows[0]!.rows.every((row) => row.kind === "kept")).toBe(true);
  });

  test("pairs both versions of the edited row when another row is inserted above it", () => {
    const lines = START.split("\n");
    lines.splice(2, 1, "| fig   | 9   | sweet |", "| apple | 5   | red   |");
    const current = lines.join("\n");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note  |
| ----- | --- | ----- |
| fig   | 9   | sweet |
| apple | 5   | red   |
| apple | 10  | red   |
| pear  | 2   | green |
| plum  | 3   | dark  |
`);
    expect(result.report.tableRows).toEqual([
      { table: "b0", rows: [{ kind: "kept-both", theirs: 2, mine: 3 }] },
    ]);
  });

  test("a row gone and another come next to mine: mine kept quietly, no row named", () => {
    const start = `| Name | Topic  | Day     |
| ---- | ------ | ------- |
| Anna | budget | Monday  |
| Ben  | budget | Tuesday |
`;
    const current = `| Name | Topic  | Day     |
| ---- | ------ | ------- |
| Ben  | budget | Friday  |
| Cara | budget | Tuesday |
`;
    const result = merge(
      start,
      current,
      tableEdit(start, "b0", [0, 1, { keep: 2, change: { 1: "new budget" } }]),
    );
    expect(result.text).toBe(`| Name | Topic      | Day     |
| ---- | ---------- | ------- |
| Ben  | budget     | Friday  |
| Cara | budget     | Tuesday |
| Ben  | new budget | Tuesday |
`);
    expect(result.report.tableRows).toEqual([{ table: "b0", rows: [{ kind: "kept", row: 3 }] }]);
  });

  test("I changed a row that's gone elsewhere: mine stays where it was, and is reported", () => {
    const current = withLine(3, null);
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, 1, { keep: 2, change: { 2: "yellow" } }, 3]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note   |
| ----- | --- | ------ |
| apple | 1   | red    |
| pear  | 2   | yellow |
| plum  | 3   | dark   |
`);
    expect(result.report.tableRows).toEqual([{ table: "b0", rows: [{ kind: "kept", row: 2 }] }]);
  });

  test("a row gone elsewhere that I only kept stays gone", () => {
    const current = withLine(3, null);
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]),
    );
    expect(result.text).not.toContain("pear");
    expect(result.text).toContain("| apple | 10  | red  |");
  });

  test("I deleted a row that changed elsewhere: theirs stays, and is reported", () => {
    const current = withLine(3, "| pear  | 2   | ripe  |");
    const result = merge(START, current, tableEdit(START, "b0", [0, 1, 3]));
    expect(result.text).toContain("| pear  | 2   | ripe |");
    expect(result.report.tableRows).toEqual([
      { table: "b0", rows: [{ kind: "kept-against-delete", row: 2 }] },
    ]);
  });

  test("rows added, deleted and moved here while rows changed elsewhere: both apply", () => {
    const current = withLine(4, "| plum  | 3   | purple |");
    const added = merge(START, current, tableEdit(START, "b0", [0, 1, ["fig", "4", "soft"], 2, 3]));
    expect(added.text).toBe(`| Fruit | Qty | Note   |
| ----- | --- | ------ |
| apple | 1   | red    |
| fig   | 4   | soft   |
| pear  | 2   | green  |
| plum  | 3   | purple |
`);
    const deleted = merge(START, current, tableEdit(START, "b0", [0, 2, 3]));
    expect(deleted.text).not.toContain("apple");
    expect(deleted.text).toContain("purple");
    const moved = merge(START, current, tableEdit(START, "b0", [0, 3, 1, 2]));
    expect(moved.text).toBe(`| Fruit | Qty | Note   |
| ----- | --- | ------ |
| plum  | 3   | purple |
| apple | 1   | red    |
| pear  | 2   | green  |
`);
  });

  test("rows added in one place on both sides: theirs first, then mine", () => {
    const current = START.replace("| pear ", "| kiwi  | 5   | fuzzy |\n| pear ");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, 1, ["fig", "4", "soft"], 2, 3]),
    );
    expect(result.text).toContain(
      "| apple | 1   | red   |\n| kiwi  | 5   | fuzzy |\n| fig   | 4   | soft  |\n| pear ",
    );
  });

  test("rows moved elsewhere while I changed a cell: both apply", () => {
    const current = `| Fruit | Qty | Note  |
| ----- | --- | ----- |
| plum  | 3   | dark  |
| apple | 1   | red   |
| pear  | 2   | green |
`;
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, 1, { keep: 2, change: { 1: "20" } }, 3]),
    );
    expect(result.text).toBe(`| Fruit | Qty | Note  |
| ----- | --- | ----- |
| plum  | 3   | dark  |
| apple | 1   | red   |
| pear  | 20  | green |
`);
  });

  test("two identical rows: the one I changed is merged, the other kept", () => {
    const start = "| a | b |\n|---|---|\n| x | 1 |\n| x | 1 |\n| y | 2 |\n";
    const current = "| a | b |\n|---|---|\n| x | 1 |\n| x | 1 |\n| y | 20 |\n";
    const result = merge(
      start,
      current,
      tableEdit(start, "b0", [0, 1, { keep: 2, change: { 0: "z" } }, 3]),
    );
    expect(result.text).toBe(
      "| a   | b   |\n| --- | --- |\n| x   | 1   |\n| z   | 1   |\n| y   | 20  |\n",
    );
  });

  test("I changed columns while only cells changed elsewhere: both apply, their cells kept", () => {
    const current = withLine(3, "| pear  | 2   | ripe  |");
    // The Note column moved first and a new column added at the end.
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [{ keep: 0, change: { 3: "Price" } }, 1, 2, 3], [2, 0, 1, null]),
    );
    expect(result.text).toBe(`| Note | Fruit | Qty | Price |
| ---- | ----- | --- | ----- |
| red  | apple | 1   |       |
| ripe | pear  | 2   |       |
| dark | plum  | 3   |       |
`);
  });

  test("an alignment changed on one side applies with the other side's cells", () => {
    const current = withLine(1, "| ----- | --: | ----- |").replace("| plum  | 3 ", "| plum  | 9 ");
    const result = merge(
      START,
      current,
      tableEdit(START, "b0", [0, { keep: 1, change: { 2: "rosy" } }, 2, 3]),
    );
    expect(result.text).toContain("| ----- | --: | ----- |");
    expect(result.text).toContain("| apple |   1 | rosy  |");
    expect(result.text).toContain("|   9 |");
  });
});

describe("a merged table with column padding on and off", () => {
  const start = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n";
  const current = "| a | b |\n|---|---|\n| 1 | 2 |\n|  3  | four |\n";
  const edit = () => tableEdit(start, "b0", [0, { keep: 1, change: { 1: "two" } }, 2]);

  test("on: both rows apply, and the whole table is lined up", () => {
    expect(merge(start, current, edit()).text).toBe(
      "| a   | b    |\n| --- | ---- |\n| 1   | two  |\n| 3   | four |\n",
    );
  });

  test("off: both rows apply, and their row keeps the spaces it has in the file", () => {
    expect(merge(start, current, edit(), undefined, false).text).toBe(
      "| a | b |\n|---|---|\n| 1 | two |\n|  3  | four |\n",
    );
  });

  test("off: rows kept twice, gone elsewhere or deleted here", () => {
    const clash = "| a | b |\n|---|---|\n| 1 | 5 |\n| 3 | 4 |\n";
    const both = merge(start, clash, edit(), undefined, false);
    expect(both.text).toBe("| a | b |\n|---|---|\n| 1 | 5 |\n| 1 | two |\n| 3 | 4 |\n");
    expect(both.report.tableRows).toEqual([
      { table: "b0", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
    const gone = "| a | b |\n|---|---|\n| 3  | 4 |\n";
    expect(merge(start, gone, edit(), undefined, false).text).toBe(
      "| a | b |\n|---|---|\n| 1 | two |\n| 3  | 4 |\n",
    );
    const changed = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 44 |\n";
    const deleted = merge(start, changed, tableEdit(start, "b0", [0, 1]), undefined, false);
    expect(deleted.text).toBe(changed);
    expect(deleted.report.tableRows).toEqual([
      { table: "b0", rows: [{ kind: "kept-against-delete", row: 2 }] },
    ]);
  });
});

describe("a column added here while rows changed elsewhere", () => {
  const addColumn = () =>
    tableEdit(START, "b0", [{ keep: 0, change: { 3: "Price" } }, 1, 2, 3], [0, 1, 2, null]);

  test("a row deleted elsewhere stays deleted", () => {
    const result = merge(START, withLine(3, null), addColumn());
    expect(result.text).toBe(`| Fruit | Qty | Note | Price |
| ----- | --- | ---- | ----- |
| apple | 1   | red  |       |
| plum  | 3   | dark |       |
`);
    expect(result.report.tableRows).toEqual([]);
  });

  test("two neighboring rows changed elsewhere are theirs, once", () => {
    const current = withLine(3, "| pear  | 20  | green |").replace(
      "| plum  | 3   | dark  |",
      "| plum  | 30  | dark  |",
    );
    const result = merge(START, current, addColumn());
    expect(result.text).toBe(`| Fruit | Qty | Note  | Price |
| ----- | --- | ----- | ----- |
| apple | 1   | red   |       |
| pear  | 20  | green |       |
| plum  | 30  | dark  |       |
`);
    expect(result.report.tableRows).toEqual([]);
  });
});

describe("rows written out as mine, one-column tables, and what else stays", () => {
  const S1 = "| a | b |\n|---|---|\n| *em* and __strong__ | 1 |\n| note[^1] and [ref][r] | 2 |\n";

  test("a row written out as mine copies its kept cells exactly", () => {
    const both = merge(
      S1,
      S1.replace("| 1 |", "| 5 |"),
      tableEdit(S1, "b0", [0, { keep: 1, change: { 1: "9" } }, 2]),
    );
    expect(both.text).toContain("| *em* and __strong__   | 5   |\n| *em* and __strong__   | 9   |");
    const gone = "| a | b |\n|---|---|\n| *em* and __strong__ | 1 |\n";
    const kept = merge(S1, gone, tableEdit(S1, "b0", [0, 1, { keep: 2, change: { 1: "9" } }]));
    expect(kept.text).toContain("| note[^1] and [ref][r] | 9   |");
    expect(kept.report.tableRows).toEqual([{ table: "b0", rows: [{ kind: "kept", row: 2 }] }]);
  });

  test("a one-column table merges a row changed on both sides", () => {
    const one = "| a |\n|---|\n| big red apple |\n| pear |\n";
    const words = merge(
      one,
      one.replace("big red apple", "big red apple pie"),
      tableEdit(one, "b0", [0, ["small red apple"], 2]),
    );
    expect(words.text).toBe(
      "| a                   |\n| ------------------- |\n| small red apple pie |\n| pear                |\n",
    );
    expect(words.report.tableRows).toEqual([]);
    const same = merge(
      one,
      one.replace("big red apple", "fig"),
      tableEdit(one, "b0", [0, ["fig"], 2]),
    );
    expect(same.text).toBe("| a    |\n| ---- |\n| fig  |\n| pear |\n");
  });

  test("a cell filled in elsewhere past the end of my short row stays", () => {
    const short = "| a | b | c |\n|---|---|---|\n| 1 |\n| 2 |\n";
    const result = merge(
      short,
      short.replace("| 1 |", "| 1 | x |"),
      tableEdit(short, "b0", [0, { keep: 1, change: { 0: "one" } }, 2]),
    );
    expect(result.text).toBe("| a   | b   | c   |\n| --- | --- | --- |\n| one | x   |\n| 2   |\n");
  });

  test("the report names the table by its key after my other edits in the save", () => {
    const start = "Top.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n";
    const result = mergePageEdits(
      start,
      start.replace("| 1 | 2 |", "| 1 | 5 |"),
      [
        {
          parent: null,
          from: 0,
          to: 0,
          blocks: [
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ type: "text", value: "Mine." }] },
              continues: null,
              children: [],
            },
          ],
        },
        tableEdit(start, "b1", [0, { keep: 1, change: { 1: "9" } }, 2]),
      ],
      { parser: mdastParser },
    );
    if (!result.ok) throw new Error("Refused");
    expect(result.report.tableRows).toEqual([
      { table: "b2", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
  });

  test("a column I added is empty in a row added elsewhere", () => {
    const two = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    const result = merge(
      two,
      `${two}| 3 | 4 |\n`,
      tableEdit(
        two,
        "b0",
        [
          { keep: 0, change: { 2: "C" } },
          { keep: 1, change: { 2: "x" } },
        ],
        [0, 1, null],
      ),
    );
    expect(result.text).toBe(
      "| a   | b   | C   |\n| --- | --- | --- |\n| 1   | 2   | x   |\n| 3   | 4   |     |\n",
    );
  });
});

describe("tables changed on both sides that stay twice", () => {
  const twice = (current: string, edit: PageEdit) => {
    const result = merge(START, current, edit);
    expect(result.report.keptBoth).toHaveLength(1);
    expect(result.report.tableRows).toEqual([]);
    return result.text;
  };
  const cellChange = () => tableEdit(START, "b0", [0, { keep: 1, change: { 1: "10" } }, 2, 3]);

  test("a column added, removed or moved elsewhere", () => {
    const lines = START.split("\n");
    const added = lines
      .map((line, index) =>
        line === "" ? line : `${line} ${index === 0 ? "X" : index === 1 ? "---" : "x"} |`,
      )
      .join("\n");
    twice(added, cellChange());
    const removed = START.split("\n")
      .map((line) => line.replace(/ [^|]*\|$/u, ""))
      .join("\n");
    twice(removed, cellChange());
  });

  test("the header's text changed elsewhere", () => {
    twice(withLine(0, "| Fruit | Count | Note  |"), cellChange());
  });

  test("alignment changed on both sides", () => {
    const current = withLine(1, "| ----- | --: | ----- |");
    const edit = tableEdit(START, "b0", [0, 1, 2, 3], undefined, [
      { kind: "keep", column: 0 },
      { kind: "new", align: "center" },
      { kind: "keep", column: 2 },
    ]);
    twice(current, edit);
  });

  test("rows moved on both sides", () => {
    const current = `| Fruit | Qty | Note  |
| ----- | --- | ----- |
| pear  | 2   | green |
| apple | 1   | red   |
| plum  | 3   | dark  |
`;
    twice(current, tableEdit(START, "b0", [0, 3, 1, 2]));
  });

  test("rows past the comparison's limit", () => {
    const current = withLine(4, "| plum  | 30  | dark  |").replace("| apple | 1 ", "| apple | 7 ");
    const result = merge(START, current, cellChange(), 1);
    expect(result.report.keptBoth).toHaveLength(1);
  });
});

describe("a merged table in its place", () => {
  test("in a quote, after a paragraph added elsewhere: reported at its key now", () => {
    const start = "Top.\n\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n";
    const current = "New.\n\nTop.\n\n> | a | b |\n> |---|---|\n> | 1 | 5 |\n";
    const result = merge(
      start,
      current,
      tableEdit(start, "b1.0", [0, { keep: 1, change: { 1: "9" } }]),
    );
    expect(result.text).toBe(
      "New.\n\nTop.\n\n> | a   | b   |\n> | --- | --- |\n> | 1   | 5   |\n> | 1   | 9   |\n",
    );
    expect(result.report.tableRows).toEqual([
      { table: "b2.0", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
  });

  test("a 2,000-row table changed on both sides: the rows merge in well under a second", () => {
    const rows = Array.from({ length: 2000 }, (_, index) => `| r${index} | ${index} |`);
    const start = `| a | b |\n|---|---|\n${rows.join("\n")}\n`;
    const current = start.replace("| r1500 | 1500 |", "| r1500 | x |");
    const edit = tableEdit(start, "b0", [
      0,
      { keep: 1, change: { 1: "y" } },
      ...rows.slice(1).map((_, index) => index + 2),
    ]);
    const block = edit.blocks[0]!;
    if (block.kind !== "new" || block.data.type !== "table") throw new Error("Not a table");
    const was = readDocument(start, mdastParser);
    const now = readDocument(current, mdastParser);
    const began = performance.now();
    const merged = mergeTable(
      was.tableParts(was.blocks[0]!)!,
      now.tableParts(now.blocks[0]!)!,
      block.data,
      { parser: mdastParser, style: NIDO_MARKDOWN_STYLE },
    );
    // About 0.1 s here; reading the two texts takes longer than the merge.
    expect(performance.now() - began).toBeLessThan(1000);
    expect(merged?.rows).toEqual([]);
    expect(merged?.data.rows[1]![1]).toEqual(cell("y"));
    expect(merged?.data.rows[1501]![1]).toEqual({ kind: "keep", row: 1501, column: 1 });
    const result = merge(start, current, edit);
    expect(result.text).toContain("| r0    | y    |");
    expect(result.text).toContain("| r1500 | x    |");
    // Reading and writing a 2,000-row table's text takes seconds on a slow machine.
  }, 30_000);
});
