import { describe, expect, test } from "bun:test";
import type { NewPagesChoice } from "../content-contract.js";
import { mdastParser as parser } from "../markdown/mdast-parser.js";
import { childrenOf, readDocument } from "../page-edit/start-document.js";
import type { PageNaming } from "../page-names.js";
import { newPagesFrom } from "./new-pages.js";
import { selectRun } from "./selected-run.js";

/** Return each new page's title and body for the selected range of children under `parent`. */
function pages(
  text: string,
  { parent = null, from = 0, to }: { parent?: string | null; from?: number; to?: number } = {},
  choice: NewPagesChoice = "one",
  naming?: PageNaming,
) {
  const document = readDocument(text, parser);
  const end = to ?? childrenOf(document, parent).length;
  const selected = selectRun(document, { parent, from, to: end })!;
  return newPagesFrom(selected, document, choice, parser, naming).map(({ title, content, done }) =>
    done ? [title, content.text, "done"] : [title, content.text],
  );
}

describe("page titles and bodies from individual blocks", () => {
  test("uses the first line as the title without Markdown formatting", () => {
    expect(pages("Book the *best* `hotel`\n")).toEqual([["Book the best hotel", ""]]);
    expect(pages("Hotel\\\nAsk for a **quiet** room\nsoon\n")).toEqual([
      ["Hotel", "Ask for a **quiet** room\nsoon"],
    ]);
    expect(pages("One line\nin the page\n")).toEqual([["One line in the page", ""]]);
  });

  test("keeps the first line in the body when it would produce an empty folder name", () => {
    const underscores: PageNaming = { separator: "_", lowercase: true };
    expect(pages("\\_\n")).toEqual([["_", ""]]);
    expect(pages("\\_\n", {}, "one", underscores)).toEqual([[null, "\\_"]]);
  });

  test("shortens a long title and keeps the full line in the body", () => {
    const line =
      "Four days in Lisbon in May. We land on Friday evening, take the metro to the old town.";
    expect(pages(`${line}\n`)).toEqual([
      ["Four days in Lisbon in May. We land on Friday evening, take the metro…", line],
    ]);
    const word = "a".repeat(90);
    expect(pages(`${word}\n`)).toEqual([[`${"a".repeat(70)}…`, word]]);
  });

  test("keeps a line with a link, picture, or footnote in the body", () => {
    for (const [line, title] of [
      ["See [the map](map.md)", "See the map"],
      ["See [[places/map|the map]]", "See the map"],
      ["See [[places/map]]", "See map"],
      ["Map ![small](map.png)", "Map"],
    ]) {
      expect(pages(`${line}\n`)).toEqual([[title!, line!]]);
    }
    expect(pages("Map[^n]\n\n[^n]: Note\n", { to: 1 })).toEqual([["Map", "Map[^n]"]]);
  });

  test("keeps the original text when it can't supply a title", () => {
    expect(pages("![small](map.png)\n")).toEqual([[null, "![small](map.png)"]]);
    expect(pages("???\n")).toEqual([[null, "???"]]);
  });

  test("keeps the whole paragraph if removing the first line would turn the rest into a list", () => {
    expect(pages("Hotel\\\n2. floor\n")).toEqual([["Hotel", "Hotel\\\n2. floor"]]);
  });

  test("uses a heading as the title without repeating it in the body", () => {
    expect(pages("## Costs\n\nLow\n", { to: 1 })).toEqual([["Costs", ""]]);
  });

  test("keeps nested items in the body and preserves a checked to-do's completion state", () => {
    const text = "- [x] Book the hotel\n  - [ ] Ask for a quiet room\n  - [ ] Check breakfast\n";
    expect(pages(text, { parent: "b0" })).toEqual([
      ["Book the hotel", "- [ ] Ask for a quiet room\n- [ ] Check breakfast", "done"],
    ]);
    expect(pages("- Hotel\\\n  quiet\n\n  More\n", { parent: "b0" })).toEqual([
      ["Hotel", "quiet\n\nMore"],
    ]);
  });

  test("uses the callout title or falls back to its first line", () => {
    expect(pages("> [!TIP] Pack light\n> One bag each.\n")).toEqual([
      ["Pack light", "One bag each."],
    ]);
    expect(pages("> [!TIP]\n> Pack light\n>\n> One bag\n")).toEqual([["Pack light", "One bag"]]);
  });

  test("keeps the entire quote in the body", () => {
    expect(pages("> Pack light\n>\n> Always\n")).toEqual([
      ["Pack light", "> Pack light\n>\n> Always"],
    ]);
  });

  test("uses the nearest heading above a table as the page title", () => {
    const table = "| A |\n| --- |\n| 1 |";
    expect(pages(`# Trip\n\n## Costs\n\n${table}\n\n# After\n`, { from: 2, to: 3 })).toEqual([
      ["Costs", table],
    ]);
    expect(pages(`${table}\n`)).toEqual([[null, table]]);
  });

  test("leaves the title unset for code blocks and dividers", () => {
    expect(pages("```js\na()\n```\n")).toEqual([[null, "```js\na()\n```"]]);
    expect(pages("***\n")).toEqual([[null, "***"]]);
  });
});

describe("several blocks", () => {
  const list = "- [x] Hotel\n- [ ] Train\n  - Seats\n- Food\n";

  test("creates a separate page for each selected item", () => {
    expect(pages(list, { parent: "b0" }, "each")).toEqual([
      ["Hotel", "", "done"],
      ["Train", "- Seats"],
      ["Food", ""],
    ]);
  });

  test("uses the first line as the title and keeps a multi-item list intact", () => {
    expect(pages("# Trip\n\nMay\n\n- a\n")).toEqual([["Trip", "May\n\n- a"]]);
    expect(pages(list, { parent: "b0" })).toEqual([["Hotel", list.trimEnd()]]);
  });
});
