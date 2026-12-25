import { describe, expect, test } from "bun:test";
import type { BlockData, PageBlock } from "./content-contract.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { readDocument } from "./page-edit/start-document.js";

const ID = "019a4b2e-0000-7000-8000-0000000000b1";

/** The data of every block shown as its source, in source order, nested ones included. */
function sourceBlocks(text: string): BlockData[] {
  const found: BlockData[] = [];
  const visit = (blocks: PageBlock[]) =>
    blocks.forEach((block) => {
      if (block.data.type === "opaque") found.push(block.data);
      visit(block.children);
    });
  visit(readDocument(text, mdastParser).blocks);
  return found;
}

describe("a block shown as its source says what it is", () => {
  test("HTML, a footnote and a link definition, their text their whole source", () => {
    const source = [
      `<!-- nido:block-id=${ID} -->\n<details>\n<summary>Code</summary>\n4711\n</details>`,
      "[^tram]: Day tickets are sold\n    at the kiosk only.",
      "[site]: https://example.com",
    ].join("\n\n");
    expect(sourceBlocks(`Before.\n\n${source}\n`)).toMatchObject([
      {
        reason: "html",
        kind: { type: "html" },
        text: "<details>\n<summary>Code</summary>\n4711\n</details>",
      },
      {
        reason: "unsupported-syntax",
        kind: { type: "footnote" },
        text: "[^tram]: Day tickets are sold\n    at the kiosk only.",
      },
      {
        reason: "unsupported-syntax",
        kind: { type: "link-definition" },
        text: "[site]: https://example.com",
      },
    ]);
  });

  test("a colon fence with a code or data body gives its name as written, its text its body", () => {
    const source = [
      ":::{math}\ne^{i\\pi} + 1 = 0\n:::",
      ":::{mermaid}\ngraph TD\n  A --> B\n:::",
      "::::{Code-Block} python\n:linenos:\nprint(1)\n::::",
      ":::{csv-table}\n:::",
      ":::{toctree}\nintro\n:::",
    ].join("\n\n");
    expect(sourceBlocks(`${source}\n`)).toMatchObject([
      { kind: { type: "fence", name: "math" }, text: "e^{i\\pi} + 1 = 0" },
      { kind: { type: "fence", name: "mermaid" }, text: "graph TD\n  A --> B" },
      { kind: { type: "fence", name: "Code-Block" }, text: ":linenos:\nprint(1)" },
      { kind: { type: "fence", name: "csv-table" }, text: "" },
      { kind: { type: "fence", name: "toctree" }, text: "intro" },
    ]);
  });

  test("a fence left open is a broken fence with its name, its text its whole source", () => {
    expect(sourceBlocks("::::{open}\nNever closed.\n")).toMatchObject([
      {
        reason: "malformed-fence",
        kind: { type: "broken-fence", name: "open" },
        text: "::::{open}\nNever closed.",
      },
    ]);
  });

  test("in a list item or a quote, its text is without the place's indent and quote marks", () => {
    expect(sourceBlocks("- item\n\n  :::{math}\n  x = 1\n  y = 2\n  :::\n")).toMatchObject([
      { kind: { type: "fence", name: "math" }, text: "x = 1\ny = 2" },
    ]);
    expect(sourceBlocks("> <div>\n> raw\n> </div>\n")).toMatchObject([
      { kind: { type: "html" }, text: "<div>\nraw\n</div>" },
    ]);
  });

  test("with a block ID in a quote, its text is without the quote marks too", () => {
    expect(
      sourceBlocks(`> <!-- nido:block-id=${ID} -->\n> :::{math}\n> x = 1\n> :::\n`),
    ).toMatchObject([{ kind: { type: "fence", name: "math" }, text: "x = 1" }]);
  });

  test("Windows line endings read as line feeds in its text", () => {
    expect(sourceBlocks(":::{math}\r\nx = 1\r\n:::\r\n")).toMatchObject([
      { kind: { type: "fence", name: "math" }, text: "x = 1" },
    ]);
  });
});
