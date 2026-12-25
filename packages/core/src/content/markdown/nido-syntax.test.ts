import { describe, expect, test } from "bun:test";
import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { nidoSyntax, nidoSyntaxFromMarkdown } from "./nido-syntax.js";

function parse(source: string): Root {
  return fromMarkdown(source, {
    extensions: [nidoSyntax()],
    mdastExtensions: [nidoSyntaxFromMarkdown()],
  });
}

/** Node types, with fences as `name(...)` and wiki links as `[[target|label]]`. */
function outline(node: Nodes): string {
  if (node.type === "wikiLink")
    return `[[${node.value}${node.label === null ? "" : `|${node.label}`}]]`;
  if (node.type === "text") return JSON.stringify(node.value);
  const children = "children" in node ? node.children.map(outline).join(" ") : "";
  if (node.type === "colonFence") {
    return `${node.name}${node.closed ? "" : "!"}(${children})`;
  }
  return children ? `${node.type}(${children})` : node.type;
}

const outlineOf = (source: string) => parse(source).children.map(outline);

describe("colon fences", () => {
  test("give the name, options and colon count, with the body as Markdown", () => {
    const [fence] = parse(":::{note} A title  \n# Heading\n\nText\n:::\n").children;
    expect(fence).toMatchObject({
      type: "colonFence",
      name: "note",
      options: "A title",
      colons: 3,
    });
    expect(outline(fence!)).toBe('note(heading("Heading") paragraph("Text"))');
  });

  test("nest by colon count, and close with at least as many colons", () => {
    expect(outlineOf("::::{outer}\n:::{inner}\nText\n:::\n::::::\nAfter\n")).toEqual([
      'outer(inner(paragraph("Text")))',
      'paragraph("After")',
    ]);
  });

  test("an unclosed fence runs to the end of its parent", () => {
    expect(outlineOf("::::{outer}\n:::{inner}\nText\n::::\n")).toEqual([
      'outer(inner!(paragraph("Text")))',
    ]);
    expect(outlineOf(":::{open}\nText\n")).toEqual(['open!(paragraph("Text"))']);
  });

  test("work inside list items and quotes", () => {
    expect(outlineOf("- item\n\n  :::{tip}\n  Inside\n  :::\n")).toEqual([
      'list(listItem(paragraph("item") tip(paragraph("Inside"))))',
    ]);
    expect(outlineOf("> :::{tip}\n> Quoted\n> :::\n")).toEqual([
      'blockquote(tip(paragraph("Quoted")))',
    ]);
  });

  test("interrupt a paragraph", () => {
    expect(outlineOf("Text\n:::{tip}\nInside\n:::\n")).toEqual([
      'paragraph("Text")',
      'tip(paragraph("Inside"))',
    ]);
  });

  test("allow up to three spaces before the closing line", () => {
    expect(outlineOf(":::{tip}\nInside\n   :::\nAfter\n")).toEqual([
      'tip(paragraph("Inside"))',
      'paragraph("After")',
    ]);
  });

  test("need three colons and a {name}", () => {
    expect(outlineOf("::{tip}\n")).toEqual(['paragraph("::{tip}")']);
    expect(outlineOf(":::tip\n")).toEqual(['paragraph(":::tip")']);
    expect(outlineOf(":::{}\n")).toEqual(['paragraph(":::{}")']);
    expect(outlineOf(":::{two words}\n")).toEqual(['paragraph(":::{two words}")']);
  });
});

describe("wiki links", () => {
  test("take a target and an optional label", () => {
    expect(outlineOf("See [[notes]] and [[planning/tasks.md|Tasks]].")).toEqual([
      'paragraph("See " [[notes]] " and " [[planning/tasks.md|Tasks]] ".")',
    ]);
  });

  test("take an escaped bar as the separator, and keep any other backslash in the target", () => {
    expect(outlineOf("[[notes\\|Notes]] [[a\\b]] [[a\\]]")).toEqual([
      'paragraph([[notes|Notes]] " " [[a\\b]] " " [[a\\]])',
    ]);
  });

  test("aren't read inside code", () => {
    expect(outlineOf("`[[code]]`")).toEqual(["paragraph(inlineCode)"]);
  });

  test("stay text when blank, or when the brackets don't close on the line", () => {
    for (const source of [
      "[[]]",
      "[[ ]]",
      "[[a|]]",
      "[[a|  ]]",
      "[[\\|a]]",
      "[[a]b]]",
      "[[a\nb]]",
    ]) {
      expect(JSON.stringify(parse(source))).not.toContain('"wikiLink"');
    }
  });

  test("leave ordinary links alone", () => {
    expect(outlineOf("[a](b) and [[c]]")).toEqual(['paragraph(link("a") " and " [[c]])']);
  });
});
