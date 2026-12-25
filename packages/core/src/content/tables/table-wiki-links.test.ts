import { describe, expect, test } from "bun:test";
import type { EditTableCell, PageBlock, PageEdit, PageInline } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { WIKI_LINK_BAR } from "../markdown/wiki-link-bars.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import { readTableSource, tableLock } from "./table-source.js";

function tableIn(source: string): PageBlock {
  const block = readDocument(source, mdastParser).blocks.find((one) => one.data.type === "table");
  if (block?.data.type !== "table") throw new Error("No table");
  return block;
}

/** Each cell's inline content, as types and text, a row a list. */
function cells(source: string): string[][] {
  const block = tableIn(source);
  if (block.data.type !== "table") throw new Error("No table");
  const show = (inline: PageInline): string =>
    inline.type === "wiki-link"
      ? `wiki(${inline.target}${inline.label === null ? "" : `|${inline.label}`})`
      : inline.type === "code" || inline.type === "text"
        ? `${inline.type}(${inline.value})`
        : inline.type;
  return block.data.rows.map((row) => row.map((cell) => cell.map(show).join(" ")));
}

describe("a | inside a wiki link in a table cell", () => {
  test("is part of the link, not a cell's end", () => {
    const source = "| Page | Notes |\n| --- | --- |\n| [[Home|Start here]] | ok |\n";
    expect(cells(source)).toEqual([
      ["text(Page)", "text(Notes)"],
      ["wiki(Home|Start here)", "text(ok)"],
    ]);
    expect(tableIn(source).data).toMatchObject({ editable: true });
  });

  test("escaped, without a label, and with more than one bar", () => {
    expect(cells("| a | b |\n|---|---|\n| [[Home\\|Start]] | [[Home]] |\n")[1]).toEqual([
      "wiki(Home|Start)",
      "wiki(Home)",
    ]);
    expect(cells("| a |\n|---|\n| [[Home|one|two]] |\n")[1]).toEqual(["wiki(Home|one|two)"]);
  });

  test("a [[ with no ]] on the line still splits the row", () => {
    expect(cells("| a | b |\n|---|---|\n| [[open | close |\n")[1]).toEqual([
      "text([[open)",
      "text(close)",
    ]);
  });

  test("brackets that make no link keep their bars, which end cells as before", () => {
    const rows = (row: string) => cells(`| Open | Close |\n| --- | --- |\n${row}\n`)[1];
    expect(rows("| `[[` | `]]` |")).toEqual(["code([[)", "code(]])"]);
    expect(rows("| [[ | ]] |")).toEqual(["text([[)", "text(]])"]);
    expect(rows("| [[a | ]] |")).toEqual(["text([[a)", "text(]])"]);
  });

  test("in code, the bar stays in the cell and reads as written", () => {
    expect(cells("| a | b |\n|---|---|\n| `[[x|y]]` | z |\n")[1]).toEqual([
      "code([[x|y]])",
      "text(z)",
    ]);
  });

  test("outside a table nothing changes", () => {
    const [paragraph] = readDocument("See [[Home|Start]] and a|b.\n", mdastParser).blocks;
    expect(paragraph!.data).toMatchObject({
      inline: [
        { type: "text", value: "See " },
        { type: "wiki-link", target: "Home", label: "Start" },
        { type: "text", value: " and a|b." },
      ],
    });
  });

  test("the table's text comes apart into the same cells, and isn't a long row", () => {
    const source = "| Page | Notes |\n| --- | --- |\n| [[Home|Start here]] | ok |\n";
    const table = mdastParser.parse(source, 0)[0]!;
    expect(readTableSource(source, table)!.lines[2]!.cells.map((cell) => cell.text)).toEqual([
      "[[Home|Start here]]",
      "ok",
    ]);
    expect(tableLock(source, table)).toBeNull();
  });

  test("a text that already holds the stand-in is read as before", () => {
    const source = `| a | b |\n|---|---|\n| ${WIKI_LINK_BAR} | [[x|y]] |\n`;
    expect(cells(source)[1]).toHaveLength(3);
  });
});

describe("saving a table with a wiki link in a cell", () => {
  const source = "| Page | Notes |\n| --- | --- |\n| [[Home|Start here]] | ok |\n";
  const edit = (cell: EditTableCell): PageEdit => ({
    parent: null,
    from: 0,
    to: 1,
    blocks: [
      {
        kind: "new",
        data: {
          type: "table",
          align: [
            { kind: "keep", column: 0 },
            { kind: "keep", column: 1 },
          ],
          rows: [
            [
              { kind: "keep", row: 0, column: 0 },
              { kind: "keep", row: 0, column: 1 },
            ],
            [cell, { kind: "new", inline: [{ type: "text", value: "fine" }] }],
          ],
        },
        continues: "b0",
        children: [],
      },
    ],
  });
  const written = (cell: EditTableCell, tableColumnPadding?: boolean) => {
    const result = applyPageEdits(source, [edit(cell)], {
      parser: mdastParser,
      tableColumnPadding,
    });
    if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
    expect(result.retake).toEqual([]);
    return result.text;
  };

  test("Column padding on: a kept cell's link is written with its bar escaped too", () => {
    const text = written({ kind: "keep", row: 1, column: 0 });
    expect(text).toBe(
      "| Page                 | Notes |\n| -------------------- | ----- |\n| [[Home\\|Start here]] | fine  |\n",
    );
    expect(cells(text)[1]).toEqual(["wiki(Home|Start here)", "text(fine)"]);
  });

  test("Column padding off: a kept cell keeps its link as written", () => {
    expect(written({ kind: "keep", row: 1, column: 0 }, false)).toBe(
      "| Page | Notes |\n| --- | --- |\n| [[Home|Start here]] | fine |\n",
    );
  });

  test("a link the save writes is written with its bar escaped", () => {
    const text = written({
      kind: "new",
      inline: [{ type: "wiki-link", source: "[[Home|Start here]]" }],
    });
    expect(text).toContain("| [[Home\\|Start here]] | fine  |");
    expect(cells(text)[1]).toEqual(["wiki(Home|Start here)", "text(fine)"]);
  });
});
