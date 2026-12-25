import type {
  BlockData,
  LinkTarget,
  PageBlock,
  PageDocument,
  PageInline,
  SourceKind,
} from "@nido/core/content-contract";
import { Editor, generateJSON, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import {
  countBlocks,
  pageDocumentToTiptap,
  sourceLabel,
  type PageLinks,
} from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";

const range = { start: 0, end: 1 };

const block = (key: string, data: BlockData, children: PageBlock[] = []): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children,
});

const text = (value: string): PageInline => ({ type: "text", value, range });

const pageOf = (...blocks: PageBlock[]): PageDocument => ({
  schema: "nido.page-document.v1",
  pageId: null,
  revision: "r",
  text: "",
  bom: false,
  writable: true,
  frontmatter: { start: 0, end: 10 },
  metadata: { role: null, issues: [] },
  blocks,
});

const links: PageLinks = {
  item: ({ path, fragment }) => ({
    href: `/demo/at/${path}${fragment ? "#x" : ""}`,
    route: `/at/${path}`,
  }),
  raw: (path) => `/raw/${path}`,
};

/** The Tiptap nodes `blocks` become. */
const nodes = (...blocks: PageBlock[]) => pageDocumentToTiptap(pageOf(...blocks), links).content;

/** The Tiptap nodes `blocks` become, in a Page whose text is `pageText`. */
const nodesIn = (pageText: string, ...blocks: PageBlock[]) =>
  pageDocumentToTiptap({ ...pageOf(...blocks), text: pageText }, links).content;

/** The one block `data` becomes, without the attributes every block carries. */
/** HTML shown as its source. */
const html = (source: string): BlockData => ({
  type: "opaque",
  reason: "html",
  source,
  kind: { type: "html" },
  text: source,
});

function only(data: BlockData, children: PageBlock[] = []): JSONContent | undefined {
  return nodes(block("b0", data, children))?.[0];
}

const attrs = { key: "b0", blockId: null, range };
/** A locked block's attributes, in a Page without text. */
const lockedAttrs = { ...attrs, exact: "", front: "" };

describe("pageDocumentToTiptap", () => {
  it("carries each block's key, ID and range, and leaves the frontmatter out", () => {
    const withId = { ...block("b0", { type: "paragraph", inline: [text("Hi")] }), id: "abc" };
    expect(pageDocumentToTiptap(pageOf(withId), links)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { key: "b0", blockId: "abc", range },
          content: [{ type: "text", text: "Hi" }],
        },
      ],
    });
  });

  it("gives an empty Page one empty paragraph", () => {
    expect(nodes()).toEqual([{ type: "paragraph" }]);
  });

  it("heading: its level and anchor", () => {
    expect(only({ type: "heading", depth: 2, anchor: "goals", inline: [text("Goals")] })).toEqual({
      type: "heading",
      attrs: { ...attrs, level: 2, anchor: "goals" },
      content: [{ type: "text", text: "Goals" }],
    });
  });

  it("paragraph: marks nest, inline code keeps the marks around it, and breaks become hard breaks", () => {
    const inline: PageInline[] = [
      {
        type: "strong",
        range,
        children: [
          text("bold "),
          { type: "emphasis", range, children: [{ type: "code", value: "x", range }] },
        ],
      },
      { type: "break", range },
      { type: "strike", range, children: [text("gone")] },
      { type: "underline", range, children: [text("under")] },
      { type: "html", value: "<kbd>", range: { start: 0, end: 5 } },
      text(""),
    ];
    const paragraph = block("b0", { type: "paragraph", inline });
    expect(nodesIn("<kbd>", paragraph)?.[0]?.content).toEqual([
      { type: "text", text: "bold ", marks: [{ type: "bold" }] },
      {
        type: "text",
        text: "x",
        marks: [{ type: "bold" }, { type: "italic" }, { type: "code" }],
      },
      { type: "hardBreak" },
      { type: "text", text: "gone", marks: [{ type: "strike" }] },
      { type: "text", text: "under", marks: [{ type: "underline" }] },
      { type: "nidoHtml", attrs: { source: "<kbd>" } },
    ]);
  });

  it("links: each kind, and no title for a nido: link, which is kept as written", () => {
    const link = (target: LinkTarget, title: string | null = null): PageInline => ({
      type: "link",
      href: "x",
      title,
      rawTitle: title,
      link: target,
      children: [text("t")],
      range,
    });
    const inline: PageInline[] = [
      link(
        {
          kind: "item",
          nestId: "n",
          path: "areas/health",
          id: "i",
          fragment: { kind: "heading", anchor: "a" },
        },
        "nido:i",
      ),
      link({ kind: "fragment", fragment: { kind: "block", blockId: "blk" } }),
      link({ kind: "external", href: "https://example.com" }, "Example"),
      link({ kind: "broken", reason: "not-found", raw: "../gone" }),
    ];
    const written = { rawHref: "x", rawTitle: null };
    expect(
      only({ type: "paragraph", inline })?.content?.map((node) => [node.text, node.marks]),
    ).toEqual([
      [
        "t",
        [
          {
            type: "nidoLink",
            attrs: {
              kind: "item",
              href: "/demo/at/areas/health#x",
              route: "/at/areas/health",
              path: "areas/health",
              itemId: "i",
              title: null,
              rawHref: "x",
              rawTitle: "nido:i",
            },
          },
        ],
      ],
      [
        "t",
        [{ type: "nidoLink", attrs: { kind: "fragment", href: "#blk", title: null, ...written } }],
      ],
      [
        "t",
        [
          {
            type: "nidoLink",
            attrs: {
              kind: "external",
              href: "https://example.com",
              title: "Example",
              rawHref: "x",
              rawTitle: "Example",
            },
          },
        ],
      ],
      [
        "t",
        [
          {
            type: "nidoLink",
            attrs: { kind: "broken", title: "No item at this link.", ...written },
          },
        ],
      ],
    ]);
  });

  it("wiki link: one node with its label, where it goes, and its source", () => {
    const source = "[[areas/notes|Notes]]";
    const wiki: PageInline = {
      type: "wiki-link",
      target: "areas/notes",
      label: "Notes",
      range: { start: 0, end: source.length },
      link: { kind: "item", nestId: "n", path: "areas/notes", id: null, fragment: null },
    };
    const strong: PageInline = { type: "strong", range, children: [wiki] };
    expect(
      nodesIn(source, block("b0", { type: "paragraph", inline: [strong] }))?.[0]?.content,
    ).toEqual([
      {
        type: "nidoWikiLink",
        marks: [{ type: "bold" }],
        attrs: {
          kind: "item",
          href: "/demo/at/areas/notes",
          route: "/at/areas/notes",
          path: "areas/notes",
          itemId: null,
          title: null,
          label: "Notes",
          source,
        },
      },
    ]);
    const unlabelled = { ...wiki, label: null };
    expect(
      nodesIn(source, block("b0", { type: "paragraph", inline: [unlabelled] }))?.[0]?.content?.[0]
        ?.attrs?.label,
    ).toBe("areas/notes");
  });

  it("images: a Nest file loads from the API, one elsewhere doesn't load, a broken one says why", () => {
    const source = "![Alt](x)";
    const image = (link: LinkTarget): PageInline => ({
      type: "image",
      src: "x",
      alt: "Alt",
      link,
      range: { start: 0, end: source.length },
    });
    const inline = [
      image({ kind: "item", nestId: "n", path: "pics/a.png", id: null, fragment: null }),
      image({ kind: "external", href: "https://example.com/a.png" }),
      image({ kind: "broken", reason: "outside-nest", raw: "../../a.png" }),
    ];
    expect(nodesIn(source, block("b0", { type: "paragraph", inline }))?.[0]?.content).toEqual([
      { type: "nidoImage", attrs: { src: "/raw/pics/a.png", alt: "Alt", source } },
      { type: "nidoImage", attrs: { href: "https://example.com/a.png", alt: "Alt", source } },
      {
        type: "nidoImage",
        attrs: { alt: "Alt", title: "This link points outside the Nest.", source },
      },
    ]);
  });

  const item = (key: string, checked: boolean | null, children: PageBlock[] = []) =>
    block(key, { type: "list-item", checked, inline: [text(key)] }, children);

  it("list: bullet and ordered lists, with each item's first paragraph and its other blocks", () => {
    const nested = block("b0.0.1", { type: "list", ordered: true, start: 3, marker: "." }, [
      item("b0.0.1.0", null),
    ]);
    expect(
      only({ type: "list", ordered: false, start: null, marker: "-" }, [
        item("b0.0", null, [nested]),
      ]),
    ).toMatchInlineSnapshot(`
      {
        "attrs": {
          "blockId": null,
          "key": "b0",
          "marker": "-",
          "range": {
            "end": 1,
            "start": 0,
          },
        },
        "content": [
          {
            "attrs": {
              "blockId": null,
              "box": null,
              "key": "b0.0",
              "range": {
                "end": 1,
                "start": 0,
              },
            },
            "content": [
              {
                "content": [
                  {
                    "text": "b0.0",
                    "type": "text",
                  },
                ],
                "type": "paragraph",
              },
              {
                "attrs": {
                  "blockId": null,
                  "key": "b0.0.1",
                  "marker": ".",
                  "range": {
                    "end": 1,
                    "start": 0,
                  },
                  "start": 3,
                },
                "content": [
                  {
                    "attrs": {
                      "blockId": null,
                      "box": null,
                      "key": "b0.0.1.0",
                      "range": {
                        "end": 1,
                        "start": 0,
                      },
                    },
                    "content": [
                      {
                        "content": [
                          {
                            "text": "b0.0.1.0",
                            "type": "text",
                          },
                        ],
                        "type": "paragraph",
                      },
                    ],
                    "type": "listItem",
                  },
                ],
                "type": "orderedList",
              },
            ],
            "type": "listItem",
          },
        ],
        "type": "bulletList",
      }
    `);
  });

  it("list: a task list when every item has a box, else the boxes stay as text", () => {
    const tasks = only({ type: "list", ordered: false, start: null, marker: "-" }, [
      item("b0.0", true),
      item("b0.1", false),
    ]);
    expect(tasks?.type).toBe("taskList");
    expect(tasks?.content?.map((node) => [node.type, node.attrs?.checked])).toEqual([
      ["taskItem", true],
      ["taskItem", false],
    ]);

    const mixed = only({ type: "list", ordered: false, start: null, marker: "-" }, [
      item("b0.0", true),
      item("b0.1", null),
    ]);
    expect(mixed?.type).toBe("bulletList");
    expect(mixed?.content?.map((node) => node.content?.[0]?.content)).toEqual([
      [
        { type: "text", text: "[x] " },
        { type: "text", text: "b0.0" },
      ],
      [{ type: "text", text: "b0.1" }],
    ]);
  });

  it("quote: its blocks, or an empty paragraph", () => {
    const paragraph = block("b0.0", { type: "paragraph", inline: [text("Said")] });
    expect(only({ type: "quote" }, [paragraph])?.content?.[0]?.attrs?.key).toBe("b0.0");
    expect(only({ type: "quote" })).toEqual({
      type: "blockquote",
      attrs,
      content: [{ type: "paragraph" }],
    });
  });

  it("callout: its kind, its title line, empty when it has none, and its body, or an empty paragraph with neither", () => {
    const body = block("b0.0", { type: "paragraph", inline: [text("Body")] });
    expect(
      only({ type: "callout", kind: "warning", title: [text("Careful")] }, [body]),
    ).toMatchObject({
      type: "callout",
      attrs: { ...attrs, kind: "warning" },
      content: [
        { type: "calloutTitle", content: [{ type: "text", text: "Careful" }] },
        { type: "paragraph", attrs: { key: "b0.0" } },
      ],
    });
    expect(only({ type: "callout", kind: "note", title: [] })?.content).toEqual([
      { type: "calloutTitle" },
      { type: "paragraph" },
    ]);
    expect(only({ type: "callout", kind: "note", title: [] }, [body])?.content).toMatchObject([
      { type: "calloutTitle" },
      { type: "paragraph", attrs: { key: "b0.0" } },
    ]);
    expect(only({ type: "callout", kind: "note", title: [text("Only")] })?.content).toEqual([
      { type: "calloutTitle", content: [{ type: "text", text: "Only" }] },
    ]);
  });

  it("colon fence: its name, argument and content, or an empty paragraph", () => {
    const body = block("b0.0", { type: "paragraph", inline: [text("Body")] });
    expect(only({ type: "colon-fence", name: "warning", argument: "Read first" }, [body])).toEqual({
      type: "colonFence",
      attrs: { ...lockedAttrs, name: "warning", argument: "Read first" },
      content: [
        expect.objectContaining({
          type: "paragraph",
          attrs: expect.objectContaining({ key: "b0.0" }),
        }),
      ],
    });
    expect(only({ type: "colon-fence", name: "custom", argument: null })?.content).toEqual([
      { type: "paragraph" },
    ]);
  });

  it("colon fence: drawn with its name as the label, its argument as the title, and no accent", () => {
    const body = [block("b0.0", { type: "paragraph", inline: [text("Body")] })];
    const draw = (name: string, argument: string | null) => {
      const document = pageOf(block("b0", { type: "colon-fence", name, argument }, body));
      const shown = new Editor({
        extensions: pageExtensions(),
        content: pageDocumentToTiptap(document, links),
        editable: false,
      });
      const aside = shown.view.dom.querySelector("aside");
      const result = {
        className: aside?.className,
        label: aside?.querySelector(".nido-callout-kind")?.textContent,
        title: aside?.querySelector(".nido-callout-title")?.textContent ?? null,
        body: aside?.querySelector("[data-fence-body]")?.textContent,
      };
      shown.destroy();
      return result;
    };
    expect(draw("recipe", "Pancakes")).toEqual({
      className: "nido-callout nido-fence-plain",
      label: "Recipe",
      title: "Pancakes",
      body: "Body",
    });
    expect(draw("custom", null)).toMatchObject({ label: "Custom", title: null });
  });

  it("code: its language, and its code as text", () => {
    expect(only({ type: "code", lang: "ts", text: "const a = 1;\n" })).toEqual({
      type: "nidoCode",
      attrs: { ...attrs, language: "ts" },
      content: [{ type: "text", text: "const a = 1;\n" }],
    });
    expect(only({ type: "code", lang: null, text: "" })).toEqual({
      type: "nidoCode",
      attrs: { ...attrs, language: null },
      content: [],
    });
  });

  it("table: a header row, then body rows, each cell aligned as its column", () => {
    const table = only({
      type: "table",
      align: ["left", null],
      editable: true,
      rows: [
        [[text("A")], [text("B")]],
        [[text("1")], []],
      ],
    });
    expect(table?.content?.map((row) => row.content?.map((cell) => cell.type))).toEqual([
      ["tableHeader", "tableHeader"],
      ["tableCell", "tableCell"],
    ]);
    expect(table?.content?.[1]?.content?.map((cell) => [cell.attrs, cell.content])).toEqual([
      [{ align: "left" }, [{ type: "paragraph", content: [{ type: "text", text: "1" }] }]],
      [{ align: null }, [{ type: "paragraph" }]],
    ]);
  });

  it("thematic break and opaque blocks", () => {
    expect(only({ type: "thematic-break" })).toEqual({ type: "horizontalRule", attrs });
    const source = "<details>\n</details>";
    expect(only(html(source))).toEqual({
      type: "opaque",
      attrs: { ...lockedAttrs, label: "HTML", name: null },
      content: [{ type: "text", text: source }],
    });
  });

  it("a block shown as source shows a closed fence's body and keeps its name; another kind's whole source", () => {
    const fence = (name: string, text: string): BlockData => ({
      type: "opaque",
      reason: "unsupported-syntax",
      source: `:::{${name}}\n${text}\n:::`,
      kind: { type: "fence", name },
      text,
    });
    expect(only(fence("Math", "e = mc^2"))).toEqual({
      type: "opaque",
      attrs: { ...lockedAttrs, label: "Math", name: "Math" },
      content: [{ type: "text", text: "e = mc^2" }],
    });
    // An empty body is an empty block.
    expect(only(fence("mermaid", ""))?.content).toEqual([]);
    const broken: BlockData = {
      type: "opaque",
      reason: "malformed-fence",
      source: ":::{math}\nx",
      kind: { type: "broken-fence", name: "math" },
      text: ":::{math}\nx",
    };
    expect(only(broken)).toEqual({
      type: "opaque",
      attrs: { ...lockedAttrs, label: "Math", name: null },
      content: [{ type: "text", text: ":::{math}\nx" }],
    });
  });

  it("labels a source block by its kind, a fence by its name in any case, an unknown name as written", () => {
    const labelOf = (kind: SourceKind) =>
      sourceLabel({ type: "opaque", reason: "unsupported-syntax", source: "", kind, text: "" });
    expect(labelOf({ type: "html" })).toBe("HTML");
    expect(labelOf({ type: "footnote" })).toBe("Footnote");
    expect(labelOf({ type: "link-definition" })).toBe("Link definition");
    expect(labelOf({ type: "other" })).toBe("Source");
    const fences: [string, string][] = [
      ["math", "Math"],
      ["MERMAID", "Diagram"],
      ["code", "Code"],
      ["Code-Block", "Code"],
      ["code-cell", "Code"],
      ["sourcecode", "Code"],
      ["csv-table", "CSV table"],
      ["raw", "Raw"],
      ["eval-rst", "reStructuredText"],
      ["toctree", "toctree"],
    ];
    for (const [name, label] of fences) {
      expect(labelOf({ type: "fence", name })).toBe(label);
      expect(labelOf({ type: "broken-fence", name })).toBe(label);
    }
  });

  it("a block the editor can't edit keeps its exact text and the text in front of it", () => {
    const pageText = "- item\n\n  | a |\n  | - |\n";
    const table: BlockData = {
      type: "table",
      align: [null],
      editable: false,
      rows: [[[text("a")]]],
    };
    const tableBlock = { ...block("b0.0.0", table), range: { start: 10, end: 23 } };
    const list = block("b0", { type: "list", ordered: false, start: null, marker: "-" }, [
      block("b0.0", { type: "list-item", checked: null, inline: [text("item")] }, [tableBlock]),
    ]);
    const shown = nodesIn(pageText, list)?.[0]?.content?.[0]?.content?.[1];
    expect(shown?.type).toBe("table");
    expect(shown?.attrs).toMatchObject({ exact: "| a |\n  | - |", front: "  " });
  });

  it("counts nested blocks", () => {
    expect(
      countBlocks([
        block("b0", { type: "list", ordered: false, start: null, marker: "-" }, [
          item("b0.0", null),
        ]),
        block("b1", { type: "thematic-break" }),
      ]),
    ).toBe(3);
  });
});

describe("a Page read back from its DOM", () => {
  let editor: Editor | undefined;
  afterEach(() => editor?.destroy());

  /**
   * The editor's DOM as HTML, without the line break the editor puts in an empty line to give it
   * height. The editor leaves those out when it reads its own DOM.
   */
  const htmlOf = (shown: Editor) =>
    shown.view.dom.innerHTML.replaceAll('<br class="ProseMirror-trailingBreak">', "");

  /** Every block key in `node`'s tree. */
  const keysOf = (node: JSONContent): unknown[] => [
    ...(typeof node.attrs?.key === "string" ? [node.attrs.key] : []),
    ...(node.content ?? []).flatMap(keysOf),
  ];

  it("keeps what a save sends back: wiki links, inline HTML, images, links, locked blocks and boxes", () => {
    const pageText = '[[notes]] <kbd> ![a](a.png) [t](x "nido:i")\n\n<details>\n</details>\n';
    const at = (source: string) => {
      const start = pageText.indexOf(source);
      return { start, end: start + source.length };
    };
    const inline: PageInline[] = [
      {
        type: "wiki-link",
        target: "notes",
        label: null,
        range: at("[[notes]]"),
        link: { kind: "item", nestId: "n", path: "notes", id: null, fragment: null },
      },
      { type: "html", value: "<kbd>", range: at("<kbd>") },
      {
        type: "image",
        src: "a.png",
        alt: "a",
        range: at("![a](a.png)"),
        link: { kind: "item", nestId: "n", path: "a.png", id: null, fragment: null },
      },
      {
        type: "link",
        href: "x",
        title: null,
        rawTitle: "nido:i",
        link: { kind: "external", href: "x" },
        children: [text("t")],
        range,
      },
    ];
    const opaque = html("<details>\n</details>");
    const document = {
      ...pageOf(
        block("b0", { type: "paragraph", inline }),
        { ...block("b1", opaque), range: at("<details>\n</details>") },
        // A list of mixed items, whose box shows as text and is marked on its item.
        block("b2", { type: "list", ordered: false, start: null, marker: "-" }, [
          block("b2.0", { type: "list-item", checked: true, inline: [text("done")] }),
          block("b2.1", { type: "list-item", checked: null, inline: [text("plain")] }),
        ]),
      ),
      text: pageText,
    };
    editor = new Editor({
      extensions: pageExtensions(),
      content: pageDocumentToTiptap(document, links),
      editable: false,
    });
    const shown = editor.getJSON();
    expect(generateJSON(htmlOf(editor), pageExtensions())).toEqual(shown);
    expect(JSON.stringify(shown)).toContain('"rawTitle":"nido:i"');
    expect(JSON.stringify(shown)).toContain('"exact":"<details>\\n</details>"');
    expect(JSON.stringify(shown)).toContain('"box":"[x] "');
  });

  it("keeps a callout's title, and its empty title line, as its title", () => {
    const body = [block("b0.0", { type: "paragraph", inline: [text("Body")] })];
    for (const title of [[text("Careful")], []]) {
      const document = pageOf(block("b0", { type: "callout", kind: "tip", title }, body));
      editor = new Editor({
        extensions: pageExtensions(),
        content: pageDocumentToTiptap(document, links),
      });
      const shown = editor.getJSON();
      expect(generateJSON(htmlOf(editor), pageExtensions())).toEqual(shown);
      expect(shown.content?.[0]?.content?.[0]?.type).toBe("calloutTitle");
      editor.destroy();
    }
  });

  it("keeps every block's key, and the same content, for each demo Page", () => {
    const documents = Object.values(demoAnswers.documents);
    expect(documents.length).toBeGreaterThan(0);
    for (const document of documents) {
      const content = pageDocumentToTiptap(document, links);
      editor = new Editor({ extensions: pageExtensions(), content, editable: false });
      const shown = editor.getJSON();
      const reread = generateJSON(htmlOf(editor), pageExtensions());
      expect(keysOf(reread)).toEqual(keysOf(shown));
      expect(keysOf(shown)).toHaveLength(countBlocks(document.blocks));
      expect(reread).toEqual(shown);
      editor.destroy();
    }
  });
});
