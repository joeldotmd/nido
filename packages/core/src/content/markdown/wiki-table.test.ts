import { describe, expect, test } from "bun:test";
import type { PageBlock, PageInline } from "../content-contract.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import type { ParsedBlock } from "./markdown-parser.js";
import { mdastParser } from "./mdast-parser.js";

const TABLE = [
  "{|{{prettytable|notwide=1}}",
  "!Level!!Points!!Total",
  "|-",
  "|140||3||3",
  "|-",
  "|141||3||6",
  "|}",
  "",
].join("\n");

function tables(source: string): PageBlock[] {
  const found: PageBlock[] = [];
  const visit = (blocks: PageBlock[]) =>
    blocks.forEach((block) => {
      if (block.data.type === "table") found.push(block);
      visit(block.children);
    });
  visit(readDocument(source, mdastParser).blocks);
  return found;
}

const show = (cell: PageInline[]): string =>
  cell
    .map((item) =>
      item.type === "text"
        ? item.value
        : item.type === "wiki-link"
          ? `[[${item.target}${item.label === null ? "" : `|${item.label}`}]]`
          : item.type === "code"
            ? `\`${item.value}\``
            : `<${item.type}>`,
    )
    .join("");

function rowsOf(source: string, index = 0): string[][] {
  const table = tables(source)[index];
  if (table?.data.type !== "table") throw new Error("No table");
  return table.data.rows.map((row) => row.map(show));
}

const blockTypes = (source: string) =>
  mdastParser.parse(source, 0).map((block: ParsedBlock) => block.type);

describe("an old wiki table", () => {
  test("reads as a table: `!` cells are the header, `|-` starts a row, `||` splits cells", () => {
    expect(rowsOf(TABLE)).toEqual([
      ["Level", "Points", "Total"],
      ["140", "3", "3"],
      ["141", "3", "6"],
    ]);
    const [table] = tables(TABLE);
    expect(table!.data).toMatchObject({ editable: true, align: [null, null, null] });
  });

  test("each cell's range is its text in the file", () => {
    const [parsed] = mdastParser.parse(TABLE, 0);
    const texts = parsed!.children.flatMap((row) =>
      row.children.map((cell) => TABLE.slice(cell.range.start, cell.range.end)),
    );
    expect(texts).toEqual(["Level", "Points", "Total", "140", "3", "3", "141", "3", "6"]);
  });

  test("a cell on each line, and a row header with its cells on the next line, make one row", () => {
    const source = "{|\n!Class||Primary\n|-\n!Warrior\n|STR\n|-\n|a\n|b\n|}\n";
    expect(rowsOf(source)).toEqual([
      ["Class", "Primary"],
      ["Warrior", "STR"],
      ["a", "b"],
    ]);
  });

  test("without a `!` row, the table gets an empty header row", () => {
    expect(rowsOf("{|\n|a||b\n|-\n|c||d\n|}\n")).toEqual([
      ["", ""],
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("`text center=1` on the opening line centers every column", () => {
    const [table] = tables("{|{{prettytable|notwide=1|text center=1}}\n!a!!b\n|-\n|1||2\n|}\n");
    expect(table!.data).toMatchObject({ align: ["center", "center"] });
  });

  test("a `||` inside a link or a template is the cell's, and the cell reads as Markdown", () => {
    expect(
      rowsOf("{|\n!a!!b\n|-\n|[[Home|Start]]||{{x|y||z}}\n|-\n|'''bold'''||`c`\n|}\n"),
    ).toEqual([
      ["a", "b"],
      ["[[Home|Start]]", "{{x|y||z}}"],
      ["'''bold'''", "`c`"],
    ]);
  });

  test("`!!` splits only a line that starts with `!`", () => {
    expect(rowsOf("{|\n!a!!b\n|-\n|x!!y||z\n|}\n")[1]).toEqual(["x!!y", "z"]);
  });

  test("a row is the header only when every line of it starts with `!`", () => {
    expect(rowsOf("{|\n!a\n|b\n|-\n|1||2\n|}\n")).toEqual([
      ["", ""],
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  test("a table in a quote doesn't run on into a lazy line", () => {
    const [quote, after] = mdastParser.parse("> {|\n> !a\n> |-\n> |1\n|2\n", 0);
    expect(quote!.type).toBe("quote");
    expect(quote!.children.map((block) => block.type)).toEqual(["table"]);
    expect(quote!.children[0]!.children).toHaveLength(2);
    expect(after?.type).toBe("paragraph");
  });

  test("plain and repeated cells read as any other cell, each at its own place", () => {
    const source =
      "{|\n!a!!b\n|-\n|1.20||'''x'''\n|-\n|1.20||'''x'''\n|-\n|plain text||plain text\n|}\n";
    expect(rowsOf(source).slice(1)).toEqual([
      ["1.20", "'''x'''"],
      ["1.20", "'''x'''"],
      ["plain text", "plain text"],
    ]);
    const [table] = mdastParser.parse(source, 0);
    const texts = table!.children.flatMap((row) =>
      row.children.flatMap((cell) =>
        (cell.inline ?? []).map((item) => source.slice(item.range.start, item.range.end)),
      ),
    );
    expect(texts).toEqual([
      "a",
      "b",
      "1.20",
      "'''x'''",
      "1.20",
      "'''x'''",
      "plain text",
      "plain text",
    ]);
  });

  test("a cell that would read as another block is its text as written", () => {
    expect(rowsOf("{|\n!a!!b\n|-\n| - 5||# 1\n|}\n")[1]).toEqual(["- 5", "# 1"]);
  });

  test("a table with no `|}` ends at the first line that isn't a row, or at the next table", () => {
    expect(blockTypes("{|\n!a\n|-\n|1\nText.\n")).toEqual(["table", "paragraph"]);
    const twice = "{|\n!a\n|-\n|1\n{|\n!b\n|-\n|2\n|}\n";
    expect(blockTypes(twice)).toEqual(["table", "table"]);
    expect(rowsOf(twice, 1)).toEqual([["b"], ["2"]]);
  });

  test("it interrupts a paragraph, and reads in a list item and with Windows line endings", () => {
    expect(blockTypes("Text.\n{|\n!a\n|-\n|1\n|}\n")).toEqual(["paragraph", "table"]);
    expect(blockTypes(TABLE.replaceAll("\n", "\r\n"))).toEqual(["table"]);
    expect(rowsOf("- item\n\n  {|\n  !a!!b\n  |-\n  |1||2\n  |}\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  test("what isn't a wiki table stays as it was", () => {
    expect(blockTypes("{|\nText.\n")).toEqual(["paragraph"]);
    expect(blockTypes("{|\n|}\n")).toEqual(["paragraph"]);
    expect(blockTypes("Para\n{|\n|}\n")).toEqual(["paragraph"]);
    expect(blockTypes("Para\n{|\n|}\nmore\n")).toEqual(["paragraph"]);
    expect(blockTypes("```\n{|\n!a\n|-\n|1\n|}\n```\n")).toEqual(["code"]);
    expect(blockTypes("<!-- old\n{|\n!a\n|-\n|1\n|}\n")).toEqual(["html"]);
    expect(blockTypes("a {| b\n")).toEqual(["paragraph"]);
  });

  test("a quote or list on the line after `{|`, or after a table with no `|}`, is still one", () => {
    expect(blockTypes("{|\n> q\n")).toEqual(["paragraph", "quote"]);
    expect(blockTypes("{|\n- item\n")).toEqual(["paragraph", "list"]);
    expect(blockTypes("Para\n{|\n- item\n")).toEqual(["paragraph", "list"]);
    const nested = mdastParser.parse("- a\n  {|\n  - b\n", 0);
    expect(nested[0]!.children[0]!.children.map((block) => block.type)).toEqual([
      "paragraph",
      "list",
    ]);
    expect(blockTypes("{|\n|a\n- item\n")).toEqual(["table", "list"]);
    expect(blockTypes("{|\n|a\n!b\n* x\n* y\n")).toEqual(["table", "list"]);
  });

  test("a save that doesn't touch it leaves it byte for byte", () => {
    const source = `Text.\n\n${TABLE}`;
    const result = applyPageEdits(
      source,
      [
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ type: "text", value: "New." }] },
              continues: "b0",
              children: [],
            },
          ],
        },
      ],
      { parser: mdastParser },
    );
    if (!result.ok) throw new Error("Refused");
    expect(result.text).toBe(`New.\n\n${TABLE}`);
  });
});
