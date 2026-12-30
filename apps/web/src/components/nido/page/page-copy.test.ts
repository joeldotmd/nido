import type { JSONContent } from "@tiptap/react";
import { Editor, getSchema } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { blockCopies, htmlOf, plainTextOf } from "./page-copy";
import { PageTyping } from "./page-typing";

const schema = getSchema(pageExtensions());
const words = (text: string, marks?: JSONContent["marks"]): JSONContent => ({
  type: "text",
  text,
  ...(marks ? { marks } : {}),
});
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const cell = (type: "tableHeader" | "tableCell", text: string): JSONContent => ({
  type,
  content: [paragraph(words(text))],
});
const docOf = (...content: JSONContent[]) => schema.nodeFromJSON({ type: "doc", content });

const callout: JSONContent = {
  type: "callout",
  attrs: { kind: "tip" },
  content: [
    { type: "calloutTitle", content: [words("Remember")] },
    paragraph(words("Tickets first"), { type: "hardBreak" }, words("then snacks")),
  ],
};
const trip = docOf(
  { type: "heading", attrs: { level: 1, key: "b0" }, content: [words("Trip")] },
  paragraph(words("Pack "), words("light", [{ type: "bold" }]), words(", and bring water.")),
  {
    type: "bulletList",
    content: [
      { type: "listItem", content: [paragraph(words("Train at 9"))] },
      { type: "listItem", content: [paragraph(words("Lunch by the lake"))] },
    ],
  },
  {
    type: "table",
    content: [
      { type: "tableRow", content: [cell("tableHeader", "Item"), cell("tableHeader", "Cost")] },
      { type: "tableRow", content: [cell("tableCell", "Train"), cell("tableCell", "24")] },
    ],
  },
  callout,
);

describe("plainTextOf", () => {
  it("is the words only: a blank line between blocks, a line for each item, row and line break", () => {
    expect(plainTextOf(trip)).toBe(
      [
        "Trip",
        "Pack light, and bring water.",
        "Train at 9\nLunch by the lake",
        "Item\tCost\nTrain\t24",
        "Remember\nTickets first\nthen snacks",
      ].join("\n\n"),
    );
  });

  it("is empty for an empty Page", () => {
    expect(plainTextOf(docOf(paragraph()))).toBe("");
  });
});

describe("htmlOf", () => {
  it("keeps the formatting, without styling or a block's place in its file", () => {
    const html = htmlOf(trip);
    expect(html).toContain("<h1>Trip</h1>");
    expect(html).toContain("<strong>light</strong>");
    expect(html).toContain("<li><p>Train at 9</p></li>");
    expect(html).toContain("<th");
    expect(html).not.toMatch(
      /\b(?:data-(?:key|block-id|range|front|marker)|class|contenteditable)=/u,
    );
  });

  it("gives links the full address, so they work where they're pasted", () => {
    const html = htmlOf(
      docOf(
        paragraph(
          words("the plan", [{ type: "nidoLink", attrs: { href: "/nests/home/plan.md" } }]),
        ),
      ),
    );
    expect(html).toContain(`href="${new URL("/nests/home/plan.md", location.href).href}"`);
  });

  it("keeps an address the browser can't read as written", () => {
    const html = htmlOf(
      docOf(paragraph(words("TODO", [{ type: "nidoLink", attrs: { href: "http://" } }]))),
    );
    expect(html).toContain('href="http://"');
  });
});

describe("blockCopies", () => {
  const ID = "01900000-0000-7000-8000-00000000000a";
  const item = (text: string, ...more: JSONContent[]): JSONContent => ({
    type: "listItem",
    content: [paragraph(words(text)), ...more],
  });
  /** Copy the range from the block containing `first` through the block containing `last`. */
  function copied(
    doc: ProseMirrorNode,
    first: string,
    last = first,
    written: Parameters<typeof blockCopies>[2] = () => undefined,
  ) {
    let [from, to] = [-1, -1];
    doc.descendants((node, position) => {
      if (node.textContent === first && from < 0) from = position;
      if (node.textContent === last && to < position) {
        to = to < 0 ? position + node.nodeSize : to;
      }
    });
    return blockCopies(doc, { from, to }, written);
  }

  it("is one block of the page, with its formatting", () => {
    expect(copied(trip, "Pack light, and bring water.")).toEqual({
      html: "<p>Pack <strong>light</strong>, and bring water.</p>",
      markdown: "Pack **light**, and bring water.",
      plainText: "Pack light, and bring water.",
    });
  });

  it("is a table or a callout as Markdown", () => {
    expect(copied(trip, "ItemCostTrain24").markdown).toMatch(
      /^\| Item +\| Cost +\|\n\| -+ +\| -+ +\|\n\| Train +\| 24 +\|$/u,
    );
    expect(copied(trip, "RememberTickets firstthen snacks").markdown).toMatch(
      /^> \[!TIP\] Remember\n> Tickets first.*\n> then snacks$/u,
    );
  });

  it("is a list item in a list of its own, with what's under it", () => {
    const list = (type: string, ...content: JSONContent[]) => ({ type, content });
    const doc = docOf({
      type: "orderedList",
      attrs: { start: 4 },
      content: [item("Boots"), item("Map", list("bulletList", item("Compass"))), item("Rope")],
    });
    expect(copied(doc, "MapCompass").markdown).toBe("1. Map\n   - Compass");
    expect(copied(doc, "Compass").markdown).toBe("- Compass");
    expect(copied(doc, "Compass").html).toBe("<ul><li><p>Compass</p></li></ul>");
  });

  it("keeps a list right under its item's text, though the list hasn't changed", () => {
    const nested = { type: "bulletList", attrs: { key: "b0.0.0" }, content: [item("Compass")] };
    const doc = docOf({ type: "bulletList", content: [item("Map", nested)] });
    const list = doc.child(0).child(0).child(1);
    const written = (node: ProseMirrorNode) =>
      node === list ? { text: "- Compass", front: "  " } : undefined;
    expect(copied(doc, "MapCompass", undefined, written).markdown).toBe("- Map\n  - Compass");
  });

  it("is several blocks next to each other, in order", () => {
    expect(copied(trip, "Trip", "Pack light, and bring water.").markdown).toBe(
      "# Trip\n\nPack **light**, and bring water.",
    );
  });

  it("is the text as written while a block hasn't changed, and never its ID", () => {
    const doc = docOf(
      { ...paragraph(words("As written")), attrs: { key: "b0" } },
      { ...paragraph(words("With an ID")), attrs: { key: "b1", blockId: ID } },
    );
    const written = (node: ProseMirrorNode) =>
      node === doc.child(0)
        ? { text: "As\nwritten", front: "" }
        : { text: `<!-- nido:block-id=${ID} -->\n__With__ an ID`, front: "" };
    expect(copied(doc, "As written", undefined, written).markdown).toBe("As\nwritten");
    expect(copied(doc, "With an ID", undefined, written).markdown).toBe("With an ID");
  });

  it("leaves out the IDs of blocks inside the copied one", () => {
    const nested = { ...item("Compass"), attrs: { blockId: ID } };
    const doc = docOf({
      type: "bulletList",
      content: [item("Map", { type: "bulletList", content: [nested] })],
    });
    const { html, markdown } = copied(doc, "MapCompass", undefined, (node) =>
      node.attrs.blockId === ID
        ? { text: `<!-- nido:block-id=${ID} -->\n- Compass`, front: "  " }
        : undefined,
    );
    expect(markdown).toBe("- Map\n  - Compass");
    expect(html).not.toContain(ID);
  });

  it("is a table as it was read, without its ID, when its cells can't be changed", () => {
    const table = "| A |\n| - |\n| b |";
    const doc = docOf({
      type: "table",
      attrs: {
        key: "b0",
        blockId: ID,
        editable: false,
        front: "",
        exact: `<!-- nido:block-id=${ID} -->\n${table}`,
      },
      content: [{ type: "tableRow", content: [cell("tableHeader", "A")] }],
    });
    expect(copied(doc, "A").markdown).toBe(table);
  });
  it("is the words alone when a block can't be written as Markdown", () => {
    const doc = docOf({
      type: "table",
      attrs: { editable: false },
      content: [
        { type: "tableRow", content: [cell("tableHeader", "A"), cell("tableHeader", "B")] },
      ],
    });
    expect(copied(doc, "AB")).toMatchObject({ markdown: "A\tB", plainText: "A\tB" });
  });
});

describe("a copied block pasted into a page", () => {
  const ID = "01900000-0000-7000-8000-00000000000a";
  let editor: Editor | null = null;
  afterEach(() => editor?.destroy());

  /** Copy one block, paste its HTML and Markdown into an empty page, and return what it holds. */
  function pasted(block: JSONContent) {
    const doc = docOf(block);
    const copies = blockCopies(doc, { from: 0, to: doc.content.size }, () => undefined);
    editor = new Editor({
      extensions: [...pageExtensions(), PageTyping],
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", copies.html);
    clipboardData.setData("text/plain", copies.markdown);
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
    const page = editor.state.doc;
    const markdown = blockCopies(
      page,
      { from: 0, to: page.content.size },
      () => undefined,
    ).markdown;
    return { copies, page, markdown };
  }
  const link = (attrs: Record<string, unknown>) =>
    paragraph(words("the plan", [{ type: "nidoLink", attrs }]));
  const inline = (type: string, attrs: Record<string, unknown>) => paragraph({ type, attrs });

  it.each<[string, JSONContent, string]>([
    [
      "a to-do",
      {
        type: "bulletList",
        content: [
          { type: "listItem", attrs: { checked: true }, content: [paragraph(words("Book"))] },
        ],
      },
      "- [x] Book",
    ],
    [
      "a code block",
      { type: "nidoCode", attrs: { language: "ts" }, content: [words("const a = 1;\n\n  b();")] },
      "```ts\nconst a = 1;\n\n  b();\n```",
    ],
    [
      "a link to a page",
      link({ kind: "item", href: "/nests/home/plan.md", route: "/plan", rawHref: "../plan.md" }),
      "[the plan](../plan.md)",
    ],
    [
      "a wiki link",
      inline("nidoWikiLink", {
        kind: "item",
        href: "/nests/home/Budget.md",
        source: "[[Budget|money]]",
        label: "money",
      }),
      "[[Budget|money]]",
    ],
    [
      "an image",
      inline("nidoImage", { src: "/raw/a.png", alt: "pic", source: "![pic](a.png)" }),
      "![pic](a.png)",
    ],
    ["a heading", { type: "heading", attrs: { level: 2 }, content: [words("Trip")] }, "## Trip"],
    [
      "a numbered list",
      {
        type: "orderedList",
        attrs: { start: 3, marker: ")" },
        content: [{ type: "listItem", content: [paragraph(words("Boots"))] }],
      },
      "3. Boots",
    ],
    ["a quote", { type: "blockquote", content: [paragraph(words("Said."))] }, "> Said."],
  ])("keeps %s", (_, block, markdown) => {
    expect(pasted(block).markdown).toBe(markdown);
  });

  it("keeps a table's cells and alignment", () => {
    const aligned = (type: "tableHeader" | "tableCell", text: string) => ({
      ...cell(type, text),
      attrs: { align: "right" },
    });
    const table = {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [cell("tableHeader", "Item"), aligned("tableHeader", "Cost")],
        },
        { type: "tableRow", content: [cell("tableCell", "Train"), aligned("tableCell", "24")] },
      ],
    };
    const { copies, markdown } = pasted(table);
    expect(markdown).toBe(copies.markdown);
    expect(markdown).toContain("Train");
  });

  it("shows a link's path in the app again, and gives other apps its full address", () => {
    const shown = (attrs: Record<string, unknown>) => {
      const { copies, page } = pasted(link(attrs));
      return [copies.html, page.child(0).child(0).marks[0]?.attrs.href] as const;
    };
    const [html, path] = shown({
      kind: "item",
      href: "/nests/home/plan.md",
      route: "/plan",
      rawHref: "plan.md",
    });
    expect(html).toContain(`href="${location.origin}/nests/home/plan.md"`);
    expect(path).toBe("/nests/home/plan.md");
    editor?.destroy();
    expect(shown({ kind: "fragment", href: "#costs", rawHref: "#costs" })[1]).toBe("#costs");
  });

  it("brings a callout in as its title and text, without its kind's name", () => {
    const { markdown } = pasted(callout);
    expect(markdown).not.toContain("Tip");
    expect(markdown).toMatch(/^Remember\n\nTickets first/u);
  });

  it("keeps the lines around a named block's source, without its ID", () => {
    const { copies, markdown } = pasted({
      type: "opaque",
      attrs: {
        label: "Mermaid",
        name: "mermaid",
        blockId: ID,
        exact: `<!-- nido:block-id=${ID} -->\n::::{mermaid} wide\na --> b\n::::`,
        front: "",
      },
      content: [words("a --> b")],
    });
    expect(copies.html).not.toContain(ID);
    expect(markdown).toContain("::::{mermaid} wide");
  });
});
