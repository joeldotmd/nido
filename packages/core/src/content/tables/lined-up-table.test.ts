import { expect, test } from "bun:test";
import { linedUpLines, type TableCells } from "./lined-up-table.js";

// Each expected table is how a formatter that lines up Markdown tables writes the same cells,
// read once from its output.
const CASES: [string, TableCells, string][] = [
  [
    "each alignment",
    {
      align: ["left", "right", "center", null],
      rows: [
        ["Name", "Qty", "Note", "Plain"],
        ["apple", "1", "x", "a"],
        ["a much longer name", "1000", "centered text", "bb"],
      ],
    },
    `| Name               |  Qty |     Note      | Plain |
| :----------------- | ---: | :-----------: | ----- |
| apple              |    1 |       x       | a     |
| a much longer name | 1000 | centered text | bb    |`,
  ],
  [
    "columns narrower than 3",
    {
      align: ["center", "right", "left"],
      rows: [
        ["a", "b", "c"],
        ["1", "2", "3"],
      ],
    },
    `|  a  |   b | c   |
| :-: | --: | :-- |
|  1  |   2 | 3   |`,
  ],
  [
    "wide characters, emoji, a joined emoji and an accent typed as a mark",
    {
      align: [null, null],
      rows: [
        ["名前", "Qty"],
        ["日本語のテキスト", "1"],
        ["😀 ok", "2"],
        ["é é", "3"],
        ["👨‍👩‍👧 fam", "4"],
      ],
    },
    `| 名前             | Qty |
| ---------------- | --- |
| 日本語のテキスト | 1   |
| 😀 ok            | 2   |
| é é              | 3   |
| 👨‍👩‍👧 fam           | 4   |`,
  ],
  [
    "empty cells",
    {
      align: [null, null],
      rows: [
        ["", ""],
        ["", ""],
      ],
    },
    `|     |     |
| --- | --- |
|     |     |`,
  ],
  [
    "`\\|` counts as 2",
    {
      align: [null, null],
      rows: [
        ["a", "b"],
        ["x \\| y", "`c \\| d`"],
      ],
    },
    `| a      | b        |
| ------ | -------- |
| x \\| y | \`c \\| d\` |`,
  ],
  [
    "a short row stays short",
    { align: [null, null, null], rows: [["a", "b", "c"], ["1"], ["1", "2", "3"]] },
    `| a   | b   | c   |
| --- | --- | --- |
| 1   |
| 1   | 2   | 3   |`,
  ],
  [
    "a centered cell's odd space goes on the right",
    { align: ["center"], rows: [["abcdef"], ["ab"], ["abc"]] },
    `| abcdef |
| :----: |
|   ab   |
|  abc   |`,
  ],
  [
    "a header only",
    { align: [null], rows: [["a"]] },
    `| a   |
| --- |`,
  ],
];

test.each(CASES)("%s", (_, cells, expected) => {
  expect(linedUpLines(cells).join("\n")).toBe(expected);
});
