import { describe, expect, test } from "bun:test";
import type { EditBlock, EditBlockData, EditInline } from "../content-contract.js";
import type { ParsedBlock, ParsedInline } from "../markdown/markdown-parser.js";
import { readMarkdownBlocks } from "../markdown-reader.js";
import { writeBlock, type BlockWriterContext } from "./block-writer.js";
import { NIDO_MARKDOWN_STYLE } from "./markdown-style.js";

const ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";

const context: BlockWriterContext = {
  style: NIDO_MARKDOWN_STYLE,
  keptText: (key) => `kept ${key}`,
  idComment: (key) => (key === "b1" ? `<!-- nido:block-id=${ID} -->` : null),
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
const bold = (value: string): EditInline => ({ type: "strong", children: [text(value)] });

function block(
  data: EditBlockData,
  children: EditBlock[] = [],
  continues: string | null = null,
): EditBlock {
  return { kind: "new", data, continues, children };
}

const paragraph = (...inline: EditInline[]) => block({ type: "paragraph", inline });

const write = (value: EditBlock) => writeBlock(value, context);

describe("writeBlock: marks", () => {
  test.each<[string, EditInline[], string]>([
    ["bold", [{ type: "strong", children: [text("b")] }], "**b**"],
    ["italic", [{ type: "emphasis", children: [text("i")] }], "*i*"],
    ["strikethrough", [{ type: "strike", children: [text("s")] }], "~~s~~"],
    ["inline code", [{ type: "code", value: "a`b" }], "``a`b``"],
    [
      "link",
      [{ type: "link", href: "notes.md", title: null, children: [text("n")] }],
      "[n](notes.md)",
    ],
    [
      "link with a title",
      [{ type: "link", href: "notes.md", title: "nido:x", children: [text("n")] }],
      '[n](notes.md "nido:x")',
    ],
    ["line break", [text("one"), { type: "break" }, text("two")], "one\\\ntwo"],
    [
      "italic inside bold",
      [{ type: "strong", children: [{ type: "emphasis", children: [text("x")] }] }],
      "***x***",
    ],
    [
      "bold inside italic",
      [{ type: "emphasis", children: [{ type: "strong", children: [text("x")] }] }],
      "***x***",
    ],
    [
      "italic inside part of a bold",
      [{ type: "strong", children: [text("a "), { type: "emphasis", children: [text("b")] }] }],
      "**a *b***",
    ],
  ])("%s", (_, inline, expected) => {
    expect(write(paragraph(...inline))).toBe(expected);
  });

  test("a link whose text is its address stays bare", () => {
    const url = "https://example.com/a_b";
    expect(write(paragraph({ type: "link", href: url, title: null, children: [text(url)] }))).toBe(
      url,
    );
  });

  test.each([
    ["right after a letter", [text("a word"), "link", text(" here.")], "a word<URL> here."],
    ["right before a letter", [text("a word "), "link", text("here.")], "a word <URL>here."],
    ["between letters", [text("a wo"), "link", text("rd here.")], "a wo<URL>rd here."],
    ["between spaces", [text("a word "), "link", text(" here.")], "a word URL here."],
    ["before a full stop", [text("see "), "link", text(".")], "see URL."],
    ["in brackets", [text("("), "link", text(")")], "(URL)"],
    ["before 's", [text("Owner "), "link", text("'s page here.")], "Owner <URL>'s page here."],
    ["before a full stop and a letter", [text("a "), "link", text(".page")], "a <URL>.page"],
    ["before a bracket and a letter", [text("("), "link", text(")x")], "(<URL>)x"],
    ["before a quote and a letter", [text("a "), "link", text('"x')], 'a <URL>"x'],
    ["before a comma and a space", [text("a "), "link", text(", page")], "a URL, page"],
    ["before a full stop and a space", [text("a "), "link", text(". Then")], "a URL. Then"],
    ["before three dots at the end", [text("a "), "link", text("...")], "a URL..."],
    ["before a bracket, a comma and a space", [text("("), "link", text("), page")], "(URL), page"],
    [
      "before punctuation and then bold",
      [text("a "), "link", text("."), bold("b")],
      "a <URL>.**b**",
    ],
  ])("a bare address %s is written so it reads back the same", (_, parts, expected) => {
    const url = "https://example.com/new";
    const link: EditInline = { type: "link", href: url, title: null, children: [text(url)] };
    const inline = parts.map((part) => (typeof part === "string" ? link : part));
    expect(write(paragraph(...inline))).toBe(expected.replaceAll("URL", url));
  });

  describe("a www. address", () => {
    const shown = "www.example.com/new";
    const link = (href: string): EditInline => ({
      type: "link",
      href,
      title: null,
      children: [text(shown)],
    });

    test.each([
      ["between spaces", [text("a "), "link", text(" here")], `a ${shown} here`],
      ["before a full stop", [text("see "), "link", text(".")], `see ${shown}.`],
      ["in brackets", [text("("), "link", text(")")], `(${shown})`],
    ])("read as http:// is written bare %s, and reads back the same", (_, parts, expected) => {
      const inline = parts.map((part) =>
        typeof part === "string" ? link(`http://${shown}`) : part,
      );
      const written = write(paragraph(...inline));
      expect(written).toBe(expected);
      const [read] = readMarkdownBlocks(written);
      const back = read?.inline?.find((node) => node.type === "link");
      expect(back).toMatchObject({ type: "link", href: `http://${shown}` });
    });

    test("right after a letter is written in full: bare it wouldn't read as a link", () => {
      expect(write(paragraph(text("a word"), link(`http://${shown}`)))).toBe(
        `a word[${shown}](http://${shown})`,
      );
    });

    test("with another address than http:// is written in full", () => {
      expect(write(paragraph(link(`https://${shown}`)))).toBe(`[${shown}](https://${shown})`);
    });
  });

  test.each([
    ["alone", [], [], "URL"],
    ["in brackets", ["("], [")"], "(URL)"],
    ["before a comma", ["see "], [", then"], "see URL, then"],
  ])(
    "an address ending in a bracket it opened is written bare %s",
    (_, before, after, expected) => {
      const url = "https://en.example.org/wiki/Nest_(box)";
      const link: EditInline = { type: "link", href: url, title: null, children: [text(url)] };
      const inline = [...before.map(text), link, ...after.map(text)];
      const written = write(paragraph(...inline));
      expect(written).toBe(expected.replace("URL", url));
      const back = readMarkdownBlocks(written)[0]?.inline?.find((node) => node.type === "link");
      expect(back).toMatchObject({ type: "link", href: url });
    },
  );

  test("a www. address the file wouldn't read as a link bare is written in full", () => {
    // The file reads no link where the domain's last labels hold an underscore.
    const shown = "www.my_site.com";
    const link: EditInline = {
      type: "link",
      href: `http://${shown}`,
      title: null,
      children: [text(shown)],
    };
    expect(write(paragraph(link))).toBe(`[${shown}](http://${shown})`);
  });

  test("an address ending in punctuation is written in full", () => {
    const url = "https://example.com/a.";
    expect(write(paragraph({ type: "link", href: url, title: null, children: [text(url)] }))).toBe(
      `<${url}>`,
    );
  });

  describe("an address in plain text", () => {
    test.each([
      ["see https://example.com x", "see https\\://example.com x"],
      ["(http://example.com/a)", "(http\\://example.com/a)"],
      ["HTTPS://example.com", "HTTPS\\://example.com"],
      ["see www.example.com.", "see www\\.example.com."],
      ["(WWW.example.com)", "(WWW\\.example.com)"],
      ["1https://example.com -www.example.com", "1https\\://example.com -www\\.example.com"],
    ])("%j is written with a backslash, so it reads back as text", (value, expected) => {
      const written = write(paragraph(text(value)));
      expect(written).toBe(expected);
      expect(readMarkdownBlocks(written)[0]?.inline).toEqual([
        expect.objectContaining({ type: "text", value }),
      ]);
    });

    test.each([
      "the word now.done",
      "maps: https and http",
      "xhttps://example.com",
      "awww.example.com",
      "1www.example.com",
    ])("%j, which the file reads as text, is written as it is", (value) => {
      expect(write(paragraph(text(value)))).toBe(value);
    });

    test("is written as it is inside a link's text", () => {
      const link: EditInline = {
        type: "link",
        href: "https://example.org",
        title: null,
        children: [text("see https://example.com")],
      };
      expect(write(paragraph(link))).toBe("[see https://example.com](https://example.org)");
    });
  });

  test("pieces the editor can't edit go back as their source", () => {
    const inline: EditInline[] = [
      { type: "wiki-link", source: "[[Notes|n]]" },
      text(" "),
      { type: "image", source: "![a](x.png)" },
      text(" "),
      { type: "html", source: "<kbd>K</kbd>" },
    ];
    expect(write(paragraph(...inline))).toBe("[[Notes|n]] ![a](x.png) <kbd>K</kbd>");
  });
});

describe("writeBlock: text that looks like Markdown", () => {
  test.each([
    ["# not a heading", "\\# not a heading"],
    ["- not a list", "\\- not a list"],
    ["1. not a list", "1\\. not a list"],
    ["*not italic*", "\\*not italic\\*"],
  ])("%s", (value, expected) => {
    expect(write(paragraph(text(value)))).toBe(expected);
  });
});

/** The text of inline content as read, soft breaks included. */
const readText = (inline: ParsedInline[]): string =>
  inline.map((node) => ("value" in node ? node.value : "")).join("");

/** The block types read from `markdown`, nested blocks after their parent's, and each text. */
function readBack(markdown: string): string[] {
  const out: string[] = [];
  const walk = (blocks: ParsedBlock[]) => {
    for (const read of blocks) {
      out.push(read.inline ? `${read.type}: ${readText(read.inline)}` : read.type);
      walk(read.children);
    }
  };
  walk(readMarkdownBlocks(markdown));
  return out;
}

describe("writeBlock: text that looks like a table", () => {
  const rows = [
    ["with pipes around", "| a | b |\n| - | - |\n| 1 | 2 |"],
    ["without pipes around", "a | b\n--- | ---\n1 | 2"],
    ["aligned", "| a | b |\n| :-- | --: |"],
    ["one column", "| a |\n|---|"],
  ];

  test.each(rows)("a paragraph %s reads back as the same paragraph", (_name, value) => {
    expect(readBack(write(paragraph(text(value))))).toEqual([`paragraph: ${value}`]);
  });

  test.each(rows)("a list item's text %s reads back as the same text", (_name, value) => {
    const item = block({ type: "list-item", checked: null, inline: [text(value)] });
    const list = block({ type: "list", ordered: false, start: null }, [item]);
    expect(readBack(write(list))).toEqual(["list", "list-item", `paragraph: ${value}`]);
  });

  test.each(rows)("a paragraph %s in a quote reads back as the same paragraph", (_name, value) => {
    const quote = block({ type: "quote" }, [paragraph(text(value))]);
    expect(readBack(write(quote))).toEqual(["quote", `paragraph: ${value}`]);
  });

  test("a pipe in a line that can't make a table is written as it is", () => {
    expect(write(paragraph(text("a | b\nc | d")))).toBe("a | b\nc | d");
  });
});

describe("writeBlock: text that looks like a fence", () => {
  const fences = [
    ["a named fence", ":::{math}\nx = 1\n:::"],
    ["a fence with an argument", ":::{figure} photo.png\nA caption.\n:::"],
    ["a longer fence", "::::{note}\ninside"],
  ];

  test.each(fences)("a paragraph holding %s reads back as it, with the blocks below", (_n, v) => {
    expect(readBack(`${write(paragraph(text(v)))}\n\nBelow.\n\n- item`)).toEqual([
      `paragraph: ${v}`,
      "paragraph: Below.",
      "list",
      "list-item",
      "paragraph: item",
    ]);
  });

  test.each(fences)("a list item holding %s reads back as it, with the blocks below", (_n, v) => {
    const item = block({ type: "list-item", checked: null, inline: [text(v)] });
    const list = block({ type: "list", ordered: false, start: null }, [item]);
    expect(readBack(`${write(list)}\n\nBelow.`)).toEqual([
      "list",
      "list-item",
      `paragraph: ${v}`,
      "paragraph: Below.",
    ]);
  });

  test.each(fences)("a quote holding %s reads back as it, with the blocks below", (_n, v) => {
    const quote = block({ type: "quote" }, [paragraph(text(v))]);
    expect(readBack(`${write(quote)}\n\nBelow.`)).toEqual([
      "quote",
      `paragraph: ${v}`,
      "paragraph: Below.",
    ]);
  });

  test("colons that can't open a fence are written as they are", () => {
    expect(write(paragraph(text(":::note and a:::{b}")))).toBe(":::note and a:::{b}");
  });
});

describe("writeBlock: footnote marks and reference links", () => {
  test.each([
    ["More[^1]", "More[^1]"],
    ["a [^note-2], b", "a [^note-2], b"],
    ["[text][ref] and [text][]", "[text][ref] and [text][]"],
    ["[^1]: not a mark", "\\[^1]: not a mark"],
    ["[^1](x), the bracket escaped", "[^1]\\(x), the bracket escaped"],
    ["[^1][x], the bracket escaped", "[^1]\\[x], the bracket escaped"],
    ["[[notes]]", "\\[\\[notes]]"],
    ["[x] not a box", "\\[x] not a box"],
    ["[a] alone", "\\[a] alone"],
  ])("%s", (value, expected) => {
    expect(write(paragraph(text(value)))).toBe(expected);
  });

  test("a mark just before a link stays escaped", () => {
    const link: EditInline = { type: "link", href: "x", title: null, children: [text("y")] };
    expect(write(paragraph(text("a [^1]"), link))).toBe("a \\[^1][y](x)");
  });
});

describe("writeBlock: spaces at the end", () => {
  test("are dropped at the end and before a line break", () => {
    expect(
      write(
        paragraph(text("one  "), { type: "break" }, text("two "), {
          type: "strong",
          children: [text(" ")],
        }),
      ),
    ).toBe("one\\\ntwo");
  });

  test("spaces at the start stay", () => {
    expect(write(paragraph(text(" a")))).toBe("&#x20;a");
  });

  test("an empty paragraph writes nothing", () => {
    expect(write(paragraph())).toBe("");
  });
});

describe("writeBlock: blocks", () => {
  test("heading", () => {
    expect(write(block({ type: "heading", depth: 2, inline: [text("Title #")] }))).toBe(
      "## Title \\#",
    );
  });

  test("code block, with a fence longer than any inside", () => {
    expect(write(block({ type: "code", lang: "ts", text: "a\n```\nb" }))).toBe(
      "````ts\na\n```\nb\n````",
    );
  });

  test("divider", () => {
    expect(write(block({ type: "thematic-break" }))).toBe("---");
  });

  test("quote, with a blank quote line between its blocks", () => {
    const quote = block({ type: "quote" }, [paragraph(text("one")), paragraph(text("two"))]);
    expect(write(quote)).toBe("> one\n>\n> two");
  });

  test("a quote inside a quote", () => {
    const inner = block({ type: "quote" }, [paragraph(text("a")), paragraph(text("b"))]);
    expect(write(block({ type: "quote" }, [inner]))).toBe("> > a\n> >\n> > b");
  });

  test("an empty quote", () => {
    expect(write(block({ type: "quote" }))).toBe(">");
  });

  test("a continued block keeps its ID comment", () => {
    expect(write(block({ type: "paragraph", inline: [text("x")] }, [], "b1"))).toBe(
      `<!-- nido:block-id=${ID} -->\nx`,
    );
    expect(write(block({ type: "paragraph", inline: [text("x")] }, [], "b2"))).toBe("x");
  });

  test("kept and exact blocks", () => {
    expect(write({ kind: "keep", key: "b4" })).toBe("kept b4");
    expect(write({ kind: "exact", text: "| a |\r\n  | - |\r\n", front: "- " })).toBe(
      "| a |\n| - |",
    );
  });
});
