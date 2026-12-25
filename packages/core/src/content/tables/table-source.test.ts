import { describe, expect, test } from "bun:test";
import type { ParsedBlock } from "../markdown/markdown-parser.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readTableSource, tableLock, writeTableSource, type TableSource } from "./table-source.js";

/** The first table in `source`, however deep. */
function firstTable(source: string): ParsedBlock {
  const find = (blocks: ParsedBlock[]): ParsedBlock | undefined => {
    for (const block of blocks) {
      if (block.type === "table") return block;
      const inside = find(block.children);
      if (inside) return inside;
    }
    return undefined;
  };
  const table = find(mdastParser.parse(source, 0));
  if (!table) throw new Error("No table");
  return table;
}

function read(source: string): TableSource {
  const parts = readTableSource(source, firstTable(source));
  if (!parts) throw new Error("Not readable");
  return parts;
}

/** The cells' text, a row a list, the alignment line left out. */
const cellText = (parts: TableSource) =>
  parts.lines.filter((_, index) => index !== 1).map((line) => line.cells.map((cell) => cell.text));

/** Reads `source`'s table and writes it back: the same text, every byte. */
function roundTrip(source: string): TableSource {
  const table = firstTable(source);
  const parts = read(source);
  const { start, end } = table.contentRange;
  expect(writeTableSource(parts)).toBe(source.slice(start, end));
  return parts;
}

describe("readTableSource", () => {
  test("a table with outer pipes, lined up", () => {
    const parts = roundTrip("| Name  | Qty |\n| :---- | --: |\n| Apple |   3 |\n| Pear  |     |\n");
    expect(parts.align).toEqual(["left", "right"]);
    expect(parts.linedUp).toBe(true);
    expect(cellText(parts)).toEqual([
      ["Name", "Qty"],
      ["Apple", "3"],
      ["Pear", ""],
    ]);
    expect(parts.lines[3]!.cells[1]).toEqual({ before: "     ", text: "", after: "" });
    expect(parts.lines[0]).toMatchObject({ front: "", leadingPipe: true, trailingPipe: true });
  });

  test("a table with no outer pipes, not lined up", () => {
    const parts = roundTrip("Name | Qty\n--- | :-:\nApple | 3\n");
    expect(parts.align).toEqual([null, "center"]);
    expect(parts.linedUp).toBe(false);
    expect(parts.lines[2]).toMatchObject({ leadingPipe: false, trailingPipe: false, tail: "" });
    expect(cellText(parts)).toEqual([
      ["Name", "Qty"],
      ["Apple", "3"],
    ]);
  });

  test("pipes that don't line up, and spaces after the last pipe", () => {
    const parts = roundTrip("| a | b |  \n|---|---|\n| long | 2 |\n");
    expect(parts.linedUp).toBe(false);
    expect(parts.lines[0]!.tail).toBe("  ");
  });

  test("`\\|` in text and in code stays in its cell", () => {
    const parts = roundTrip("| a \\| b | `x \\| y` |\n|---|---|\n| \\\\| c |\n");
    expect(cellText(parts)).toEqual([
      ["a \\| b", "`x \\| y`"],
      ["\\\\", "c"],
    ]);
  });

  test("rows shorter and longer than the header", () => {
    const parts = roundTrip("| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 |\n");
    expect(parts.lines.map((line) => line.cells.length)).toEqual([3, 3, 1, 4]);
  });

  test("in a list item, each line keeps its indent", () => {
    const parts = roundTrip("- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n\n- next\n");
    expect(parts.lines.map((line) => line.front)).toEqual(["", "  ", "  "]);
  });

  test("in a quote, each line keeps its quote marks", () => {
    const parts = roundTrip("> x\n>\n> | a | b |\n>|---|---|\n>  | 1 | 2 |\n");
    expect(parts.lines.map((line) => line.front)).toEqual(["", ">", ">  "]);
  });

  test("in a tab-indented list item", () => {
    const parts = roundTrip("- item\n\n\t| a | b |\n\t|---|---|\n\t| 1 | 2 |\n");
    expect(parts.lines.map((line) => line.front)).toEqual(["", "\t", "\t"]);
  });

  test("Windows line endings, and a last line without one", () => {
    const parts = roundTrip("| a | b |\r\n|---|---|\r\n| 1 | 2 |");
    expect(parts.lines.map((line) => line.ending)).toEqual(["\r\n", "\r\n", ""]);
  });

  test("wide characters and emoji count by their width on screen", () => {
    const lined = roundTrip("| 名前   | 😀 |\n| ------ | -- |\n| りんご | x  |\n");
    expect(lined.linedUp).toBe(true);
    // The same number of characters on each line, but 名前 takes 4 columns.
    const counted = roundTrip("| 名前 | x |\n| -- | - |\n| ab | y |\n");
    expect(counted.linedUp).toBe(false);
  });

  test("a table with only a header", () => {
    const parts = roundTrip("| a | b |\n| - | - |\n");
    expect(parts.lines).toHaveLength(2);
    expect(parts.linedUp).toBe(true);
  });

  test("a line of text right below a table is one more row", () => {
    expect(cellText(roundTrip("| a | b |\n|---|---|\n| 1 | 2 |\ntext\n"))).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["text"],
    ]);
  });

  test("a table with a block ID: the parts start below the comment", () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000000 -->";
    const parts = roundTrip(`${id}\n| a |\n| - |\n| 1 |\n`);
    expect(cellText(parts)).toEqual([["a"], ["1"]]);
  });
});

describe("tableLock", () => {
  const lockOf = (source: string) => tableLock(source, firstTable(source));

  test("a table that reads back byte for byte can be edited", () => {
    expect(lockOf("| a | b |\n|---|---|\n| 1 |\n")).toBeNull();
  });

  test("a row longer than the header doesn't lock the table", () => {
    expect(lockOf("| a | b |\n|---|---|\n| 1 | 2 | 3 |\n")).toBeNull();
  });
});
