import { describe, expect, it } from "vitest";
import { BLOCK_TYPE_GROUPS, HEADING_ROWS, SLASH_ROWS, slashMatches } from "./slash-menu-items";

const names = (rows: { name: string }[]) => rows.map((row) => row.name);

describe('the "/" menu\'s rows', () => {
  it("has the eight text blocks in three groups, then Table alone in a last group, the six headings behind one row", () => {
    expect(SLASH_ROWS.map((group) => names(group))).toEqual([
      ["Text", "Headings"],
      ["Bulleted list", "Numbered list", "To-do"],
      ["Quote", "Code block", "Divider"],
      ["Table"],
    ]);
    expect(names(HEADING_ROWS)).toEqual([
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Heading 5",
      "Heading 6",
    ]);
  });

  it("leaves Table out of the phone bar's block-type list: it changes no block's type", () => {
    expect(BLOCK_TYPE_GROUPS.map((group) => names(group))).toEqual([
      ["Text", "Headings"],
      ["Bulleted list", "Numbered list", "To-do"],
      ["Quote", "Code block", "Divider"],
    ]);
  });

  it("gives every row its icon, and each block row the key that makes it; Divider and Table have none", () => {
    const rows = [...SLASH_ROWS.flat(), ...HEADING_ROWS];
    for (const row of rows) expect(row.icon).toMatch(/^nido\.block\./);
    const commands = Object.fromEntries(
      rows.map((row) => [row.name, "command" in row ? row.command : undefined]),
    );
    expect(commands).toEqual({
      Text: "page.text",
      Headings: undefined,
      "Bulleted list": "page.bulletedList",
      "Numbered list": "page.numberedList",
      "To-do": "page.toDo",
      Quote: "page.quote",
      "Code block": "page.codeBlock",
      Divider: null,
      Table: null,
      "Heading 1": "page.heading1",
      "Heading 2": "page.heading2",
      "Heading 3": "page.heading3",
      "Heading 4": "page.heading4",
      "Heading 5": "page.heading5",
      "Heading 6": "page.heading6",
    });
  });
});

describe('filtering the "/" menu', () => {
  it("lists each matching heading directly, without the Headings row", () => {
    expect(names(slashMatches("hea"))).toEqual(names(HEADING_ROWS));
    expect(names(slashMatches("Heading"))).toEqual(names(HEADING_ROWS));
  });

  it('finds a heading by its name or its short name: "heading 5", "h3"', () => {
    expect(names(slashMatches("heading 5"))).toEqual(["Heading 5"]);
    expect(names(slashMatches("h3"))).toEqual(["Heading 3"]);
    expect(names(slashMatches("H6"))).toEqual(["Heading 6"]);
  });

  it('matches the start of a word: "li" finds the two lists and not To-do', () => {
    expect(names(slashMatches("li"))).toEqual(["Bulleted list", "Numbered list"]);
    expect(names(slashMatches("to"))).toEqual(["To-do"]);
    expect(names(slashMatches("code"))).toEqual(["Code block"]);
    expect(names(slashMatches("bl"))).toEqual(["Code block"]);
    expect(names(slashMatches("ext"))).toEqual([]);
  });

  it("keeps the menu's order, with the headings where their row is", () => {
    expect(names(slashMatches("e"))).toEqual([]);
    expect(names(slashMatches("t"))).toEqual(["Text", "To-do", "Table"]);
    expect(names(slashMatches("d"))).toEqual(["Divider"]);
  });

  it('finds Table by "tab"', () => {
    expect(names(slashMatches("tab"))).toEqual(["Table"]);
  });

  it("finds nothing for letters no row has", () => {
    expect(slashMatches("xyz")).toEqual([]);
  });
});
