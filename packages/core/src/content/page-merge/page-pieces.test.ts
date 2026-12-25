import { describe, expect, test } from "bun:test";
import { textWithoutContainers } from "../container-text.js";
import { pagePieces, pieceText } from "./page-pieces.js";

const summary = (source: string) =>
  pagePieces(source).map(({ kind, text, parent, containers }) => ({
    kind,
    text,
    parent,
    containers: containers.join("/"),
  }));

describe("page pieces", () => {
  test("are paragraphs, headings, each item's own text and other blocks whole", () => {
    const source = [
      "# Title",
      "",
      "1. one",
      "   - [ ] sub",
      "",
      "   after",
      "",
      "> quoted",
      "",
      "```ts",
      "code",
      "```",
      "",
      "| a |",
      "| - |",
      "| b |",
      "",
    ].join("\n");
    expect(summary(source)).toEqual([
      { kind: "heading", text: "# Title", parent: null, containers: "" },
      { kind: "list-item", text: "- one", parent: null, containers: "list" },
      { kind: "task-item", text: "- [ ] sub", parent: 1, containers: "list/list" },
      { kind: "paragraph", text: "after", parent: 1, containers: "list" },
      { kind: "paragraph", text: "quoted", parent: null, containers: "quote" },
      { kind: "code", text: "```ts\ncode\n```", parent: null, containers: "" },
      { kind: "table", text: '[["a"],["null"],["b"]]', parent: null, containers: "" },
    ]);
  });

  test("give a table by its cells' text and alignment, however it's lined up", () => {
    const tableText = (source: string) => pagePieces(source)[0]!.text;
    const lined = tableText("| a   |   b |\n| --- | --: |\n| one |   2 |\n");
    expect(tableText("a|b\n-|-:\none|2\n")).toBe(lined);
    expect(tableText("|a|b|\n|:-|-:|\n|one|2|\n")).not.toBe(lined);
    expect(tableText("|a|b|\n|-|-:|\n|one|3|\n")).not.toBe(lined);
  });

  test("leave out the frontmatter, and give places in the whole text", () => {
    const source = "---\nid: x\n---\nBody\n";
    const [piece] = pagePieces(source);
    expect(pagePieces(source)).toHaveLength(1);
    expect(source.slice(piece!.range.start, piece!.range.end)).toBe("Body");
  });

  test("keep a block-ID comment in the place but not in the text", () => {
    const comment = "<!-- nido:block-id=0190a5b4-0000-7000-8000-000000000000 -->";
    const source = `${comment}\nBody\n`;
    expect(pagePieces(source)).toEqual([
      expect.objectContaining({ text: "Body", range: { start: 0, end: source.length - 1 } }),
    ]);
  });

  test("give an item without a first paragraph its marker alone", () => {
    const source = "- ```\n  code\n  ```\n";
    expect(summary(source).map(({ kind, text }) => [kind, text])).toEqual([
      ["list-item", "-"],
      ["code", "```\ncode\n```"],
    ]);
    // The place runs up to where the code block starts.
    expect(pagePieces(source)[0]!.range).toEqual({ start: 0, end: 2 });
    // With the marker alone on its line, the place is that line.
    expect(pagePieces("-\n  ```\n  code\n  ```\n")[0]!.range).toEqual({ start: 0, end: 1 });
  });
});

describe("the same text rule", () => {
  test("takes off a list item's indent and the quote marks after the first line", () => {
    const source = "> - item\n>   ```\n>     indented\n>   ```\n";
    const start = source.indexOf("```");
    const end = source.lastIndexOf("```") + 3;
    expect(textWithoutContainers(source, { start, end })).toBe("```\n  indented\n```");
  });

  test("takes what a lazy line has", () => {
    const source = "> one\ntwo";
    expect(textWithoutContainers(source, { start: 2, end: source.length })).toBe("one\ntwo");
  });

  test("turns Windows line endings into \\n", () => {
    const source = "one\r\ntwo";
    expect(textWithoutContainers(source, { start: 0, end: source.length })).toBe("one\ntwo");
  });

  test("counts any list number or bullet as -, and drops a paragraph line's leading spaces", () => {
    const renumbered = "12. one\n    more";
    const bullet = "* one\n  more";
    expect(pieceText("list-item", renumbered, { start: 0, end: renumbered.length })).toBe(
      "- one\nmore",
    );
    expect(pieceText("list-item", bullet, { start: 0, end: bullet.length })).toBe("- one\nmore");
  });

  test("counts the spaces after a list marker as one", () => {
    const wide = "-   one";
    expect(pieceText("list-item", wide, { start: 0, end: wide.length })).toBe("- one");
  });

  test("takes off a tab as a list item's indent", () => {
    const code = (indent: string) => {
      const source = `- item\n\n${indent}\`\`\`\n${indent}code\n${indent}\`\`\`\n`;
      return pagePieces(source).find((piece) => piece.kind === "code")?.text;
    };
    expect(code("\t")).toBe("```\ncode\n```");
    expect(code("\t")).toBe(code("    "));
  });

  test("finds a quote mark past a numbered item's wider indent", () => {
    const quoted = (number: string) => {
      const indent = " ".repeat(number.length + 1);
      const source = `${number} > quote\n${indent}> more\n`;
      return pagePieces(source).find((piece) => piece.kind === "paragraph")?.text;
    };
    expect(quoted("9.")).toBe("quote\nmore");
    expect(quoted("10.")).toBe("quote\nmore");
  });

  test("keeps a code block's own indent", () => {
    const source = "    code\n      deeper";
    expect(pieceText("code", source, { start: 0, end: source.length })).toBe(source);
  });
});
