import { ICON_ROLES } from "@nido/core/icon-roles";
import { describe, expect, it } from "vitest";
import {
  blockTypeGroups,
  HEADING_ROWS,
  SLASH_ROWS,
  slashGroups,
  slashMatches,
} from "./slash-menu-items";

const names = (rows: { name: string }[]) => rows.map((row) => row.name);

describe('the "/" menu\'s rows', () => {
  it("has the eight text blocks in three groups, then Table and Callout in a last group, the six headings behind one row", () => {
    expect(SLASH_ROWS.map((group) => names(group))).toEqual([
      ["Text", "Headings"],
      ["Bulleted list", "Numbered list", "To-do"],
      ["Quote", "Code block", "Divider"],
      ["Table", "Callout"],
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

  it("gives the phone bar's block-type list Callout last, in its own group, in every block but code, not inside a callout, and leaves Table out", () => {
    const blockRow = (id: string) => {
      const row = SLASH_ROWS.flat().find((each) => each.id === id);
      if (row === undefined || !("command" in row)) throw new Error(`No row ${id}`);
      return row;
    };
    const textBlocks = [
      ["Text", "Headings"],
      ["Bulleted list", "Numbered list", "To-do"],
      ["Quote", "Code block", "Divider"],
    ];
    const listed = (id: string, inCallout = false) =>
      blockTypeGroups(blockRow(id), inCallout).map((group) => names(group));
    for (const id of ["text", "quote", "bulletedList", "numberedList", "toDo"]) {
      expect(listed(id)).toEqual([...textBlocks, ["Callout"]]);
      expect(listed(id, true)).toEqual(textBlocks);
    }
    expect(listed("codeBlock")).toEqual(textBlocks);
    for (const heading of HEADING_ROWS) {
      expect(blockTypeGroups(heading, false).map((group) => names(group))).toEqual([
        ...textBlocks,
        ["Callout"],
      ]);
      expect(blockTypeGroups(heading, true).map((group) => names(group))).toEqual(textBlocks);
    }
  });

  it("gives every row its icon, and each block row the key that makes it; Divider, Table and Callout have none", () => {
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
      Callout: null,
      "Heading 1": "page.heading1",
      "Heading 2": "page.heading2",
      "Heading 3": "page.heading3",
      "Heading 4": "page.heading4",
      "Heading 5": "page.heading5",
      "Heading 6": "page.heading6",
    });
  });
});

describe('the "/" menu\'s Callout row', () => {
  it("has its own icon, a sticky note, which Settings › Icons can change", () => {
    const callout = SLASH_ROWS.flat().find((row) => row.name === "Callout");
    expect(callout?.icon).toBe("nido.block.callout");
    expect(ICON_ROLES["nido.block.callout"].default).toEqual({
      library: "hugeicons",
      name: "StickyNote02Icon",
    });
    expect(ICON_ROLES["nido.block.callout"].group).toBe("content");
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
    expect(names(slashMatches("t"))).toEqual(["Text", "To-do", "Table", "Callout"]);
    expect(names(slashMatches("d"))).toEqual(["Divider"]);
  });

  it('finds Table by "tab"', () => {
    expect(names(slashMatches("tab"))).toEqual(["Table"]);
  });

  it('finds Callout by its name, adding a note: "callout", "ca"', () => {
    expect(slashMatches("callout")).toEqual([
      expect.objectContaining({ id: "callout", kind: null }),
    ]);
    expect(slashMatches("ca").map((row) => [row.name, row.kind])).toEqual([["Callout", null]]);
  });

  it.each(["note", "tip", "important", "warning", "caution"])(
    'finds one Callout row by the kind "%s", which adds that kind',
    (kind) => {
      expect(slashMatches(kind).map((row) => [row.name, row.kind])).toEqual([["Callout", kind]]);
      expect(slashMatches(kind.toUpperCase()).map((row) => row.kind)).toEqual([kind]);
    },
  );

  it('finds a kind by its start too: "warn", and "t" for a tip after Table', () => {
    expect(slashMatches("warn").map((row) => [row.name, row.kind])).toEqual([
      ["Callout", "warning"],
    ]);
    expect(slashMatches("t").at(-1)?.kind).toBe("tip");
    expect(slashMatches("note this")).toEqual([]);
  });

  it('finds a kind after the row\'s name: "callout warning", "callout w", "ca t"', () => {
    const found = (query: string) => slashMatches(query).map((row) => [row.name, row.kind]);
    expect(found("callout warning")).toEqual([["Callout", "warning"]]);
    expect(found("Callout W")).toEqual([["Callout", "warning"]]);
    expect(found("ca t")).toEqual([["Callout", "tip"]]);
    expect(found("callout x")).toEqual([]);
    expect(found("callout warning now")).toEqual([]);
    expect(found("table warning")).toEqual([]);
    expect(slashMatches("callout warning", true)).toEqual([]);
  });

  it("leaves Callout out inside a callout, where the new one would sit inside it", () => {
    expect(names(slashMatches("callout", true))).toEqual([]);
    expect(names(slashMatches("warning", true))).toEqual([]);
    expect(names(slashMatches("ta", true))).toEqual(["Table"]);
    expect(
      slashGroups(true)
        .map((group) => names(group))
        .at(-1),
    ).toEqual(["Table"]);
    expect(slashGroups(false)).toEqual(SLASH_ROWS);
  });

  it("finds nothing for letters no row has", () => {
    expect(slashMatches("xyz")).toEqual([]);
  });
});
