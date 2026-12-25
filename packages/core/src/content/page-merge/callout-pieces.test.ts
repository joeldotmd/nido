import { describe, expect, test } from "bun:test";
import { lineUpPage } from "./line-up.js";
import { pagePieces } from "./page-pieces.js";

const page = (...blocks: string[]) => `${blocks.join("\n\n")}\n`;

/** Each piece's kind, text and parent. */
const summary = (source: string) =>
  pagePieces(source).map(({ kind, text, parent, containers }) => ({
    kind,
    text,
    parent,
    containers: containers.join("/"),
  }));

describe("a callout's pieces", () => {
  test("its first line, then each of its blocks, in both ways of writing", () => {
    expect(summary(page("> [!NOTE] Title\n> First.\n>\n> - item"))).toEqual([
      { kind: "callout", text: "> [!NOTE] Title", parent: null, containers: "" },
      { kind: "paragraph", text: "First.", parent: 0, containers: "quote" },
      { kind: "list-item", text: "- item", parent: 0, containers: "quote/list" },
    ]);
    expect(summary(page(":::{tip} Title\nFirst.\n\nSecond.\n:::"))).toEqual([
      { kind: "colon-fence", text: ":::{tip} Title", parent: null, containers: "" },
      { kind: "paragraph", text: "First.", parent: 0, containers: "" },
      { kind: "paragraph", text: "Second.", parent: 0, containers: "" },
    ]);
  });

  test("a fence's option lines go with its first line", () => {
    expect(summary(page(":::{note}\n:class: wide\n\nBody.\n:::"))).toEqual([
      { kind: "colon-fence", text: ":::{note}\n:class: wide", parent: null, containers: "" },
      { kind: "paragraph", text: "Body.", parent: 0, containers: "" },
    ]);
  });

  test("a named block's blocks are pieces too; a fence shown as its source stays whole", () => {
    expect(summary(page(":::{recipe} Pancakes\nMix.\n:::"))).toEqual([
      { kind: "colon-fence", text: ":::{recipe} Pancakes", parent: null, containers: "" },
      { kind: "paragraph", text: "Mix.", parent: 0, containers: "" },
    ]);
    expect(summary(page(":::{mermaid}\ngraph TD\n:::")).map(({ text }) => text)).toEqual([
      ":::{mermaid}\ngraph TD\n:::",
    ]);
  });

  test("a callout in a list item sits under the item", () => {
    expect(summary(page("- item\n\n  > [!WARNING]\n  > Careful."))).toEqual([
      { kind: "list-item", text: "- item", parent: null, containers: "list" },
      { kind: "callout", text: "> [!WARNING]", parent: 0, containers: "list" },
      { kind: "paragraph", text: "Careful.", parent: 1, containers: "list/quote" },
    ]);
  });
});

describe("lining up callouts", () => {
  test("a paragraph changed elsewhere is changed for that paragraph only", () => {
    const start = page("> [!NOTE]\n> One.\n>\n> Two.");
    const current = page("> [!NOTE]\n> One.\n>\n> Two, changed.");
    expect(lineUpPage(start, current).results).toEqual([
      { status: "unchanged", current: 0, moved: false },
      { status: "unchanged", current: 1, moved: false },
      { status: "changed-outside", current: 2 },
    ]);
  });

  test("a kind changed elsewhere changes the first line only", () => {
    const start = page("> [!NOTE] Title\n> Body.");
    const current = page("> [!TIP] Title\n> Body.");
    expect(lineUpPage(start, current).results).toEqual([
      { status: "changed-outside", current: 0 },
      { status: "unchanged", current: 1, moved: false },
    ]);
  });

  test("a callout's blocks rearranged elsewhere are found where they are now", () => {
    const start = page(":::{note}\nOne.\n\nTwo.\n:::");
    const current = page(":::{note}\nTwo.\n\nOne.\n:::");
    const { results } = lineUpPage(start, current);
    expect(results[0]).toEqual({ status: "unchanged", current: 0, moved: false });
    expect(results.slice(1).map((result) => result.status)).toEqual(["unchanged", "unchanged"]);
  });

  test("a paragraph moved out of a callout counts as moved", () => {
    const start = page("> [!NOTE]\n> Inside.", "After.");
    const current = page("> [!NOTE]", "Inside.", "After.");
    const { results } = lineUpPage(start, current);
    expect(results[1]).toEqual({ status: "unchanged", current: 1, moved: true });
  });
});
