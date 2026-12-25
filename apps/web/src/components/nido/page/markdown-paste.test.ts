import { getSchema, type JSONContent } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { markdownToPasteContent } from "./markdown-paste";
import { pageExtensions } from "./page-schema";
import { childBlocks, editBlockData } from "./tiptap-to-page-blocks";

const schema = getSchema(pageExtensions());

/** What `markdown` pastes as, checked against the Page editor's schema. */
function pasted(markdown: string): JSONContent[] {
  const content = markdownToPasteContent(markdown);
  // A doc holds at least one block, so an empty paste has nothing to check.
  if (content.length > 0) schema.nodeFromJSON({ type: "doc", content }).check();
  return content;
}

const text = (value: string, ...marks: JSONContent["marks"] & object): JSONContent =>
  marks.length > 0 ? { type: "text", text: value, marks } : { type: "text", text: value };

const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

/** The mark on Markdown pasted as written, which a save writes back that way. */
const written = (kind: string) => ({ type: "nidoWritten", attrs: { kind } });

describe("markdownToPasteContent", () => {
  it("keeps headings, paragraphs and dividers as blocks", () => {
    expect(pasted("# Plan\n\nFirst line\nsecond line\n\n---\n\n###### Small")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Plan")] },
      paragraph(text("First line\nsecond line")),
      { type: "horizontalRule" },
      { type: "heading", attrs: { level: 6 }, content: [text("Small")] },
    ]);
  });

  it("keeps bold, italic, underline, strikethrough, inline code and web links as marks, nested too", () => {
    const link = {
      type: "nidoLink",
      attrs: { kind: "external", href: "https://a.example", title: "A" },
    };
    expect(
      pasted(
        '**bold *both*** <u>under **it**</u> ~~gone~~ `code` [**site**](https://a.example "A")\\\nnext',
      ),
    ).toEqual([
      paragraph(
        text("bold ", { type: "bold" }),
        text("both", { type: "bold" }, { type: "italic" }),
        text(" "),
        text("under ", { type: "underline" }),
        text("it", { type: "underline" }, { type: "bold" }),
        text(" "),
        text("gone", { type: "strike" }),
        text(" "),
        text("code", { type: "code" }),
        text(" "),
        text("site", link, { type: "bold" }),
        { type: "hardBreak" },
        text("next"),
      ),
    ]);
  });

  it("gives a text each mark once, when italic sits in italic or bold in bold", () => {
    const italic = { type: "italic" };
    const bold = { type: "bold" };
    expect(pasted("*a _b_ c*")).toEqual([
      paragraph(text("a ", italic), text("b", italic), text(" c", italic)),
    ]);
    expect(pasted("**a __b__ c**")).toEqual([
      paragraph(text("a ", bold), text("b", bold), text(" c", bold)),
    ]);
    expect(pasted("**a *b **c** d* e**")).toEqual([
      paragraph(
        text("a ", bold),
        text("b ", bold, italic),
        text("c", bold, italic),
        text(" d", bold, italic),
        text(" e", bold),
      ),
    ]);
    const link = {
      type: "nidoLink",
      attrs: { kind: "external", href: "https://a.example", title: null },
    };
    expect(pasted("*[a _b_](https://a.example)*")).toEqual([
      paragraph(text("a ", italic, link), text("b", italic, link)),
    ]);
  });

  it("reads Windows line endings as plain line breaks, in every block", () => {
    expect(pasted("# Title\r\n\r\none\r\ntwo\r\n\r\n- item\r\n  more")).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
      paragraph(text("one\ntwo")),
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph(text("item\nmore"))] }],
      },
    ]);
  });

  it("keeps bulleted, numbered and to-do lists, with nested lists and blocks", () => {
    expect(
      pasted("- one\n  - inner\n- two\n\n3. three\n4. four\n\n- [x] done\n- [ ] to do"),
    ).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              paragraph(text("one")),
              {
                type: "bulletList",
                content: [{ type: "listItem", content: [paragraph(text("inner"))] }],
              },
            ],
          },
          { type: "listItem", content: [paragraph(text("two"))] },
        ],
      },
      {
        type: "orderedList",
        attrs: { start: 3 },
        content: [
          { type: "listItem", content: [paragraph(text("three"))] },
          { type: "listItem", content: [paragraph(text("four"))] },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [paragraph(text("done"))] },
          { type: "taskItem", attrs: { checked: false }, content: [paragraph(text("to do"))] },
        ],
      },
    ]);
  });

  it("keeps a box as its text in a list where not every item has one", () => {
    expect(pasted("- [x] done\n- plain\n\n1. [ ] numbered")).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [paragraph(text("[x] "), text("done"))],
            attrs: { box: "[x] " },
          },
          { type: "listItem", content: [paragraph(text("plain"))] },
        ],
      },
      {
        type: "orderedList",
        attrs: { start: 1 },
        content: [
          {
            type: "listItem",
            content: [paragraph(text("[ ] "), text("numbered"))],
            attrs: { box: "[ ] " },
          },
        ],
      },
    ]);
  });

  it("a box kept as text goes back as a box when saved; text that only looks like one doesn't", () => {
    const [list] = pasted("- [x] done\n- \\[ ] plain");
    if (list === undefined) throw new Error("A list expected");
    expect(childBlocks(schema.nodeFromJSON(list)).map(editBlockData)).toEqual([
      { type: "list-item", checked: true, inline: [{ type: "text", value: "done" }] },
      { type: "list-item", checked: null, inline: [{ type: "text", value: "[ ] plain" }] },
    ]);
  });

  it("starts a list item with an empty paragraph when its first block isn't one", () => {
    const empty = { type: "paragraph" };
    const item = (...content: JSONContent[]) => ({ type: "listItem", content });
    const code = { type: "nidoCode", attrs: { language: "js" }, content: [text("let a = 1;")] };
    expect(pasted("- ```js\n  let a = 1;\n  ```\n- - inner")).toEqual([
      {
        type: "bulletList",
        content: [
          item(empty, code),
          item(empty, { type: "bulletList", content: [item(paragraph(text("inner")))] }),
        ],
      },
    ]);
    expect(pasted("1. # Title\n\n- > quoted\n\n* [x] done\n* ```\n  x\n  ```")).toEqual([
      {
        type: "orderedList",
        attrs: { start: 1 },
        content: [item(empty, { type: "heading", attrs: { level: 1 }, content: [text("Title")] })],
      },
      {
        type: "bulletList",
        content: [item(empty, { type: "blockquote", content: [paragraph(text("quoted"))] })],
      },
      {
        type: "bulletList",
        content: [
          { ...item(paragraph(text("[x] "), text("done"))), attrs: { box: "[x] " } },
          item(empty, { type: "nidoCode", attrs: { language: null }, content: [text("x")] }),
        ],
      },
    ]);
    expect(pasted("- ")).toEqual([{ type: "bulletList", content: [item(empty)] }]);
  });

  it("keeps quotes and code blocks, with the code's language and no fences", () => {
    expect(pasted("> Said\n>\n> - item\n\n```ts\nconst a = 1;\n```\n\n    indented")).toEqual([
      {
        type: "blockquote",
        content: [
          paragraph(text("Said")),
          {
            type: "bulletList",
            content: [{ type: "listItem", content: [paragraph(text("item"))] }],
          },
        ],
      },
      { type: "nidoCode", attrs: { language: "ts" }, content: [text("const a = 1;")] },
      { type: "nidoCode", attrs: { language: null }, content: [text("indented")] },
    ]);
  });

  it("pastes a line break written in a cell as a line break", () => {
    const [table] = pasted("| a | b |\n| - | - |\n| one<br>two<BR />three | x |");
    expect(table?.content?.[1]?.content?.[0]?.content).toEqual([
      paragraph(
        text("one"),
        { type: "hardBreak" },
        text("two"),
        { type: "hardBreak" },
        text("three"),
      ),
    ]);
  });

  it("pastes a table as a table: its header row, its alignments, short rows filled out", () => {
    const cell = (type: string, align: string | null, words: string): JSONContent => ({
      type,
      attrs: { align },
      content: [words === "" ? { type: "paragraph" } : paragraph(text(words))],
    });
    expect(pasted("| a | b |\n| :- | -: |\n| 1 | **2** |\n| 3 |")).toEqual([
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [cell("tableHeader", "left", "a"), cell("tableHeader", "right", "b")],
          },
          {
            type: "tableRow",
            content: [
              cell("tableCell", "left", "1"),
              {
                type: "tableCell",
                attrs: { align: "right" },
                content: [paragraph(text("2", { type: "bold" }))],
              },
            ],
          },
          {
            type: "tableRow",
            content: [cell("tableCell", "left", "3"), cell("tableCell", "right", "")],
          },
        ],
      },
    ]);
  });

  // Vitest loads micromark's development build, which checks each tokenizer step; a colon fence
  // once failed one of those checks there, though never on the server.
  it("pastes callouts, HTML and colon fences as their Markdown lines, as written", () => {
    const callout = "> [!NOTE] Title\n> Body";
    const html = "<div>\nhi\n</div>";
    const fence = ":::{note}\nInside\n:::";
    expect(pasted([callout, html, fence].join("\n\n"))).toEqual([
      paragraph(text(callout)),
      paragraph(text(html)),
      paragraph(text(fence)),
    ]);
  });

  it("pastes images, wiki links and links with no web address as written, marked so", () => {
    expect(
      pasted("See ![cat](cat.png), [[Plan#Goals|the plan]], [notes](notes/a.md) and [top](#top)."),
    ).toEqual([
      paragraph(
        text("See "),
        text("![cat](cat.png)", written("image")),
        text(", "),
        text("[[Plan#Goals|the plan]]", written("wiki-link")),
        text(", "),
        text("[notes](notes/a.md)", written("html")),
        text(" and "),
        text("[top](#top)", written("html")),
        text("."),
      ),
    ]);
  });

  it("pastes inline HTML as written, marked so", () => {
    expect(pasted("Press <kbd>K</kbd>.")).toEqual([
      paragraph(
        text("Press "),
        text("<kbd>", written("html")),
        text("K"),
        text("</kbd>", written("html")),
        text("."),
      ),
    ]);
  });

  it("a save sends what was pasted as written as its source, in bold too", () => {
    const [pastedParagraph] = pasted("See **[[notes]]** and ![cat](cat.png) [a](a.md).");
    if (pastedParagraph === undefined) throw new Error("A paragraph expected");
    expect(editBlockData(schema.nodeFromJSON(pastedParagraph))).toEqual({
      type: "paragraph",
      inline: [
        { type: "text", value: "See " },
        { type: "strong", children: [{ type: "wiki-link", source: "[[notes]]" }] },
        { type: "text", value: " and " },
        { type: "image", source: "![cat](cat.png)" },
        { type: "text", value: " " },
        { type: "html", source: "[a](a.md)" },
        { type: "text", value: "." },
      ],
    });
  });

  it("never makes a link that runs code, opens an Office app or names a file on the computer", () => {
    const links = "[a](javascript:alert(1)) [b](ms-word:ofe|u|x) [c](file:///etc/hosts)";
    const shown = pasted(`**${links}**`);
    expect(JSON.stringify(shown)).not.toContain("nidoLink");
    expect(shown).toEqual([
      paragraph(
        text("[a](javascript:alert(1))", { type: "bold" }),
        text(" ", { type: "bold" }),
        text("[b](ms-word:ofe|u|x)", { type: "bold" }),
        text(" ", { type: "bold" }),
        text("[c](file:///etc/hosts)", { type: "bold" }),
      ),
    ]);
  });

  it("leaves out a block's ID comment, so a pasted block is a new one", () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000000 -->";
    expect(pasted(`${id}\n# Plan\n\n${id}\n<div>\nhi\n</div>`)).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [text("Plan")] },
      paragraph(text("<div>\nhi\n</div>")),
    ]);
  });

  it("keeps Windows line endings out of text pasted as written", () => {
    expect(pasted("> [!NOTE]\r\n> Body\r\n> more")).toEqual([
      paragraph(text("> [!NOTE]\n> Body\n> more")),
    ]);
  });

  it("pastes nothing for empty or blank text", () => {
    expect(pasted("")).toEqual([]);
    expect(pasted("  \n\n")).toEqual([]);
  });
});
