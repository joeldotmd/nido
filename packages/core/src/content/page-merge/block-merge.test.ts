import { describe, expect, test } from "bun:test";
import type { EditBlockData } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { NIDO_MARKDOWN_STYLE } from "../page-edit/markdown-style.js";
import { readDocument } from "../page-edit/start-document.js";
import { mergeBlock, mergeWords, type BlockVersion } from "./block-merge.js";

const options = { parser: mdastParser, style: NIDO_MARKDOWN_STYLE };

/** The first block of `source`, or the first item of its first list. */
function version(source: string): BlockVersion {
  const [block] = readDocument(source, mdastParser).blocks;
  const data = block!.data.type === "list" ? block!.children[0]!.data : block!.data;
  return { data, source };
}

const text = (value: string) => [{ type: "text" as const, value }];
const paragraph = (value: string): EditBlockData => ({ type: "paragraph", inline: text(value) });

describe("mergeWords: one paragraph changed on both sides", () => {
  test("each side changed a different word: merged", () => {
    expect(
      mergeWords(
        "The quick brown fox jumps over the lazy dog.",
        "The quick red fox jumps over the lazy dog.",
        "The quick brown fox jumps over the sleepy dog.",
      ),
    ).toBe("The quick red fox jumps over the sleepy dog.");
  });

  test("both changed the same word differently: a clash", () => {
    expect(mergeWords("Ship on Monday.", "Ship on Tuesday.", "Ship on Friday.")).toBeNull();
  });

  test("both made the same change: merged once", () => {
    expect(mergeWords("Ship on Monday.", "Ship on Tuesday.", "Ship on Tuesday.")).toBe(
      "Ship on Tuesday.",
    );
  });

  test("I add a sentence, the other fixes a typo: merged", () => {
    expect(
      mergeWords("Teh plan is ready.", "Teh plan is ready. Review it today.", "The plan is ready."),
    ).toBe("The plan is ready. Review it today.");
  });

  test("both add text at the end: a clash", () => {
    expect(mergeWords("Notes.", "Notes. Mine.", "Notes. Theirs.")).toBeNull();
  });

  test("we change neighboring words: merged", () => {
    expect(mergeWords("one two three", "one TWO three", "one two THREE")).toBe("one TWO THREE");
  });

  test("I delete what the other edited: a clash", () => {
    expect(
      mergeWords(
        "Keep this. Drop that sentence.",
        "Keep this.",
        "Keep this. Drop that long sentence.",
      ),
    ).toBeNull();
  });

  test("a side changed past the limit is a clash", () => {
    // Each side's change takes two edits: a word removed and one added.
    expect(mergeWords("a b c", "x b c", "a b y", 2)).toBe("x b y");
    expect(mergeWords("a b c", "x b c", "a b y", 1)).toBeNull();
  });

  test("a 4,000-word paragraph merges", () => {
    const long = Array.from({ length: 4000 }, (_, index) => `word${index}`).join(" ");
    const merged = mergeWords(
      long,
      long.replace("word10 ", "mine "),
      long.replace("word3900 ", "theirs "),
    );
    expect(merged).toContain("mine ");
    expect(merged).toContain("theirs ");
  });
});

describe("mergeBlock", () => {
  test("I bold a word, the other edits another: merged in Nido's style", () => {
    const mine: EditBlockData = {
      type: "paragraph",
      inline: [
        { type: "text", value: "Call " },
        { type: "strong", children: text("Ana") },
        { type: "text", value: " about the budget." },
      ],
    };
    expect(
      mergeBlock(
        version("Call Ana about the budget.\n"),
        version("Call Ana about the new budget.\n"),
        mine,
        options,
      ),
    ).toEqual({
      type: "paragraph",
      inline: [
        { type: "text", value: "Call " },
        { type: "strong", children: text("Ana") },
        { type: "text", value: " about the new budget." },
      ],
    });
  });

  test("the other ticks a task box, I edit its text: one ticked task with my text", () => {
    expect(
      mergeBlock(
        version("- [ ] buy milk\n"),
        version("- [x] buy milk\n"),
        { type: "list-item", checked: false, inline: text("buy oat milk") },
        options,
      ),
    ).toEqual({ type: "list-item", checked: true, inline: text("buy oat milk") });
  });

  test("an item turned into a task elsewhere while I edited its text: one task with my text", () => {
    expect(
      mergeBlock(
        version("- buy milk\n"),
        version("- [ ] buy milk\n"),
        { type: "list-item", checked: null, inline: text("buy oat milk") },
        options,
      ),
    ).toEqual({ type: "list-item", checked: false, inline: text("buy oat milk") });
  });

  test("a difference in style alone isn't a change", () => {
    expect(
      mergeBlock(
        version("Say *hi* to Ana.\n"),
        version("Say _hi_ to Bo.\n"),
        {
          type: "paragraph",
          inline: [
            { type: "text", value: "Wave " },
            { type: "emphasis", children: text("hi") },
            { type: "text", value: " to Ana." },
          ],
        },
        options,
      ),
    ).toEqual({
      type: "paragraph",
      inline: [
        { type: "text", value: "Wave " },
        { type: "emphasis", children: text("hi") },
        { type: "text", value: " to Bo." },
      ],
    });
  });

  test("a merge that wouldn't read back as the block's text is a clash", () => {
    // Each side's change alone is text; together they start a list.
    expect(mergeBlock(version("a b\n"), version("- b\n"), paragraph("a -"), options)).toBeNull();
  });

  test("a heading's depth and a code block's language merge like its words", () => {
    expect(
      mergeBlock(
        version("## Plan\n"),
        version("### Plan\n"),
        { type: "heading", depth: 2, inline: text("Plan B") },
        options,
      ),
    ).toEqual({ type: "heading", depth: 3, inline: text("Plan B") });
    expect(
      mergeBlock(
        version("```js\nlet a = 1;\n```\n"),
        version("```ts\nlet a = 1;\n```\n"),
        { type: "code", lang: "js", text: "let a = 2;" },
        options,
      ),
    ).toEqual({ type: "code", lang: "ts", text: "let a = 2;" });
    expect(
      mergeBlock(
        version("## Plan\n"),
        version("### Plan\n"),
        { type: "heading", depth: 1, inline: text("Plan") },
        options,
      ),
    ).toBeNull();
  });
});
