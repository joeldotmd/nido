import { describe, expect, test } from "bun:test";
import type { BlockRun } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readDocument } from "../page-edit/start-document.js";
import { addToEnd } from "./add-to-page.js";
import { selectRun } from "./selected-run.js";
import { takeRun } from "./taken-run.js";

const parser = mdastParser;
const run = (from: number, to = from + 1, parent: string | null = null): BlockRun => ({
  parent,
  from,
  to,
});

/** The text of `run` in `source`, added to the end of `target`. */
function moved(source: string, blocks: BlockRun, target: string): string | null {
  const document = readDocument(source, parser);
  return addToEnd(target, takeRun(document, selectRun(document, blocks)!), parser);
}

describe("adding moved blocks to the end of a page", () => {
  test("appends blocks without changing their Markdown", () => {
    expect(moved("# Trip\n\nBook the *hotel*.\n\nEnd\n", run(1), "# Lisbon\n\nPlan.\n")).toBe(
      "# Lisbon\n\nPlan.\n\nBook the *hotel*.\n",
    );
    expect(moved("One\n\n## Two\nThree\n\nFour\n", run(1, 3), "Plan.\n")).toBe(
      "Plan.\n\n## Two\nThree\n",
    );
    expect(moved("One\n", run(0), "")).toBe("One\n");
    expect(moved("One\n", run(0), "---\ntitle: Lisbon\n---\n")).toBe(
      "---\ntitle: Lisbon\n---\nOne\n",
    );
  });

  test("takes a block out of the quote or callout around it", () => {
    expect(
      moved("> [!NOTE] Tip\n> One\n>\n> ```\n> a\n>\n> b\n> ```\n", run(1, 2, "b0"), "P\n"),
    ).toBe("P\n\n```\na\n\nb\n```\n");
  });

  test("turns a moved item and its nested items into a list", () => {
    expect(moved("- One\n- [ ] Two\n  - Deep\n- Three\n", run(1, 2, "b0"), "Plan.\n")).toBe(
      "Plan.\n\n- [ ] Two\n  - Deep\n",
    );
  });

  test("merges moved items into a compatible list at the end of the page", () => {
    expect(moved("* [ ] One\n* Two\n", run(0, 1, "b0"), "- A\n- B\n")).toBe(
      "- A\n- B\n- [ ] One\n",
    );
    expect(moved("- One\n", run(0), "- A\n\n- B\n")).toBe("- A\n\n- B\n\n- One\n");
    expect(moved("1) One\n2) Two\n   more\n", run(1, 2, "b0"), "8. A\n9. B\n")).toBe(
      "8. A\n9. B\n10. Two\n    more\n",
    );
  });

  test("keeps numbered and bulleted lists separate", () => {
    expect(moved("1. One\n", run(0), "- A\n")).toBe("- A\n\n1. One\n");
  });

  test("keeps a moved block's ID", () => {
    const id = "<!-- nido:block-id=019a3a3f-0000-7000-8000-000000000001 -->";
    const added = moved(`One\n\n${id}\nTwo\n`, run(1), "Plan.\n");
    expect(added).toBe(`Plan.\n\n${id}\nTwo\n`);
    const item = moved(`- One\n  ${id}\n- Two\n`, run(1, 2, "b0"), "- A\n")!;
    expect(item).toBe(`- A\n  ${id}\n- Two\n`);
    expect(readDocument(item, parser).blocks[0]!.children[1]!.id).toBe(
      "019a3a3f-0000-7000-8000-000000000001",
    );
  });

  test("keeps the target's line breaks", () => {
    expect(moved("One\n\nTwo\nlines\n", run(1), "A\r\n\r\nB\r\n")).toBe(
      "A\r\n\r\nB\r\n\r\nTwo\r\nlines\r\n",
    );
  });

  test("returns null if an open code fence or HTML comment would hide the moved blocks", () => {
    expect(moved("One\n", run(0), "```\nleft open\n")).toBeNull();
    expect(moved("One\n", run(0), "<!-- left open\n")).toBeNull();
  });

  test("refuses to merge lists if changing the marker would turn an item into a divider", () => {
    expect(moved("- * *\n", run(0), "- A\n")).toBe("- A\n- * *\n");
    // With the other list's marker, the item would be a divider.
    expect(moved("- * *\n", run(0), "* A\n")).toBeNull();
  });
});

describe("the definitions a moved block uses", () => {
  const source =
    "See [the map][map], [map] and [^why]. `[map]`\n\nOther [map]\n\n[map]: https://a.example\n[^why]: Because of [Area][area]\n\n[area]: https://b.example\n[unused]: https://c.example\n";

  test("copies referenced definitions and the definitions they depend on", () => {
    expect(moved(source, run(0), "Plan.\n")).toBe(
      "Plan.\n\nSee [the map][map], [map] and [^why]. `[map]`\n\n[map]: https://a.example\n\n[^why]: Because of [Area][area]\n\n[area]: https://b.example\n",
    );
  });

  test("reuses an identical definition in the destination", () => {
    expect(
      moved("[map]\n\n[map]: https://a.example\n", run(0), "P\n\n[Map]: https://a.example\n"),
    ).toBe("P\n\n[Map]: https://a.example\n\n[map]\n");
  });

  test("preserves bracketed text when the destination already defines the label", () => {
    const defined = "P\n\n[map]: https://a.example\n";
    expect(moved(`See [map] now\n\n${defined}`, run(0), defined)).toBe(
      `${defined}\nSee [map] now\n`,
    );
    expect(moved("See [map] now\n", run(0), defined)).toBe(`${defined}\nSee \\[map] now\n`);
  });

  test("reuses the destination's definition when the link text contains formatting", () => {
    const defined = "P\n\n[m]: https://m.example\n";
    for (const link of ["[`map`][m]", "[**map**][m]", "[*map*][m]"]) {
      expect(moved(`See ${link}\n\n${defined}`, run(0), defined)).toBe(`${defined}\nSee ${link}\n`);
      expect(moved(`- See ${link}\n\n${defined}`, run(0), `${defined}\n- A\n`)).toBe(
        `${defined}\n- A\n- See ${link}\n`,
      );
    }
  });

  test("renames a conflicting reference label before a colon in a footnote", () => {
    expect(
      moved(
        "Hi[^1]\n\n[^1]: See [m]: it's good\n\n[m]: https://a.example\n",
        run(0),
        "[m]\n\n[m]: b\n",
      ),
    ).toContain("See [m][m-2]: it's good\n\n[m-2]: https://a.example\n");
  });

  test("renames a conflicting reference label before a colon at the start of an item", () => {
    expect(moved("- [m]: it's good\n\n[m]: a\n", run(0), "[m]\n\n[m]: b\n")).toBe(
      "[m]\n\n[m]: b\n\n- [m][m-2]: it's good\n\n[m-2]: a\n",
    );
  });

  test("renames a conflicting label whose definition is inside a moved block", () => {
    const theirs = "See[^1] [m]\n\n[^1]: Theirs\n\n[m]: b\n";
    expect(
      moved("> [!NOTE] T\n> Text[^1] [m]\n>\n> [^1]: Mine\n>\n> [m]: a\n", run(0), theirs),
    ).toBe(`${theirs}\n> [!NOTE] T\n> Text[^1-2] [m][m-2]\n>\n> [^1-2]: Mine\n>\n> [m-2]: a\n`);
    expect(moved("> Text[^1]\n>\n> [^1]: Mine\n", run(0), theirs)).toBe(
      `${theirs}\n> Text[^1-2]\n>\n> [^1-2]: Mine\n`,
    );
    expect(moved("- Text[^1]\n\n  [^1]: Mine\n- Next\n", run(0, 1, "b0"), theirs)).toBe(
      `${theirs}\n- Text[^1-2]\n\n  [^1-2]: Mine\n`,
    );
  });

  test("keeps the footnote label when both pages have the same definition", () => {
    const same = "See[^1]\n\n[^1]: Mine\n";
    const callout = "> [!NOTE] T\n> Text[^1] and [^2]\n>\n> [^1]: Mine\n";
    expect(moved(`${callout}\n[^2]: Outside\n`, run(0), same)).toBe(
      `${same}\n${callout}\n[^2]: Outside\n`,
    );
  });

  test("keeps existing labels as plain text unless only the definition moves", () => {
    expect(moved("Text[^1]\n\n[^1]: Mine\n", run(0), "Plain[^1]\n")).toBe(
      "Plain[^1]\n\nText[^1-2]\n\n[^1-2]: Mine\n",
    );
    expect(moved("> Text[^1]\n>\n> [^1]: Mine\n", run(0), "Plain[^1]\n")).toBe(
      "Plain[^1]\n\n> Text[^1-2]\n>\n> [^1-2]: Mine\n",
    );
    // Only the footnote uses `[m]`.
    expect(moved("Text[^1]\n\n[^1]: See [m]\n\n[m]: a\n", run(0), "Plain [m]\n")).toBe(
      "Plain [m]\n\nText[^1]\n\n[^1]: See [m][m-2]\n\n[m-2]: a\n",
    );
    expect(moved("[m]: a\n", run(0), "Plain [m]\n")).toBe("Plain [m]\n\n[m]: a\n");
  });

  test.each([
    ["Text [m] and [m][].", "Text \\[m] and \\[m][]."],
    ["Text [map][m] and ![a][m].", "Text \\[map]\\[m] and !\\[a]\\[m]."],
    ["Text [**map**][m].", "Text \\[**map**]\\[m]."],
    ["Text[^1] and [m][^1].", "Text\\[^1] and \\[m]\\[^1]."],
    ["Text [x [m] y][m].", "Text [x \\[m] y]\\[m]."],
    // Inline links, code, and escaped brackets need no extra escaping.
    ["Text [m](a) `[m]` \\[m].", "Text [m](a) `[m]` \\[m]."],
    // Preserve existing links even when the destination defines a matching footnote or link label.
    ["Text [^1](a) and [map][m](a).", "Text [\\^1](a) and \\[map][m](a)."],
    ["Text [^1](a(b)) and ![^1](a).", "Text [\\^1](a(b)) and ![^1](a)."],
    ["Text [see [m]](a) and [[m]].", "Text [see \\[m]](a) and [[m]]."],
    ["- [x] Text [m]", "- [x] Text \\[m]"],
    ["> Text [m]", "> Text \\[m]"],
    ["| A |\n| --- |\n| [m] |", "| A |\n| --- |\n| \\[m] |"],
  ])("preserves the meaning of %s when the destination defines extra labels", (text, expected) => {
    const theirs = "See [m][^1]\n\n[m]: b\n\n[^1]: Theirs\n";
    expect(moved(`${text}\n`, run(0), theirs)).toBe(`${theirs}\n${expected}\n`);
  });

  test("keeps undefined references as plain text when moving a footnote", () => {
    const theirs = "See[^2]\n\n[^2]: See [m]\n\n[m]: b\n";
    expect(moved("Text[^2]\n\n[^2]: See [m]\n", run(0), theirs)).toBe(
      `${theirs}\nText[^2-2]\n\n[^2-2]: See \\[m]\n`,
    );
  });

  test("skips labels already used as plain text on either page", () => {
    const theirs = "See [m] and [m-3]\n\n[m]: b\n";
    expect(moved("Text [m] and [m-2]\n\n[m]: a\n", run(0), theirs)).toBe(
      `${theirs}\nText [m][m-4] and [m-2]\n\n[m-4]: a\n`,
    );
  });

  test("renames matching footnotes when their nested references point to different URLs", () => {
    const page = (url: string) => `Text[^1]\n\n[^1]: See[^2]\n\n[^2]: See [m]\n\n[m]: ${url}\n`;
    expect(moved(page("a"), run(0), page("b"))).toBe(
      `${page("b")}\nText[^1-2]\n\n[^1-2]: See[^2-2]\n\n[^2-2]: See [m][m-2]\n\n[m-2]: a\n`,
    );
    expect(moved(page("a"), run(0), page("a"))).toBe(`${page("a")}\nText[^1]\n`);
  });

  test("renames references in a footnote and leaves inline code unchanged", () => {
    const theirs = "See [m]\n\n[m]: b\n";
    const note = "`[m]` [x][m] [a [b] c][m] [m][^2]";
    expect(moved(`Text[^1]\n\n[^1]: ${note}\n\n[^2]: Two\n\n[m]: a\n`, run(0), theirs)).toBe(
      `${theirs}\nText[^1]\n\n[^1]: \`[m]\` [x][m-2] [a [b] c][m-2] [m][m-2][^2]\n\n[m-2]: a\n\n[^2]: Two\n`,
    );
  });

  test("renames conflicting labels and updates their references", () => {
    const target = "[x][map] [^why]\n\n[map]: https://z.example\n[^why]: No\n";
    expect(moved(source, run(0), target)).toBe(
      `${target}\nSee [the map][map-2], [map][map-2] and [^why-2]. \`[map]\`\n\n[map-2]: https://a.example\n\n[^why-2]: Because of [Area][area]\n\n[area]: https://b.example\n`,
    );
  });
});
