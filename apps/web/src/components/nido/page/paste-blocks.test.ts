import { DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

let editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
});

function editing(content: JSONContent[]) {
  const editor = new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: { type: "doc", content },
    enableInputRules: false,
    enablePasteRules: false,
  });
  editors.push(editor);
  return editor;
}

const paragraph = (words = ""): JSONContent =>
  words === ""
    ? { type: "paragraph" }
    : { type: "paragraph", content: [{ type: "text", text: words }] };

/** A Page of one empty paragraph, the cursor in it. */
function empty() {
  return editing([paragraph()]);
}

/** A Page with `words` in one paragraph, the cursor after `after`. */
function at(words: string, after: string) {
  const editor = editing([paragraph(words)]);
  const place = 1 + words.indexOf(after) + after.length;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, place)));
  return editor;
}

/**
 * Pastes `text` as the browser does on Mod+V, or on Shift+Mod+V with `plain`, which asks for the
 * text as it is. `view.pasteText` can't stand in: it always asks for that.
 */
function pasteText(editor: Editor, text: string, plain = false) {
  const { dom } = editor.view;
  dom.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: plain ? "Shift" : "v",
      keyCode: plain ? 16 : 86,
      shiftKey: plain,
    }),
  );
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  dom.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
}

/** The Page's blocks as JSON, without the attributes a Page's own blocks carry and empty ones. */
function blocks(editor: Editor): JSONContent[] {
  const set = (attrs: Record<string, unknown> | undefined) => {
    const kept = Object.entries(attrs ?? {}).filter(([, value]) => value != null);
    return kept.length > 0 ? { attrs: Object.fromEntries(kept) } : {};
  };
  const clean = (node: JSONContent): JSONContent => ({
    type: node.type,
    ...set(node.attrs),
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(node.marks
      ? { marks: node.marks.map((mark) => ({ type: mark.type, ...set(mark.attrs) })) }
      : {}),
    ...(node.content ? { content: node.content.map(clean) } : {}),
  });
  return (editor.getJSON().content ?? []).map(clean);
}

/** Every text a node holds, in order, as one string: what a reader sees, without its layout. */
const words = (node: ProseMirrorNode) => node.textBetween(0, node.content.size, " ", " ");

/** The types of every node in the Page, once each. */
function typesIn(editor: Editor): Set<string> {
  const types = new Set<string>();
  editor.state.doc.descendants((node) => {
    types.add(node.type.name);
    for (const mark of node.marks) types.add(mark.type.name);
  });
  return types;
}

/**
 * Each table in the Page: each row's cells' text, with a line break as `\n`, a header cell's in `[`
 * `]`, and a column's alignment after a `:` when its cell has one.
 */
function tables(editor: Editor): string[][][] {
  const found: string[][][] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "table") return true;
    const rows: string[][] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => {
        let words = `${cell.childCount} blocks`;
        if (cell.childCount === 1) {
          words = "";
          cell.firstChild?.forEach((inline) => (words += inline.isText ? inline.text : "\n"));
        }
        const align = typeof cell.attrs.align === "string" ? `:${cell.attrs.align}` : "";
        cells.push(cell.type.name === "tableHeader" ? `[${words}]${align}` : `${words}${align}`);
      });
      rows.push(cells);
    });
    found.push(rows);
    return false;
  });
  return found;
}

/** A Page of an empty paragraph between two others, the cursor in it. */
function between() {
  const editor = editing([paragraph("Above."), paragraph(), paragraph("Below.")]);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 9)));
  return editor;
}

/** The cursor's block and its place in it, and the type of the block holding that. */
function cursorAt(editor: Editor) {
  const { $from, empty } = editor.state.selection;
  return {
    words: $from.parent.textContent,
    offset: $from.parentOffset,
    in: $from.node($from.depth - 1).type.name,
    empty,
  };
}

/** What copying `content` from a Page puts on the clipboard as HTML, as the editor marks it. */
function copiedFromPage(content: JSONContent[]): string {
  const source = editing(content);
  const fragment = DOMSerializer.fromSchema(source.schema).serializeFragment(
    source.state.doc.content,
  );
  const wrap = document.createElement("div");
  wrap.append(fragment);
  wrap.firstElementChild?.setAttribute("data-pm-slice", "0 0 []");
  return wrap.innerHTML;
}

describe("pasting from a web page", () => {
  it("brings headings, lists, quotes, code, dividers and the inline marks in as blocks", () => {
    const editor = empty();
    editor.view.pasteHTML(
      [
        "<h2>Trip notes</h2>",
        '<p>Some <strong>bold</strong>, <em>italic</em>, <s>gone</s>, <code>x = 1</code> and <a href="https://example.com/a">a link</a>.</p>',
        "<ul><li>One</li><li>Two<ul><li>Two and a half</li></ul></li></ul>",
        '<ol start="3"><li>Third</li></ol>',
        "<blockquote><p>Quoted.</p></blockquote>",
        '<pre><code class="language-ts">const a = 1;\n  return a;</code></pre>',
        "<hr>",
        "<p>End.</p>",
      ].join(""),
    );
    expect(blocks(editor)).toEqual([
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Trip notes" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Some " },
          { type: "text", text: "bold", marks: [{ type: "bold" }] },
          { type: "text", text: ", " },
          { type: "text", text: "italic", marks: [{ type: "italic" }] },
          { type: "text", text: ", " },
          { type: "text", text: "gone", marks: [{ type: "strike" }] },
          { type: "text", text: ", " },
          { type: "text", text: "x = 1", marks: [{ type: "code" }] },
          { type: "text", text: " and " },
          {
            type: "text",
            text: "a link",
            marks: [
              { type: "nidoLink", attrs: { kind: "external", href: "https://example.com/a" } },
            ],
          },
          { type: "text", text: "." },
        ],
      },
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [paragraph("One")] },
          {
            type: "listItem",
            content: [
              paragraph("Two"),
              {
                type: "bulletList",
                content: [{ type: "listItem", content: [paragraph("Two and a half")] }],
              },
            ],
          },
        ],
      },
      {
        type: "orderedList",
        attrs: { start: 3 },
        content: [{ type: "listItem", content: [paragraph("Third")] }],
      },
      { type: "blockquote", content: [paragraph("Quoted.")] },
      {
        type: "nidoCode",
        attrs: { language: "ts" },
        content: [{ type: "text", text: "const a = 1;\n  return a;" }],
      },
      { type: "horizontalRule" },
      paragraph("End."),
    ]);
  });

  it("brings a table in as a table, its header row as marked, a cell's paragraphs and lines kept as lines", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><thead><tr><th>Day</th><th>Where</th></tr></thead><tbody><tr><td>Mon</td><td><b>Oslo</b> centre</td></tr><tr><td><p>Tue</p><p>night</p></td><td>Bergen<br>harbour</td></tr></tbody></table>",
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Where]"],
        ["Mon", "Oslo centre"],
        ["Tue\nnight", "Bergen\nharbour"],
      ],
    ]);
    let bold = "";
    editor.state.doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === "bold")) bold += node.text ?? "";
      return true;
    });
    expect(bold).toBe("Oslo");
    // A new table: no place in a file, and one Core can save.
    const table = editor.state.doc.child(1);
    expect(table.attrs).toMatchObject({ key: null, exact: null, editable: true });
  });

  it("takes a range from a spreadsheet as a table: its first row the header, rows filled out, no alignment", () => {
    const editor = between();
    editor.view.pasteHTML(
      '<meta charset="utf-8"><table><tbody><tr><td>Item</td><td>Who</td><td>Cost</td></tr><tr><td>Dinner</td><td>Ana</td><td style="text-align:right">60</td></tr><tr><td>Tram</td></tr></tbody></table>',
    );
    expect(tables(editor)).toEqual([
      [
        ["[Item]", "[Who]", "[Cost]"],
        ["Dinner", "Ana", "60"],
        ["Tram", "", ""],
      ],
    ]);
  });

  it("puts the cursor in the last pasted cell, with the blocks around it as they were", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><tr><td>Item</td><td>Cost</td></tr><tr><td>Tram</td><td>24</td></tr></table>",
    );
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.doc.child(0).textContent).toBe("Above.");
    expect(editor.state.doc.child(1).type.name).toBe("table");
    expect(editor.state.doc.child(2).textContent).toBe("Below.");
    expect(cursorAt(editor)).toEqual({ words: "24", offset: 2, in: "tableCell", empty: true });
  });

  it("puts a cell spanning columns in its first column, the columns it covered empty in place", () => {
    const editor = between();
    editor.view.pasteHTML(
      '<table><tr><th>Day</th><th colspan="2">Daytime</th><th>Evening</th></tr><tr><td>Mon</td><td colspan="2">Museum, all day</td><td>Dinner</td></tr><tr><td>Tue</td><td>Walk</td><td>Boat</td><td>Concert</td></tr></table>',
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Daytime]", "[]", "[Evening]"],
        ["Mon", "Museum, all day", "", "Dinner"],
        ["Tue", "Walk", "Boat", "Concert"],
      ],
    ]);
  });

  it("puts a cell spanning rows in its first row, the rows it covered empty in place", () => {
    const editor = between();
    editor.view.pasteHTML(
      '<table><tr><th>Day</th><th>Morning</th><th>Evening</th></tr><tbody><tr><td rowspan="2">Mon/Tue</td><td>Walk</td><td>Dinner</td></tr><tr><td>Museum</td><td>Concert</td></tr><tr><td>Wed</td><td rowspan="2" colspan="2">Away</td></tr><tr><td>Thu</td></tr><tr><td>Fri</td><td>Rest</td><td>Home</td></tr></tbody></table>',
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Morning]", "[Evening]"],
        ["Mon/Tue", "Walk", "Dinner"],
        ["", "Museum", "Concert"],
        ["Wed", "Away", ""],
        ["Thu", "", ""],
        ["Fri", "Rest", "Home"],
      ],
    ]);
  });

  it("gives a short row under a cell spanning rows an empty cell in each place it lacks", () => {
    const editor = between();
    editor.view.pasteHTML(
      '<table><tr><th>Day</th><th>Plan</th><th>Note</th></tr><tr><td>Mon</td><td>Walk</td><td rowspan="2">Bring water</td></tr><tr><td>Tue</td></tr><tr><td>Wed</td><td rowspan="2">Rest</td><td>Home</td></tr><tr></tr></table>',
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Plan]", "[Note]"],
        ["Mon", "Walk", "Bring water"],
        ["Tue", "", ""],
        ["Wed", "Rest", "Home"],
        ["", "", ""],
      ],
    ]);
  });

  it("keeps a table as wide as its cells: a span past the last column adds none", () => {
    const editor = between();
    editor.view.pasteHTML(
      '<table><tr><th>Day</th><th>Plan</th></tr><tr><td colspan="100">Holiday</td></tr><tr><td>Mon</td><td rowspan="50">Work</td></tr></table>',
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Plan]"],
        ["Holiday", ""],
        ["Mon", "Work"],
      ],
    ]);
  });

  it("takes a web page's marked header row as the header, wherever it is in the page's table", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><tfoot><tr><td>Total</td><td>84</td></tr></tfoot><tbody><tr><td>Dinner</td><td>60</td></tr><tr><td>Tram</td><td>24</td></tr></tbody><thead><tr><th>Item</th><th>Cost</th></tr></thead></table>",
    );
    expect(tables(editor)).toEqual([
      [
        ["[Item]", "[Cost]"],
        ["Dinner", "60"],
        ["Tram", "24"],
        ["Total", "84"],
      ],
    ]);
  });

  it("keeps a web table with a caption whole, the caption above it", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><caption>Trip costs</caption><thead><tr><th>Item</th><th>Cost</th></tr></thead><tbody><tr><td>Tram</td><td>24</td></tr></tbody></table>",
    );
    expect(editor.state.doc.childCount).toBe(4);
    expect(editor.state.doc.child(1).textContent).toBe("Trip costs");
    expect(tables(editor)).toEqual([
      [
        ["[Item]", "[Cost]"],
        ["Tram", "24"],
      ],
    ]);
  });

  it("takes only a web table's first marked header and footer rows out of place", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><tbody><tr><td>Tram</td><td>24</td></tr></tbody><thead><tr><th>Item</th><th>Cost</th></tr></thead><thead><tr><td>Bus</td><td>12</td></tr></thead><tfoot><tr><td>Total</td><td>36</td></tr></tfoot><tfoot><tr><td>Paid</td><td>yes</td></tr></tfoot></table>",
    );
    expect(tables(editor)).toEqual([
      [
        ["[Item]", "[Cost]"],
        ["Tram", "24"],
        ["Bus", "12"],
        ["Paid", "yes"],
        ["Total", "36"],
      ],
    ]);
  });

  it("puts a cell's list items on lines of their own, each after a bullet", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><tr><th>Stop</th><th>Buy</th></tr><tr><td>Market</td><td><ul><li>milk</li><li><b>eggs</b></li><li>bread</li></ul></td></tr><tr><td>Bakery</td><td><ol><li>rolls</li><li>cake<ul><li>small</li></ul></li></ol></td></tr></table>",
    );
    expect(tables(editor)).toEqual([
      [
        ["[Stop]", "[Buy]"],
        ["Market", "• milk\n• eggs\n• bread"],
        ["Bakery", "• rolls\n• cake\n• small"],
      ],
    ]);
  });

  it("puts a cell's heading, paragraphs and lines of code on lines of their own, without a bullet", () => {
    const editor = between();
    editor.view.pasteHTML(
      "<table><tr><th>Day</th><th>Plan</th></tr><tr><td>Mon</td><td><h3>Museum</h3><p>all day</p><p></p><pre>bus 9\nbus 12</pre></td></tr></table>",
    );
    expect(tables(editor)).toEqual([
      [
        ["[Day]", "[Plan]"],
        ["Mon", "Museum\nall day\nbus 9\nbus 12"],
      ],
    ]);
  });

  it("puts the cursor in the last pasted cell when pasted inside a paragraph too", () => {
    const editor = at("abcdef", "abc");
    editor.view.pasteHTML(
      "<table><tr><td>Item</td><td>Cost</td></tr><tr><td>Tram</td><td>24</td></tr></table>",
    );
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.doc.child(0).textContent).toBe("abc");
    expect(editor.state.doc.child(2).textContent).toBe("def");
    expect(cursorAt(editor)).toEqual({ words: "24", offset: 2, in: "tableCell", empty: true });
  });

  it("brings one cell in as its text", () => {
    const editor = at("ab", "a");
    editor.view.pasteHTML("<table><tr><td>only</td></tr></table>");
    expect(typesIn(editor).has("table")).toBe(false);
    expect(blocks(editor)).toEqual([paragraph("aonlyb")]);
  });

  it("brings an image in as its alt text, and colors and the like as their text", () => {
    const editor = empty();
    editor.view.pasteHTML(
      '<p>See <img src="https://example.com/p.png" alt="the map"> and <span style="color:red">red</span>, H<sub>2</sub>O.</p>',
    );
    expect(blocks(editor)).toEqual([paragraph("See the map and red, H2O.")]);
  });

  it("keeps underline, as <u> or as an underlined style", () => {
    const editor = empty();
    editor.view.pasteHTML(
      '<p><u>Under</u> and <span style="text-decoration: underline">this</span>.</p>',
    );
    expect(blocks(editor)).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Under", marks: [{ type: "underline" }] },
          { type: "text", text: " and " },
          { type: "text", text: "this", marks: [{ type: "underline" }] },
          { type: "text", text: "." },
        ],
      },
    ]);
  });

  // Word processors copy a link with its words styled underlined: the link's own line.
  it("keeps a link without underline, also when its words or the link are styled underlined", () => {
    const editor = empty();
    editor.view.pasteHTML(
      '<p>Read <a href="https://example.com/a" style="text-decoration:none">' +
        '<span style="text-decoration:underline">the guide</span></a> and ' +
        '<a href="https://example.com/b" style="text-decoration: underline">this</a>.</p>',
    );
    const link = (href: string) => [{ type: "nidoLink", attrs: { kind: "external", href } }];
    expect(blocks(editor)).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Read " },
          { type: "text", text: "the guide", marks: link("https://example.com/a") },
          { type: "text", text: " and " },
          { type: "text", text: "this", marks: link("https://example.com/b") },
          { type: "text", text: "." },
        ],
      },
    ]);
  });

  it("keeps the words of a link it can't keep, and no link: one that runs code, or one without an address", () => {
    const editor = empty();
    editor.view.pasteHTML(
      '<p><a href="javascript:alert(1)">run</a> <a href="/docs/page">relative</a> <a>bare</a></p>',
    );
    expect(blocks(editor)).toEqual([paragraph("run relative bare")]);
    expect(typesIn(editor).has("nidoLink")).toBe(false);
  });

  it("keeps a heading on one line: a line break in it becomes a space", () => {
    const editor = empty();
    editor.view.pasteHTML("<h1>Two<br>lines</h1>");
    expect(blocks(editor)).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Two lines" }] },
    ]);
  });

  it("joins words pasted inside a paragraph to it, with their marks", () => {
    const editor = at("Before after.", "Before");
    editor.view.pasteHTML("<b>, middle,</b>");
    expect(blocks(editor)).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Before" },
          { type: "text", text: ", middle,", marks: [{ type: "bold" }] },
          { type: "text", text: " after." },
        ],
      },
    ]);
  });

  it("makes a Page the editor accepts out of any HTML, with every word in it", () => {
    const editor = empty();
    editor.view.pasteHTML(
      "<li>loose item</li><h3><table><tr><td>cell in a heading</td></tr></table></h3><ul><h2>heading in a list</h2><blockquote><pre>code in a quote</pre></blockquote></ul><div><p>deep <i>words</i></p></div>",
    );
    editor.state.doc.check();
    const text = words(editor.state.doc);
    for (const piece of [
      "loose item",
      "cell in a heading",
      "heading in a list",
      "code in a quote",
      "deep words",
    ]) {
      expect(text).toContain(piece);
    }
    for (const type of ["table", "callout", "opaque", "nidoImage", "nidoWikiLink", "nidoHtml"]) {
      expect(typesIn(editor).has(type)).toBe(false);
    }
  });
});

describe("pasting from another Page", () => {
  const key = (value: string) => ({
    key: value,
    blockId: `id-${value}`,
    range: { start: 0, end: 4 },
  });

  it("brings its blocks in as new ones: no key, ID, range or list marker of the other Page", () => {
    const editor = empty();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "heading",
          attrs: { level: 2, anchor: "plan", ...key("b0") },
          content: [{ type: "text", text: "Plan" }],
        },
        {
          type: "bulletList",
          attrs: { marker: "*", ...key("b1") },
          content: [{ type: "listItem", attrs: key("b1.0"), content: [paragraph("Pack")] }],
        },
        {
          type: "bulletList",
          attrs: key("b2"),
          content: [
            {
              type: "listItem",
              attrs: { checked: true, ...key("b2.0") },
              content: [paragraph("Book")],
            },
          ],
        },
        { type: "blockquote", attrs: key("b3"), content: [paragraph("Said.")] },
        {
          type: "nidoCode",
          attrs: { language: "sh", ...key("b4") },
          content: [{ type: "text", text: "ls -a" }],
        },
      ]),
    );
    expect(blocks(editor)).toEqual([
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Plan" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph("Pack")] }] },
      {
        type: "bulletList",
        content: [{ type: "listItem", attrs: { checked: true }, content: [paragraph("Book")] }],
      },
      { type: "blockquote", content: [paragraph("Said.")] },
      { type: "nidoCode", attrs: { language: "sh" }, content: [{ type: "text", text: "ls -a" }] },
    ]);
  });

  it("keeps a link to a Page as written, and a wiki link, an image or inline HTML as its Markdown", () => {
    const editor = empty();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "plan",
              marks: [
                {
                  type: "nidoLink",
                  attrs: {
                    kind: "item",
                    href: "/n/plan",
                    route: "/n/plan",
                    path: "trips/plan.md",
                    rawHref: "plan.md",
                    rawTitle: "nido:abc",
                  },
                },
              ],
            },
            { type: "text", text: " " },
            {
              type: "nidoWikiLink",
              attrs: { kind: "item", source: "[[Oslo|the city]]", label: "the city" },
            },
            { type: "text", text: " " },
            {
              type: "nidoImage",
              attrs: { src: "/map.png", alt: "map", source: "![map](map.png)" },
            },
            { type: "text", text: " " },
            { type: "nidoHtml", attrs: { source: "<kbd>K</kbd>" } },
          ],
        },
      ]),
    );
    const written = (text: string, kind: string) => ({
      type: "text",
      text,
      marks: [{ type: "nidoWritten", attrs: { kind } }],
    });
    expect(blocks(editor)).toEqual([
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "plan",
            marks: [
              {
                type: "nidoLink",
                attrs: {
                  kind: "item",
                  href: "/n/plan",
                  route: "/n/plan",
                  path: "trips/plan.md",
                  rawHref: "plan.md",
                  rawTitle: "nido:abc",
                },
              },
            ],
          },
          { type: "text", text: " " },
          written("[[Oslo|the city]]", "wiki-link"),
          { type: "text", text: " " },
          written("![map](map.png)", "image"),
          { type: "text", text: " " },
          written("<kbd>", "html"),
          { type: "text", text: "K" },
          written("</kbd>", "html"),
        ],
      },
    ]);
  });

  it("takes nothing as written on the HTML's word: what pasted Markdown wouldn't write so is text", () => {
    // Any site can mark its HTML as a Page's own, so a link that runs code, a heading or a block ID
    // comment in source pasted as written must arrive as text.
    const written = (text: string, kind: string): JSONContent => ({
      type: "text",
      text,
      marks: [{ type: "nidoWritten", attrs: { kind } }],
    });
    const editor = empty();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "paragraph",
          content: [
            written("[run](javascript:alert(1))", "html"),
            { type: "text", text: " " },
            {
              type: "nidoWikiLink",
              attrs: { kind: "item", source: "[x](vbscript:y)", label: "x" },
            },
            { type: "text", text: " " },
            { type: "nidoImage", attrs: { alt: "a", source: "# heading" } },
          ],
        },
        { type: "paragraph", content: [written("## Not a heading", "html")] },
        {
          type: "paragraph",
          content: [{ type: "nidoHtml", attrs: { source: "<!-- id: b9 -->" } }],
        },
        { type: "paragraph", content: [written("[[Oslo]] and <kbd>K</kbd>", "html")] },
      ]),
    );
    expect(blocks(editor)).toEqual([
      paragraph("[run](javascript:alert(1)) [x](vbscript:y) # heading"),
      paragraph("## Not a heading"),
      paragraph("<!-- id: b9 -->"),
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "[[Oslo]]",
            marks: [{ type: "nidoWritten", attrs: { kind: "wiki-link" } }],
          },
          { type: "text", text: " and " },
          {
            type: "text",
            text: "<kbd>",
            marks: [{ type: "nidoWritten", attrs: { kind: "html" } }],
          },
          { type: "text", text: "K" },
          {
            type: "text",
            text: "</kbd>",
            marks: [{ type: "nidoWritten", attrs: { kind: "html" } }],
          },
        ],
      },
    ]);
  });

  it("brings a table in as a new table, and a callout and blocks shown as source as text", () => {
    const editor = empty();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "table",
          attrs: { exact: "| a | b |\n| - | - |\n| 1 | 2 |", editable: false, ...key("b0") },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [paragraph("a")] },
                { type: "tableHeader", content: [paragraph("b")] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [paragraph("1")] },
                { type: "tableCell", content: [paragraph("2")] },
              ],
            },
          ],
        },
        {
          type: "callout",
          attrs: { kind: "warning", ...key("b1") },
          content: [
            { type: "calloutTitle", content: [{ type: "text", text: "Mind" }] },
            paragraph("The gap."),
          ],
        },
        {
          type: "opaque",
          attrs: { label: "HTML", name: null, ...key("b2") },
          content: [{ type: "text", text: "<div>\nraw\n</div>" }],
        },
        {
          type: "opaque",
          attrs: {
            label: "Math",
            name: "math",
            exact: ":::{math}\nx = 1\n:::",
            front: "",
            ...key("b3"),
          },
          content: [{ type: "text", text: "x = 1" }],
        },
      ]),
    );
    expect(tables(editor)).toEqual([
      [
        ["[a]", "[b]"],
        ["1", "2"],
      ],
    ]);
    expect(editor.state.doc.child(0).attrs).toMatchObject({
      key: null,
      exact: null,
      editable: true,
    });
    expect(blocks(editor).slice(1)).toEqual([
      paragraph("Mind"),
      paragraph("The gap."),
      paragraph("<div>\nraw\n</div>"),
      paragraph(":::{math}\nx = 1\n:::"),
    ]);
  });

  it("keeps a table's column alignment where every cell in the column has it", () => {
    const cell = (type: string, words: string, align: string | null) => ({
      type,
      attrs: { align },
      content: [paragraph(words)],
    });
    const editor = between();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "table",
          attrs: { ...key("b7") },
          content: [
            {
              type: "tableRow",
              content: [cell("tableHeader", "Item", null), cell("tableHeader", "Cost", "right")],
            },
            {
              type: "tableRow",
              content: [cell("tableCell", "Tram", "center"), cell("tableCell", "24", "right")],
            },
          ],
        },
      ]),
    );
    expect(tables(editor)).toEqual([
      [
        ["[Item]", "[Cost]:right"],
        ["Tram", "24:right"],
      ],
    ]);
  });

  it("brings a fence switched from code in with its first and closing lines", () => {
    const editor = empty();
    editor.view.pasteHTML(
      copiedFromPage([
        {
          type: "opaque",
          attrs: { label: "Math", name: "math", ...key("b6") },
          content: [{ type: "text", text: "x = 1" }],
        },
      ]),
    );
    expect(blocks(editor)).toEqual([paragraph(":::{math}\nx = 1\n:::")]);
  });

  it.each([
    ["at the top", "", ":::{code-cell} python\nprint(1)\n:::"],
    ["in a quote", "> ", ":::{code-cell} python\n> print(1)\n> :::"],
    ["in a list", "- ", ":::{code-cell} python\n  print(1)\n  :::"],
    [
      "with a block ID, in a quote",
      "> ",
      "<!-- nido:block-id=b5 -->\n> :::{code-cell} python\n> print(1)\n> :::",
    ],
  ])(
    "brings a closed fence %s in whole, its first and closing lines as read",
    (_, front, exact) => {
      const editor = empty();
      editor.view.pasteHTML(
        copiedFromPage([
          {
            type: "opaque",
            attrs: { label: "Code", name: "code-cell", exact, front, ...key("b5") },
            content: [{ type: "text", text: "print(1)" }],
          },
        ]),
      );
      expect(blocks(editor)).toEqual([paragraph(":::{code-cell} python\nprint(1)\n:::")]);
    },
  );
});

describe("pasting into a heading", () => {
  /** A Page with a heading `words`, the cursor after `after`. */
  function inHeading(words: string, after: string) {
    const editor = editing([
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: words }] },
    ]);
    const place = 1 + words.indexOf(after) + after.length;
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, place)),
    );
    return editor;
  }
  const heading = (text: string): JSONContent => ({
    type: "heading",
    attrs: { level: 2 },
    content: [{ type: "text", text }],
  });

  it.each([
    ["with Shift held", true],
    ["as Markdown", false],
  ])("keeps it one line: plain text's line breaks %s become spaces", (_name, plain) => {
    const editor = inHeading("Trip plan", "Trip ");
    pasteText(editor, "one\ntwo\r\nthree ", plain);
    expect(blocks(editor)).toEqual([heading("Trip one two three plan")]);
  });

  it("keeps it one line: a line break in pasted HTML becomes a space", () => {
    const editor = inHeading("Trip plan", "Trip ");
    editor.view.pasteHTML("<b>one<br>two</b>");
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.firstChild?.type.name).toBe("heading");
    expect(editor.state.doc.textContent).toBe("Trip one twoplan");
    expect(typesIn(editor).has("hardBreak")).toBe(false);
  });

  it("keeps it one line: one pasted cell's lines become words with spaces", () => {
    const editor = inHeading("Trip plan", "Trip ");
    editor.view.pasteHTML("<table><tr><td><p>one</p><p>two</p></td></tr></table>");
    expect(blocks(editor)).toEqual([heading("Trip one twoplan")]);
  });

  it("joins only the first line to it: paragraphs after it keep their line breaks", () => {
    const editor = inHeading("Trip", "Trip");
    pasteText(editor, " one\ntwo\n\nthree\nfour", true);
    expect(blocks(editor)).toEqual([heading("Trip one two"), paragraph("three\nfour")]);
  });
});

describe("pasting plain text", () => {
  it("brings Markdown in as blocks", () => {
    const editor = empty();
    pasteText(editor, "# Title\n\nSome **bold** words.\n\n- one\n- two\n\n> quoted\n");
    expect(blocks(editor)).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Title" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Some " },
          { type: "text", text: "bold", marks: [{ type: "bold" }] },
          { type: "text", text: " words." },
        ],
      },
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [paragraph("one")] },
          { type: "listItem", content: [paragraph("two")] },
        ],
      },
      { type: "blockquote", content: [paragraph("quoted")] },
    ]);
  });

  it("brings text from a plain-text editor in as paragraphs, its lines as they were", () => {
    const editor = empty();
    pasteText(editor, "Dear all,\nsee you at 5 * 2.\n\nBye");
    expect(blocks(editor)).toEqual([paragraph("Dear all,\nsee you at 5 * 2."), paragraph("Bye")]);
  });

  it("joins words pasted inside a paragraph to it, with the spaces at their ends", () => {
    const editor = at("Before after.", "Before ");
    pasteText(editor, "**middle** ");
    expect(blocks(editor)).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Before " },
          { type: "text", text: "middle", marks: [{ type: "bold" }] },
          { type: "text", text: " after." },
        ],
      },
    ]);
  });

  it("keeps Markdown pasted into code as its text", () => {
    const editor = editing([{ type: "nidoCode", content: [{ type: "text", text: "x" }] }]);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    pasteText(editor, "# not a heading\n- nor a list");
    expect(blocks(editor)).toEqual([
      { type: "nidoCode", content: [{ type: "text", text: "x# not a heading\n- nor a list" }] },
    ]);
  });

  it("with Shift held, brings the text in as it is: Markdown stays its text", () => {
    const editor = empty();
    pasteText(editor, "# x\n\n**y** and [z](https://example.com)", true);
    expect(blocks(editor)).toEqual([
      paragraph("# x"),
      paragraph("**y** and [z](https://example.com)"),
    ]);
  });

  it("brings only spaces or a tab in as they are", () => {
    const editor = at("ab", "a");
    pasteText(editor, " \t ");
    expect(blocks(editor)).toEqual([paragraph("a \t b")]);
  });

  it("brings a Markdown table in as a table, with its alignment row's alignments", () => {
    const editor = between();
    pasteText(editor, "| Item | Cost |\n| :--- | ---: |\n| Tram | 24 |\n| Bus |\n");
    expect(tables(editor)).toEqual([
      [
        ["[Item]:left", "[Cost]:right"],
        ["Tram:left", "24:right"],
        ["Bus:left", ":right"],
      ],
    ]);
    expect(cursorAt(editor)).toMatchObject({ in: "tableCell", offset: 0 });
  });

  it("keeps lines that only look like a table, with no alignment row, as text", () => {
    const editor = empty();
    pasteText(editor, "Item | Cost\nTram | 24\n");
    expect(typesIn(editor).has("table")).toBe(false);
    expect(blocks(editor)).toEqual([paragraph("Item | Cost\nTram | 24")]);
  });
});
