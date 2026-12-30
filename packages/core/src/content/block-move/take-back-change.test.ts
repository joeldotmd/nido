import { describe, expect, test } from "bun:test";
import { mdastParser } from "../markdown/mdast-parser.js";
import { takeBackChange } from "./take-back-change.js";

const takeBack = (now: string, before: string, after: string) =>
  takeBackChange(now, { before, after }, mdastParser);

describe("putting blocks back", () => {
  const mon = "# Mon\n\n- Standup\n- Mail\n- Gym\n\n";
  const tue = "# Tue\n\n- Standup\n- Mail\n";
  const before = `${mon}${tue}- Call Ana\n`;

  test("finds the right one of two lists alike after an edit beside the place", () => {
    const now = `${mon}# Tue\n\n- Standup\n- Mail, done\n`;
    expect(takeBack(now, before, mon + tue)).toEqual({ text: `${now}- Call Ana\n` });
  });

  test("keeps blocks added at the place since", () => {
    expect(takeBack("One\n\nNew\n\nEnd\n", "One\n\nTwo\n\nEnd\n", "One\n\nEnd\n")).toEqual({
      text: "One\n\nTwo\n\nNew\n\nEnd\n",
    });
  });

  test("preserves later edits to the parent item or callout title", () => {
    const [was, left] = ["- [ ] Trip\n  - Book\n  - Pack\n", "- [ ] Trip\n  - Pack\n"];
    for (const line of ["- [ ] Trip to Lisbon", "- [x] Trip"]) {
      expect(takeBack(`${line}\n  - Pack\n`, was, left)).toEqual({
        text: `${line}\n  - Book\n  - Pack\n`,
      });
    }
    expect(
      takeBack("> [!TIP] New\n> b\n", "> [!TIP] Old\n> a\n>\n> b\n", "> [!TIP] Old\n> b\n"),
    ).toEqual({ text: "> [!TIP] New\n> a\n>\n> b\n" });
  });

  test("refuses to restore a block that is already back in the edited list item", () => {
    const [was, left] = ["- Trip\n  - Book\n  - Pack\n", "- Trip\n  - Pack\n"];
    expect(takeBack("- Trip to Lisbon\n  - Pack\n  - Book\n", was, left)).toEqual({
      refused: "gone",
    });
    expect(takeBack("One\n\nTwo\n", "One\n\nTwo\n\nThree\n", "One\n\nThree\n")).toEqual({
      refused: "gone",
    });
  });

  test("restores the link and keeps other edits on the same line", () => {
    const was = "# Plan\n\nSee [plan](#plan)\n";
    const left = "See [plan](lisbon#plan)\n";
    expect(takeBack("See the [plan](lisbon#plan) today\n", was, left)).toEqual({
      text: "# Plan\n\nSee the [plan](#plan) today\n",
    });
    expect(takeBack("See [plan](porto#plan)\n", was, left)).toEqual({ refused: "changed" });
  });

  test("refuses to put a heading into a code block", () => {
    const now = "```\nOne\n\nEnd\n```\n";
    const change = takeBack(now, "One\n\n# Costs\n\nEnd\n", "One\n\nEnd\n");
    expect(change).toEqual({ refused: "changed" });
  });

  test("refuses when nothing beside the place is left", () => {
    expect(takeBack("All new\n", "One\n\nTwo\n\nEnd\n", "One\n\nEnd\n")).toEqual({
      refused: "changed",
    });
  });
});

describe("taking blocks out of the page they went to", () => {
  const table = "| a | b |\n| - | - |\n| 1 | 2 |\n";
  test.each([
    ["a table row", table, `${table}| 3 | 4 |\n`],
    ["a line of code", "```\nx\n```\n", "```\nx\ny\n```\n"],
    ["a line in a callout", "> [!note] T\n> x\n", "> [!note] T\n> x\n>\n> y\n"],
    ["a task under a task", "- [ ] a\n", "- [ ] a\n  - [ ] c\n"],
    ["words", "Two\n", "Two, edited\n"],
  ])("leaves them if %s was added since", (_, blocks, edited) => {
    expect(takeBack(`Hi\n\n${edited}`, "Hi\n", `Hi\n\n${blocks}`)).toEqual({ refused: "changed" });
  });

  test("leaves an item that got one under it, instead of giving that to its neighbour", () => {
    expect(takeBack("- a\n- b\n  - c\n", "- a\n", "- a\n- b\n")).toEqual({ refused: "changed" });
  });

  test("says they're gone when they were deleted or moved back", () => {
    expect(takeBack("Hi all\n", "Hi\n", "Hi\n\nTwo\n")).not.toHaveProperty("text");
    expect(takeBack("Hi\n\nMore\n", "Hi\n\nMore\n", "Hi\n\nMore\n\nTwo\n")).toEqual({
      refused: "gone",
    });
    expect(takeBack("New\n\nHi\n", "Hi\n", "Hi\n\nTwo\n")).toEqual({ refused: "gone" });
  });
});
