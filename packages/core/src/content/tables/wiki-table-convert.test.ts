import { describe, expect, test } from "bun:test";
import type { EditTableCell, PageBlock, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";

/** The table at `key`, as the Page document has it. */
function tableAt(source: string, key: string): PageBlock {
  const block = readDocument(source, mdastParser).byKey.get(key);
  if (block?.data.type !== "table") throw new Error(`No table at ${key}`);
  return block;
}

/** Changes are keyed by `row,column`, and new rows go after the kept ones. */
function tableEdit(
  source: string,
  key: string,
  changed: Record<string, string> = {},
  added: string[][] = [],
): PageEdit {
  const table = tableAt(source, key);
  if (table.data.type !== "table") throw new Error("Not a table");
  const cell = (value: string): EditTableCell => ({
    kind: "new",
    inline: value === "" ? [] : [{ type: "text", value }],
  });
  const rows = [
    ...table.data.rows.map((row, rowIndex) =>
      row.map((_, column): EditTableCell => {
        const value = changed[`${rowIndex},${column}`];
        return value === undefined ? { kind: "keep", row: rowIndex, column } : cell(value);
      }),
    ),
    ...added.map((row) => row.map(cell)),
  ];
  const align = table.data.align.map((_, column) => ({ kind: "keep" as const, column }));
  const parts = key.split(".");
  const at = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  return {
    parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
    from: at,
    to: at + 1,
    blocks: [{ kind: "new", data: { type: "table", align, rows }, continues: key, children: [] }],
  };
}

function written(source: string, edit: PageEdit, tableColumnPadding?: boolean): string {
  const result = applyPageEdits(source, [edit], { parser: mdastParser, tableColumnPadding });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const WIKI = [
  "{|{{prettytable|notwide=1}}",
  "!Level!!Points",
  "|-",
  "|140||[[Home|Start]]",
  "|-",
  "|141||{{note|a||b}}",
  "|}",
  "",
].join("\n");

describe("an old wiki table's first edit", () => {
  test("it can be edited", () => {
    expect(tableAt(WIKI, "b0").data).toMatchObject({ editable: true });
  });

  test("writes it as a Markdown table, lined up, each cell as written with its `|` escaped", () => {
    expect(written(WIKI, tableEdit(WIKI, "b0", { "1,0": "150" }))).toBe(
      [
        "| Level | Points           |",
        "| ----- | ---------------- |",
        "| 150   | [[Home\\|Start]]  |",
        "| 141   | {{note\\|a\\|\\|b}} |",
        "",
      ].join("\n"),
    );
  });

  test("drops the style line, centers every column for `text center=1`, and gives a table without `!` row an empty header", () => {
    const centered = "{|{{prettytable|notwide=1|text center=1}}\n!a!!b\n|-\n|1||2\n|}\n";
    expect(written(centered, tableEdit(centered, "b0"))).toBe(
      "|  a  |  b  |\n| :-: | :-: |\n|  1  |  2  |\n",
    );
    const headless = "{|\n|a||b\n|-\n|c||d\n|}\n";
    expect(written(headless, tableEdit(headless, "b0"))).toBe(
      "|     |     |\n| --- | --- |\n| a   | b   |\n| c   | d   |\n",
    );
  });

  test("is lined up with Column padding off too: there's no spacing to keep", () => {
    expect(written(WIKI, tableEdit(WIKI, "b0", { "1,0": "150" }), false)).toBe(
      written(WIKI, tableEdit(WIKI, "b0", { "1,0": "150" })),
    );
  });

  test("takes rows added in the same edit", () => {
    const small = "{|\n!a!!b\n|-\n|1||2\n|}\n";
    expect(written(small, tableEdit(small, "b0", {}, [["3", "4"]]))).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |\n",
    );
  });

  test("puts a blank line between the table and text right above or below it", () => {
    const touching = "Text.\n{|\n!a\n|-\n|1\n|}\nAfter.\n";
    expect(written(touching, tableEdit(touching, "b1"))).toBe(
      "Text.\n\n| a   |\n| --- |\n| 1   |\n\nAfter.\n",
    );
    const apart = "Text.\n\n{|\n!a\n|-\n|1\n|}\n\nAfter.\n";
    expect(written(apart, tableEdit(apart, "b1"))).toBe(
      "Text.\n\n| a   |\n| --- |\n| 1   |\n\nAfter.\n",
    );
  });

  test("in a quote, in a list item, and with Windows line endings", () => {
    const quoted = "> Text.\n> {|\n> !a\n> |-\n> |1\n> |}\n> After.\n";
    expect(written(quoted, tableEdit(quoted, "b0.1"))).toBe(
      "> Text.\n>\n> | a   |\n> | --- |\n> | 1   |\n>\n> After.\n",
    );
    const listed = "- item\n\n  {|\n  !Class||Primary\n  |-\n  !Warrior\n  |STR\n  |}\n";
    expect(written(listed, tableEdit(listed, "b0.0.0"))).toBe(
      "- item\n\n  | Class   | Primary |\n  | ------- | ------- |\n  | Warrior | STR     |\n",
    );
    const windows = "{|\r\n!a\r\n|-\r\n|1\r\n|}\r\n";
    expect(written(windows, tableEdit(windows, "b0"))).toBe("| a   |\r\n| --- |\r\n| 1   |\r\n");
  });

  test("a table that starts a list item gets no blank line above: the marker starts a block", () => {
    const item = "Intro\n- {|\n  !a!!b\n  |-\n  |1||2\n  |}\n";
    expect(written(item, tableEdit(item, "b1.0.0"))).toBe(
      "Intro\n- | a   | b   |\n  | --- | --- |\n  | 1   | 2   |\n",
    );
    const second = "- one\n- {|\n  !a!!b\n  |-\n  |1||2\n  |}\n";
    expect(written(second, tableEdit(second, "b0.1.0"))).toBe(
      "- one\n- | a   | b   |\n  | --- | --- |\n  | 1   | 2   |\n",
    );
    const numbered = "Intro\n1. {|\n   !a!!b\n   |-\n   |1||2\n   |}\n";
    expect(written(numbered, tableEdit(numbered, "b1.0.0"))).toBe(
      "Intro\n1. | a   | b   |\n   | --- | --- |\n   | 1   | 2   |\n",
    );
    const quoted = "> Intro\n> - {|\n>   !a!!b\n>   |-\n>   |1||2\n>   |}\n";
    expect(written(quoted, tableEdit(quoted, "b0.1.0.0"))).toBe(
      "> Intro\n> - | a   | b   |\n>   | --- | --- |\n>   | 1   | 2   |\n",
    );
  });

  test("converts only the table edited", () => {
    const two = `${WIKI}\n${WIKI}`;
    const text = written(two, tableEdit(two, "b1", { "1,0": "150" }));
    expect(text.startsWith(WIKI)).toBe(true);
    expect(text.slice(WIKI.length)).toStartWith("\n| Level |");
  });
});
