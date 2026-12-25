import { describe, expect, test } from "bun:test";
import type { EditBlock, EditInline } from "../content-contract.js";
import type { ParsedBlock, ParsedInline } from "../markdown/markdown-parser.js";
import { readMarkdownBlocks } from "../markdown-reader.js";
import { inlineText, writeBlock, type BlockWriterContext } from "./block-writer.js";
import { NIDO_MARKDOWN_STYLE } from "./markdown-style.js";

/** Inline content as a short outline: `u(text "b")` for underline around the text "b". */
function outline(items: ParsedInline[]): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "text":
        case "code":
        case "html":
          return `${item.type} ${JSON.stringify(item.value)}`;
        case "underline":
          return `u(${outline(item.children)})`;
        case "emphasis":
        case "strong":
        case "strike":
        case "link":
          return `${item.type}(${outline(item.children)})`;
        default:
          return item.type;
      }
    })
    .join(", ");
}

/** The first block that has inline content, depth first. */
function firstInline(blocks: ParsedBlock[]): ParsedInline[] {
  for (const block of blocks) {
    if (block.inline && block.inline.length > 0) return block.inline;
    const inner = firstInline(block.children);
    if (inner.length > 0) return inner;
  }
  return [];
}

const read = (markdown: string) => outline(firstInline(readMarkdownBlocks(markdown)));

describe("reading <u>", () => {
  test.each([
    ["around text", "a <u>b</u> c", 'text "a ", u(text "b"), text " c"'],
    ["inside bold", "**<u>b</u>**", 'strong(u(text "b"))'],
    ["around bold and text", "<u>**b** c</u>", 'u(strong(text "b"), text " c")'],
    ["around a link", "<u>[a](x.md)</u>", 'u(link(text "a"))'],
    ["inside a link", "[<u>a</u>](x.md)", 'link(u(text "a"))'],
    ["across a soft break", "<u>a\nb</u>", 'u(text "a\\nb")'],
    ["inside another", "<u><u>a</u> b</u>", 'u(u(text "a"), text " b")'],
  ])("%s", (_, markdown, expected) => {
    expect(read(markdown)).toBe(expected);
  });

  test.each([
    ["unclosed", "<u>a", 'html "<u>", text "a"'],
    ["closed without opening", "a</u>", 'text "a", html "</u>"'],
    ["around nothing", "<u></u>", 'html "<u>", html "</u>"'],
    ["in capitals", "<U>a</U>", 'html "<U>", text "a", html "</U>"'],
    ["with an attribute", '<u class="x">a</u>', 'html "<u class=\\"x\\">", text "a", html "</u>"'],
    [
      "across a mark's edge",
      "*a <u>b* c</u>",
      'emphasis(text "a ", html "<u>", text "b"), text " c", html "</u>"',
    ],
  ])("stays HTML: %s", (_, markdown, expected) => {
    expect(read(markdown)).toBe(expected);
  });

  test("its range runs from <u> to </u>", () => {
    const markdown = "a <u>b</u> c";
    const [, underline] = firstInline(readMarkdownBlocks(markdown));
    expect(underline?.type).toBe("underline");
    expect(markdown.slice(underline?.range.start, underline?.range.end)).toBe("<u>b</u>");
  });

  test("in a table's cell", () => {
    expect(read("| <u>a</u> |\n| - |\n| b |")).toBe('u(text "a")');
  });

  test("in a callout's body and title", () => {
    expect(read("> [!NOTE] <u>Title</u>\n> Body")).toBe('u(text "Title")');
    expect(read("> [!NOTE]\n> <u>Body</u>")).toEndWith('u(text "Body")');
  });
});

const context: BlockWriterContext = {
  style: NIDO_MARKDOWN_STYLE,
  keptText: (key) => `kept ${key}`,
  idComment: () => null,
  listShape: () => null,
  keptItem: (key) => ({ comment: null, body: `- kept ${key}` }),
  tableLines: () => {
    throw new Error("No table here.");
  },
  calloutOpening: () => null,
  calloutReadFrom: () => null,
  namedBlockReadFrom: () => null,
  namedBlockOpening: () => null,
  sourceFence: () => null,
  openingRest: () => null,
};

const text = (value: string): EditInline => ({ type: "text", value });
const u = (...children: EditInline[]): EditInline => ({ type: "underline", children });
const paragraph = (...inline: EditInline[]): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline },
  continues: null,
  children: [],
});
const write = (...inline: EditInline[]) => writeBlock(paragraph(...inline), context);

describe("writing underline", () => {
  test.each<[string, EditInline[], string]>([
    ["around text", [text("a "), u(text("b")), text(" c")], "a <u>b</u> c"],
    [
      "inside bold, written around it",
      [{ type: "strong", children: [u(text("b"))] }],
      "<u>**b**</u>",
    ],
    ["around bold", [u({ type: "strong", children: [text("b")] })], "<u>**b**</u>"],
    [
      "around a link",
      [u({ type: "link", href: "x.md", title: null, children: [text("a")] })],
      "<u>[a](x.md)</u>",
    ],
    ["around nothing, dropped", [text("a"), u()], "a"],
    ["its spaces at the end dropped", [text("a "), u(text("b  "))], "a <u>b</u>"],
  ])("%s", (_, inline, expected) => {
    expect(write(...inline)).toBe(expected);
  });

  test("the tags typed as text are written so they read back as text", () => {
    const written = write(text("type <u>this</u>"));
    expect(read(written)).toBe('text "type <u>this</u>"');
  });

  test.each<[string, EditInline[], string, string]>([
    [
      // A mark's signs next to a tag can't open or close it between letters, so underline is
      // written around the others there.
      "inside bold between letters",
      [text("a"), { type: "strong", children: [u(text("x"))] }, text("b")],
      "a<u>**x**</u>b",
      'text "a", u(strong(text "x")), text "b"',
    ],
    [
      "inside strikethrough between letters",
      [text("t"), { type: "strike", children: [u(text("ram"))] }, text(" tickets")],
      "t<u>~~ram~~</u> tickets",
      'text "t", u(strike(text "ram")), text " tickets"',
    ],
    [
      "inside bold, italic and strikethrough between letters",
      [
        text("a"),
        {
          type: "strong",
          children: [
            { type: "emphasis", children: [{ type: "strike", children: [u(text("x"))] }] },
          ],
        },
        text("b"),
      ],
      "a<u>***~~x~~***</u>b",
      'text "a", u(emphasis(strong(strike(text "x")))), text "b"',
    ],
    [
      "around italic between letters",
      [text("a"), u({ type: "emphasis", children: [text("x")] }), text("b")],
      "a<u>*x*</u>b",
      'text "a", u(emphasis(text "x")), text "b"',
    ],
    [
      "with a line break inside",
      [u(text("a"), { type: "break" }, text("b"))],
      "<u>a\\\nb</u>",
      'u(text "a", break, text "b")',
    ],
  ])("reads back the same: %s", (_, inline, written, readBack) => {
    expect(write(...inline)).toBe(written);
    expect(read(written)).toBe(readBack);
  });

  test("in a table's cell, written by the same writer", () => {
    expect(inlineText([u(text("a"))], NIDO_MARKDOWN_STYLE)).toBe("<u>a</u>");
  });
});
