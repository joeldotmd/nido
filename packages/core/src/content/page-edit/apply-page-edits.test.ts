import { describe, expect, test } from "bun:test";
import type {
  EditBlock,
  EditBlockData,
  EditInline,
  LinkTarget,
  PageBlock,
  PageEdit,
} from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { pageBlocks } from "../page-blocks.js";
import {
  applyPageEdits,
  checkBytes,
  type EditRefusalReason,
  type PageEditResult,
} from "./apply-page-edits.js";
import { frontAt } from "./block-place.js";
import { blockReadings } from "./edit-reading.js";

const ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
const OTHER_ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ac";

const external = (): LinkTarget => ({ kind: "external", href: "" });

function blocksOf(text: string): PageBlock[] {
  return pageBlocks(mdastParser.parse(text, 0), {
    source: text,
    byteOffset: (offset) => offset,
    linkTarget: external,
  });
}

const apply = (text: string, edits: PageEdit[]): PageEditResult =>
  applyPageEdits(text, edits, { parser: mdastParser });

/** The written text; fails the test when an edit is refused. */
function written(text: string, ...edits: PageEdit[]): string {
  const result = apply(text, edits);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  return result.text;
}

const text = (value: string): EditInline => ({ type: "text", value });

function block(
  data: EditBlockData,
  children: EditBlock[] = [],
  continues: string | null = null,
): EditBlock {
  return { kind: "new", data, continues, children };
}

const paragraph = (value: string, continues: string | null = null): EditBlock =>
  block({ type: "paragraph", inline: [text(value)] }, [], continues);

const keep = (key: string): EditBlock => ({ kind: "keep", key });

const edit = (
  parent: string | null,
  from: number,
  to: number,
  ...blocks: EditBlock[]
): PageEdit => ({
  parent,
  from,
  to,
  blocks,
});

const THREE = "one\n\ntwo\n\nthree\n";

describe("applyPageEdits: each action at the top level", () => {
  test("replace", () => {
    expect(written(THREE, edit(null, 1, 2, paragraph("TWO", "b1")))).toBe("one\n\nTWO\n\nthree\n");
  });

  test("insert before a block", () => {
    expect(written(THREE, edit(null, 1, 1, paragraph("new")))).toBe("one\n\nnew\n\ntwo\n\nthree\n");
  });

  test("insert at the start", () => {
    expect(written(THREE, edit(null, 0, 0, paragraph("new")))).toBe("new\n\none\n\ntwo\n\nthree\n");
  });

  test("append", () => {
    expect(written(THREE, edit(null, 3, 3, paragraph("new")))).toBe("one\n\ntwo\n\nthree\n\nnew\n");
  });

  test("delete in the middle, with its blank line", () => {
    expect(written(THREE, edit(null, 1, 2))).toBe("one\n\nthree\n");
  });

  test("delete the first and the last", () => {
    expect(written(THREE, edit(null, 0, 1))).toBe("two\n\nthree\n");
    expect(written(THREE, edit(null, 2, 3))).toBe("one\n\ntwo\n");
  });

  test("delete everything", () => {
    expect(written(THREE, edit(null, 0, 3))).toBe("\n");
  });

  test("write into an empty Page, after its frontmatter", () => {
    expect(written("", edit(null, 0, 0, paragraph("new")))).toBe("new\n");
    expect(written("---\na: 1\n---\n", edit(null, 0, 0, paragraph("new")))).toBe(
      "---\na: 1\n---\nnew\n",
    );
  });

  test("write into an empty Page whose file ends right after its frontmatter", () => {
    const front = `---\nid: ${ID}\ntitle: Trip\n---`;
    expect(written(front, edit(null, 0, 0, paragraph("Hello")))).toBe(`${front}\nHello\n`);
    const windows = front.replaceAll("\n", "\r\n");
    expect(written(windows, edit(null, 0, 0, paragraph("Hello")))).toBe(`${windows}\r\nHello\r\n`);
  });

  test("split and join", () => {
    expect(written(THREE, edit(null, 1, 2, paragraph("t", "b1"), paragraph("wo")))).toBe(
      "one\n\nt\n\nwo\n\nthree\n",
    );
    expect(written(THREE, edit(null, 0, 2, paragraph("onetwo", "b0")))).toBe("onetwo\n\nthree\n");
  });

  test("change type", () => {
    const heading = block({ type: "heading", depth: 1, inline: [text("two")] }, [], "b1");
    expect(written(THREE, edit(null, 1, 2, heading))).toBe("one\n\n# two\n\nthree\n");
  });

  test("kept blocks are copied byte for byte, in their new order", () => {
    const source = "one  \n\n*two*\n";
    expect(written(source, edit(null, 0, 2, keep("b1"), keep("b0")))).toBe("*two*\n\none  \n");
  });

  test("an append at a quote's end and a delete of the block after it", () => {
    expect(written("> a\n\nb\n", edit(null, 1, 2), edit("b0", 1, 1, paragraph("x")))).toBe(
      "> a\n>\n> x\n",
    );
  });

  test("an append at a quote's end goes inside it, before an append after the quote", () => {
    const after = edit(null, 1, 1, paragraph("P"));
    const inside = edit("b0", 1, 1, paragraph("x"));
    expect(written("> a\n", after, inside)).toBe("> a\n>\n> x\n\nP\n");
    expect(written("> a\n", inside, after)).toBe("> a\n>\n> x\n\nP\n");
  });

  test("touching edits are written as one", () => {
    expect(
      written(THREE, edit(null, 0, 1, paragraph("ONE")), edit(null, 1, 2, paragraph("TWO"))),
    ).toBe("ONE\n\nTWO\n\nthree\n");
  });

  test("each block kind", () => {
    const blocks = [
      block({ type: "heading", depth: 3, inline: [text("h")] }),
      block({ type: "code", lang: null, text: "x = 1" }),
      block({ type: "thematic-break" }),
      block({ type: "quote" }, [paragraph("q")]),
    ];
    expect(written("a\n", edit(null, 1, 1, ...blocks))).toBe(
      "a\n\n### h\n\n```\nx = 1\n```\n\n---\n\n> q\n",
    );
  });

  test("Windows line endings stay", () => {
    expect(
      written(
        "one\r\n\r\ntwo\r\n",
        edit(null, 1, 1, block({ type: "quote" }, [paragraph("a"), paragraph("b")])),
      ),
    ).toBe("one\r\n\r\n> a\r\n>\r\n> b\r\n\r\ntwo\r\n");
  });
});

describe("applyPageEdits: line breaks between blocks already there", () => {
  const MARKER = '<!-- nido:collection views="This week, Board" -->';
  const BLOCK = `# Home\n\n${MARKER}\n[Tasks](Tasks/page.md)\n\nAfter.\n`;
  const source = (value: string, continues: string): EditBlock =>
    block({ type: "source", text: value, name: null }, [], continues);
  const link = (continues: string): EditBlock =>
    block(
      {
        type: "paragraph",
        inline: [
          {
            type: "link",
            href: "Tasks/page.md",
            title: null,
            children: [text("Tasks")],
          },
        ],
      },
      [],
      continues,
    );
  const heading = (value: string, continues: string | null = null): EditBlock =>
    block({ type: "heading", depth: 1, inline: [text(value)] }, [], continues);

  test("a collection block sent back as it was read keeps its link right under the marker", () => {
    expect(written(BLOCK, edit(null, 1, 3, source(MARKER, "b1"), link("b2")))).toBe(BLOCK);
  });

  test("a collection block inside a quote keeps its two lines together", () => {
    const quoted = `> ${MARKER}\n> [Tasks](Tasks/page.md)\n`;
    expect(written(quoted, edit("b0", 0, 2, source(MARKER, "b0.0"), link("b0.1")))).toBe(quoted);
  });

  test("a heading right above its text stays right above it when either changes", () => {
    const page = "# Title\nText under.\n\nAfter.\n";
    expect(
      written(page, edit(null, 0, 2, heading("Renamed", "b0"), paragraph("Text under.", "b1"))),
    ).toBe("# Renamed\nText under.\n\nAfter.\n");
    expect(written(page, edit(null, 0, 2, keep("b0"), paragraph("More text.", "b1")))).toBe(
      "# Title\nMore text.\n\nAfter.\n",
    );
  });

  test("blank lines between them stay as many as they were", () => {
    const page = "one\n\n\ntwo\n";
    expect(written(page, edit(null, 0, 2, paragraph("ONE", "b0"), paragraph("TWO", "b1")))).toBe(
      "ONE\n\n\nTWO\n",
    );
  });

  test("a new block between them gets a blank line on each side", () => {
    const page = "# Title\nText under.\n";
    expect(written(page, edit(null, 0, 2, keep("b0"), paragraph("New."), keep("b1")))).toBe(
      "# Title\n\nNew.\n\nText under.\n",
    );
  });

  test("blocks moved apart or out of order are written with a blank line", () => {
    const page = "# Title\nText under.\n";
    expect(written(page, edit(null, 0, 2, keep("b1"), keep("b0")))).toBe(
      "Text under.\n\n# Title\n",
    );
  });

  test("a block that would run into the one above it now gets a blank line", () => {
    // The heading is now text, which the line under it would continue.
    const page = "# Title\nText under.\n";
    expect(written(page, edit(null, 0, 2, paragraph("Title", "b0"), keep("b1")))).toBe(
      "Title\n\nText under.\n",
    );
  });

  test("a comment that becomes HTML or text gets a blank line, so the text under it stays apart", () => {
    const page = "<!-- draft -->\nText under.\n";
    for (const typed of ["<div>draft</div>", "draft", "<!-- draft", "<!-- a -->\ndraft"]) {
      for (const [below, end] of [
        [paragraph("More text.", "b1"), "More text.\n"],
        [keep("b1"), "Text under.\n"],
      ] satisfies [EditBlock, string][]) {
        expect(written(page, edit(null, 0, 2, source(typed, "b0"), below))).toBe(
          `${typed}\n\n${end}`,
        );
      }
      expect(written(page, edit(null, 0, 1, source(typed, "b0")))).toBe(
        `${typed}\n\nText under.\n`,
      );
    }
    expect(written(page, edit(null, 0, 2, source("<!-- final -->", "b0"), keep("b1")))).toBe(
      "<!-- final -->\nText under.\n",
    );
    const quoted = "> <!-- draft -->\n> Text under.\n";
    expect(written(quoted, edit("b0", 0, 2, source("draft", "b0.0"), keep("b0.1")))).toBe(
      "> draft\n>\n> Text under.\n",
    );
  });

  test("no kind of block right under a comment becomes part of the source typed over it", () => {
    const id = `<!-- nido:block-id=${ID} -->`;
    for (const typed of [
      "<div>",
      "<div>draft</div>",
      "<br>",
      "> draft",
      "[todo]: call them back",
      "text\n\n<div>",
    ]) {
      for (const below of [
        "Text",
        "# Title",
        "- a\n- b",
        "3. a",
        "- [ ] a",
        "> a",
        "> [!note]\n> a",
        "```sh\na\n```",
        "<!-- a -->",
        "***",
        "| a |\n| - |\n| b |",
        "[a]: https://a.example",
        `${id}\n# Title`,
        "<!-- nido:collection -->\n[Tasks](./Tasks/index.md)",
      ]) {
        const page = `<!-- draft -->\n${below}\n`;
        const expected = `${typed}\n\n${below}\n`;
        expect(written(page, edit(null, 0, 1, source(typed, "b0")))).toBe(expected);
        expect(written(page, edit(null, 0, 2, source(typed, "b0"), keep("b1")))).toBe(expected);
      }
    }
    const quoted = "> <!-- draft -->\n> # Title\n";
    expect(written(quoted, edit("b0", 0, 1, source("<div>", "b0.0")))).toBe(
      "> <div>\n>\n> # Title\n",
    );
  });

  test("HTML kept as it was gets a blank line above a block it didn't stand on", () => {
    const page = "<div>\n\n***\n# Title\n";
    expect(written(page, edit(null, 0, 2, keep("b0")))).toBe("<div>\n\n# Title\n");
    expect(written(page, edit(null, 0, 2, keep("b1"), keep("b0")))).toBe(
      "***\n\n<div>\n\n# Title\n",
    );
    const indented = "  <div>\n\n***\n# Title\n";
    expect(written(indented, edit(null, 0, 2, keep("b0")))).toBe("  <div>\n\n# Title\n");
    const quoted = ">  <div>\n>\n> ***\n> # Title\n";
    expect(written(quoted, edit("b0", 0, 2, keep("b0.0")))).toBe(">  <div>\n>\n> # Title\n");
    const closed = "<pre>a</pre>\n# Title\n";
    expect(written(closed, edit(null, 0, 1, keep("b0")))).toBe(closed);
    expect(written(closed, edit(null, 0, 2, keep("b0"), keep("b1")))).toBe(closed);
  });

  test("link definitions right under each other stay so, unless one becomes text", () => {
    const page = "[a]: https://a.example\n[b]: https://b.example\n";
    const b = "[b]: https://b.example";
    expect(
      written(page, edit(null, 0, 2, source("[a]: https://c.example", "b0"), source(b, "b1"))),
    ).toBe(`[a]: https://c.example\n${b}\n`);
    expect(written(page, edit(null, 0, 2, source("a", "b0"), source(b, "b1")))).toBe(`a\n\n${b}\n`);
  });
});

describe("applyPageEdits: inside a quote", () => {
  const QUOTE = "> a\n>\n> b\n";

  test("replace, insert, append and delete", () => {
    expect(written(QUOTE, edit("b0", 1, 2, paragraph("B")))).toBe("> a\n>\n> B\n");
    expect(written(QUOTE, edit("b0", 1, 1, paragraph("new")))).toBe("> a\n>\n> new\n>\n> b\n");
    expect(written(QUOTE, edit("b0", 2, 2, paragraph("new")))).toBe("> a\n>\n> b\n>\n> new\n");
    expect(written(QUOTE, edit("b0", 0, 1))).toBe("> b\n");
    expect(written(QUOTE, edit("b0", 1, 2))).toBe("> a\n");
  });

  test("a block of several lines gets the quote marks on each", () => {
    const code = block({ type: "code", lang: "sh", text: "a\n\nb" });
    expect(written(QUOTE, edit("b0", 1, 2, code))).toBe("> a\n>\n> ```sh\n> a\n>\n> b\n> ```\n");
  });

  test("a quote nested in a quote", () => {
    expect(written("> > x\n", edit("b0.0", 0, 1, paragraph("y")))).toBe("> > y\n");
  });
});

describe("applyPageEdits: inside a list item", () => {
  const ITEM = "- item\n\n  para\n\n- next\n";

  test("replace and insert the item's blocks", () => {
    expect(written(ITEM, edit("b0.0", 0, 1, paragraph("PARA")))).toBe(
      "- item\n\n  PARA\n\n- next\n",
    );
    expect(written(ITEM, edit("b0.0", 1, 1, paragraph("more")))).toBe(
      "- item\n\n  para\n\n  more\n\n- next\n",
    );
  });

  test("delete an item's last block with the blank line before it", () => {
    expect(written(ITEM, edit("b0.0", 0, 1))).toBe("- item\n\n- next\n");
  });

  test("add a block to an item that holds only its first line", () => {
    expect(written("- item\n- next\n", edit("b0.0", 0, 0, paragraph("more")))).toBe(
      "- item\n\n  more\n- next\n",
    );
  });

  test("an empty edit under an item that holds only its first line writes nothing", () => {
    expect(written("- item\n", edit("b0.0", 0, 0))).toBe("- item\n");
  });

  test("a numbered item's blocks line up with its text", () => {
    expect(written("10. item\n\n    para\n", edit("b0.0", 0, 1, paragraph("a\nb")))).toBe(
      "10. item\n\n    a\n    b\n",
    );
  });
});

// A paragraph before a list and its new first item share a text offset. Write the paragraph first
// or Markdown reads it as part of the item. At the end of a list, the item comes first.
describe("applyPageEdits: two blocks put in at one place in the text", () => {
  const item = (value: string): EditBlock =>
    block({ type: "list-item", checked: null, inline: [text(value)] });

  test("a paragraph right before a list and a new first item", () => {
    expect(
      written(
        "Intro.\n\n- A stays.\n- B stays.\n\nEnd.\n",
        edit(null, 1, 1, paragraph("Put in by me.")),
        edit("b1", 0, 0, item("Top mine.")),
      ),
    ).toBe("Intro.\n\nPut in by me.\n\n- Top mine.\n- A stays.\n- B stays.\n\nEnd.\n");
  });

  test("the same as the file's first block", () => {
    expect(
      written(
        "- A stays.\n- B stays.\n",
        edit(null, 0, 0, paragraph("Put in by me.")),
        edit("b0", 0, 0, item("Top mine.")),
      ),
    ).toBe("Put in by me.\n\n- Top mine.\n- A stays.\n- B stays.\n");
  });

  test("the same inside a quote", () => {
    expect(
      written(
        "> Intro.\n>\n> - A stays.\n> - B stays.\n",
        edit("b0", 1, 1, paragraph("Put in by me.")),
        edit("b0.1", 0, 0, item("Top mine.")),
      ),
    ).toBe("> Intro.\n>\n> Put in by me.\n>\n> - Top mine.\n> - A stays.\n> - B stays.\n");
  });

  test("three levels: before a quote, at its start, and at the start of its list", () => {
    expect(
      written(
        "Intro.\n\n> - A.\n",
        edit(null, 1, 1, paragraph("P.")),
        edit("b1", 0, 0, paragraph("Q0.")),
        edit("b1.0", 0, 0, item("I0.")),
      ),
    ).toBe("Intro.\n\nP.\n\n> Q0.\n>\n> - I0.\n> - A.\n");
  });

  test("at a container's end the inner block still goes first", () => {
    expect(
      written("- a\n- b\n", edit("b0", 2, 2, item("c")), edit(null, 1, 1, paragraph("After."))),
    ).toBe("- a\n- b\n- c\n\nAfter.\n");
    expect(
      written(
        "> - a\n",
        edit("b0.0", 1, 1, item("b")),
        edit("b0", 1, 1, paragraph("After.")),
        edit(null, 1, 1, paragraph("Out.")),
      ),
    ).toBe("> - a\n> - b\n>\n> After.\n\nOut.\n");
  });
});

describe("applyPageEdits: block IDs", () => {
  const MARKED = `<!-- nido:block-id=${ID} -->\none\n\ntwo\n`;

  test("a block that continues one with an ID keeps it", () => {
    expect(written(MARKED, edit(null, 0, 1, paragraph("ONE", "b0")))).toBe(
      `<!-- nido:block-id=${ID} -->\nONE\n\ntwo\n`,
    );
  });

  test("on a split, the first part keeps the ID", () => {
    expect(written(MARKED, edit(null, 0, 1, paragraph("o", "b0"), paragraph("ne")))).toBe(
      `<!-- nido:block-id=${ID} -->\no\n\nne\n\ntwo\n`,
    );
  });

  test("a delete takes the ID comment with the block", () => {
    expect(written(MARKED, edit(null, 0, 1))).toBe("two\n");
  });

  test("new content that continues nothing has no ID", () => {
    expect(written(MARKED, edit(null, 0, 1, paragraph("ONE")))).toBe("ONE\n\ntwo\n");
  });

  test("an ID inside a quote keeps its quote marks", () => {
    const source = `> <!-- nido:block-id=${ID} -->\n> a\n`;
    expect(written(source, edit("b0", 0, 1, paragraph("b", "b0.0")))).toBe(
      `> <!-- nido:block-id=${ID} -->\n> b\n`,
    );
  });
});

describe("applyPageEdits: refusals", () => {
  test("a bad edit is named among good ones, and nothing is written", () => {
    const result = apply(THREE, [
      edit(null, 0, 1, paragraph("x")),
      edit("b9", 0, 0),
      edit(null, 2, 3),
    ]);
    expect(result).toEqual({
      ok: false,
      refused: [{ edit: 1, reason: "malformed", message: "No block b9 to edit inside." }],
    });
  });

  test.each<[string, PageEdit[], number, EditRefusalReason]>([
    ["a run outside the parent", [edit(null, 2, 5)], 0, "malformed"],
    ["a run backwards", [edit(null, 2, 1)], 0, "malformed"],
    ["a parent that holds no blocks", [edit("b0", 0, 0)], 0, "malformed"],
    ["a kept block outside the run", [edit(null, 0, 1, keep("b2"))], 0, "malformed"],
    ["a block kept twice", [edit(null, 0, 1, keep("b0"), keep("b0"))], 0, "malformed"],
    [
      "a block kept and continued",
      [edit(null, 0, 1, keep("b0"), paragraph("x", "b0"))],
      0,
      "malformed",
    ],
    ["overlapping runs", [edit(null, 0, 2), edit(null, 1, 3)], 1, "malformed"],
    [
      "two inserts at one place",
      [edit(null, 1, 1, paragraph("a")), edit(null, 1, 1, paragraph("b"))],
      1,
      "malformed",
    ],
    [
      "an insert touching a replace",
      [edit(null, 0, 1, paragraph("a")), edit(null, 1, 1, paragraph("b"))],
      1,
      "malformed",
    ],
    [
      "a heading with a line break",
      [
        edit(
          null,
          0,
          1,
          block({ type: "heading", depth: 1, inline: [text("a"), { type: "break" }] }),
        ),
      ],
      0,
      "malformed",
    ],
    [
      "a paragraph with blocks",
      [edit(null, 0, 1, block({ type: "paragraph", inline: [] }, [paragraph("x")]))],
      0,
      "malformed",
    ],
    [
      "a new list without items",
      [edit(null, 0, 1, block({ type: "list", ordered: false, start: null }))],
      0,
      "malformed",
    ],
    [
      "a list item outside a list",
      [edit(null, 0, 1, block({ type: "list-item", checked: null, inline: [] }))],
      0,
      "malformed",
    ],
  ])("%s", (_, edits, named, reason) => {
    const result = apply(THREE, edits);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refused.map((item) => [item.edit, item.reason])).toEqual([[named, reason]]);
  });

  test("an edit inside another edit's run", () => {
    const result = apply("> a\n\nb\n", [edit(null, 0, 1), edit("b0", 0, 1, paragraph("x"))]);
    expect(result.ok ? [] : result.refused.map((item) => [item.edit, item.reason])).toEqual([
      [1, "malformed"],
    ]);
  });

  test("a list holds only list items", () => {
    const result = apply("- a\n- b\n", [edit("b0", 0, 1, paragraph("x"))]);
    expect(result.ok ? [] : result.refused.map((item) => item.reason)).toEqual(["malformed"]);
    expect(written("- a\n- b\n", edit("b0", 0, 2, keep("b0.1"), keep("b0.0")))).toBe("- b\n- a\n");
  });

  test("an empty quote can't take blocks yet", () => {
    const result = apply(">\n", [edit("b0", 0, 0, paragraph("x"))]);
    expect(result.ok ? [] : result.refused.map((item) => item.reason)).toEqual(["cannot-write"]);
  });
});

describe("checkBytes", () => {
  test("text outside the regions must be the same", () => {
    expect(checkBytes("abc", "aXYc", [{ start: 1, end: 2, text: "XY" }])).toBe(true);
    expect(checkBytes("abc", "aXYd", [{ start: 1, end: 2, text: "XY" }])).toBe(false);
    expect(checkBytes("abc", "Xbc", [{ start: 1, end: 2, text: "X" }])).toBe(false);
    expect(
      checkBytes("abcd", "aXd", [
        { start: 1, end: 2, text: "" },
        { start: 2, end: 3, text: "X" },
      ]),
    ).toBe(true);
  });

  test("overlapping regions fail", () => {
    expect(
      checkBytes("abcd", "aXd", [
        { start: 1, end: 3, text: "X" },
        { start: 2, end: 3, text: "" },
      ]),
    ).toBe(false);
  });
});

describe("applyPageEdits: how the written blocks read", () => {
  const retakeOf = (source: string, ...edits: PageEdit[]) => {
    const result = apply(source, edits);
    if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
    return result.retake;
  };

  test("an edit that reads as sent hands nothing back", () => {
    expect(
      retakeOf(THREE, edit(null, 1, 2, paragraph("# looks like *Markdown* [x](y) 1. `z`", "b1"))),
    ).toEqual([]);
  });

  test("spaces dropped at a block's end don't count", () => {
    expect(retakeOf(THREE, edit(null, 1, 2, paragraph("two  ", "b1")))).toEqual([]);
  });

  test("a mark of only spaces at a line's end goes, and the spaces before it too", () => {
    const spaces = (type: "strong" | "emphasis"): EditInline => ({ type, children: [text(" ")] });
    const sent = (...inline: EditInline[]) =>
      edit(null, 1, 2, block({ type: "paragraph", inline }, [], "b1"));
    expect(retakeOf(THREE, sent(text("two "), spaces("strong")))).toEqual([]);
    expect(
      retakeOf(THREE, sent(text("a "), spaces("emphasis"), { type: "break" }, text("b"))),
    ).toEqual([]);
  });

  test("pieces, marks, a bare address and a hidden link title read back as sent", () => {
    const inline: EditInline[] = [
      { type: "wiki-link", source: "[[Notes|n]]" },
      text(" and "),
      { type: "image", source: "![a](x.png)" },
      text(" "),
      { type: "html", source: "<kbd>" },
      text("K"),
      { type: "html", source: "</kbd>" },
      text(" "),
      { type: "strike", children: [text("s")] },
      text(" "),
      { type: "strong", children: [{ type: "emphasis", children: [text("bi")] }] },
      text(" "),
      {
        type: "link",
        href: "https://example.com",
        title: null,
        children: [text("https://example.com")],
      },
      text(" "),
      { type: "link", href: "notes.md", title: `nido:${ID}`, children: [text("notes")] },
    ];
    const changed = block({ type: "paragraph", inline }, [], "b1");
    expect(retakeOf(THREE, edit(null, 1, 2, changed))).toEqual([]);
  });

  test("bold and italic read the same whichever is outside and however they're marked", () => {
    const own = (source: string) => blockReadings(blocksOf(source), source)[0]?.own;
    for (const source of ["**_x_**", "_**x**_", "*__x__*", "__*x*__"]) {
      expect(own(source)).toBe(own("***x***"));
    }
    expect(own("_x_")).toBe(own("*x*"));
    expect(own("__x__")).toBe(own("**x**"));
    expect(own("***a** b*")).not.toBe(own("***a* b**"));
  });

  test("bold and italic sent either way round read back as sent", () => {
    const x = [text("x")];
    for (const inline of [
      [{ type: "strong", children: [{ type: "emphasis", children: x }] }],
      [{ type: "emphasis", children: [{ type: "strong", children: x }] }],
    ] satisfies EditInline[][]) {
      const result = apply(THREE, [
        edit(null, 1, 2, block({ type: "paragraph", inline }, [], "b1")),
      ]);
      expect(result).toEqual({
        ok: true,
        text: "one\n\n***x***\n\nthree\n",
        retake: [],
        strayCellsDropped: 0,
      });
    }
  });

  test("underline inside bold, italic and strikethrough reads back as sent, written around them", () => {
    const u = (...children: EditInline[]): EditInline => ({ type: "underline", children });
    const x = [text("x")];
    for (const [inline, written] of [
      [[{ type: "strike", children: [u(...x)] }], "<u>~~x~~</u>"],
      [
        [{ type: "strong", children: [{ type: "emphasis", children: [u(...x)] }] }],
        "<u>***x***</u>",
      ],
      [
        [
          {
            type: "strong",
            children: [{ type: "emphasis", children: [{ type: "strike", children: [u(...x)] }] }],
          },
        ],
        "<u>***~~x~~***</u>",
      ],
    ] satisfies [EditInline[], string][]) {
      const result = apply(THREE, [
        edit(null, 1, 2, block({ type: "paragraph", inline }, [], "b1")),
      ]);
      expect(result).toEqual({
        ok: true,
        text: `one\n\n${written}\n\nthree\n`,
        retake: [],
        strayCellsDropped: 0,
      });
    }
  });

  test("a block in another style, sent back as read, isn't handed back, and its neighbors keep their marks", () => {
    const source = "**_x_**\n\n_y_ and __z__\n\nthree\n";
    const asRead = block(
      {
        type: "paragraph",
        inline: [{ type: "strong", children: [{ type: "emphasis", children: [text("x")] }] }],
      },
      [],
      "b0",
    );
    expect(apply(source, [edit(null, 0, 1, asRead)])).toEqual({
      ok: true,
      text: "***x***\n\n_y_ and __z__\n\nthree\n",
      retake: [],
      strayCellsDropped: 0,
    });
  });

  test("an address sent as text is written to read back as text, so the block isn't handed back", () => {
    const sent = edit(null, 1, 2, paragraph("see https://example.com", "b1"));
    expect(written(THREE, sent)).toBe("one\n\nsee https\\://example.com\n\nthree\n");
    expect(retakeOf(THREE, sent)).toEqual([]);
  });

  test("an edited block that reads differently is handed back", () => {
    const html = block({
      type: "paragraph",
      inline: [{ type: "html", source: "<div>" }, text(" x")],
    });
    expect(retakeOf(THREE, edit(null, 1, 2, html))).toEqual([
      { parent: null, from: 1, to: 2, sent: 1 },
    ]);
  });

  test("a stretch inside a quote names the quote", () => {
    const html = block({ type: "paragraph", inline: [{ type: "html", source: "<div>" }] });
    expect(retakeOf("> a\n>\n> b\n", edit("b0", 1, 2, html))).toEqual([
      { parent: "b0", from: 1, to: 2, sent: 1 },
    ]);
  });

  // Removing a block can change how its neighbors read.
  test.each<[string, string, { from: number; to: number; sent: number }[]]>([
    [
      "a paragraph between two `-` lists",
      "- a\n- b\n\nmid\n\n- c\n- d\n",
      [{ from: 0, to: 1, sent: 2 }],
    ],
    [
      "a paragraph between two numbered lists",
      "1. a\n2. b\n\nmid\n\n1. c\n2. d\n",
      [{ from: 0, to: 1, sent: 2 }],
    ],
    [
      "a divider between two task lists",
      "- [ ] a\n\n---\n\n- [x] b\n",
      [{ from: 0, to: 1, sent: 2 }],
    ],
    [
      "a heading between a list and an indented line",
      "- a\n\n# H\n\n  tail\n",
      [{ from: 0, to: 1, sent: 2 }],
    ],
    [
      "an HTML comment between a list and indented code",
      "- a\n\n<!-- end -->\n\n    code\n",
      [{ from: 0, to: 1, sent: 2 }],
    ],
    ["a paragraph between a `*` list and a `-` list", "* a\n\nmid\n\n- c\n", []],
    ["a paragraph between two quotes", "> q1\n\nmid\n\n> q2\n", []],
  ])("delete %s", (_, source, stretches) => {
    expect(retakeOf(source, edit(null, 1, 2))).toEqual(
      stretches.map((stretch) => ({ parent: null, ...stretch })),
    );
  });
});

describe("applyPageEdits: a block sent as its exact text", () => {
  const table = "| a | b |\n| - | - |\n| 1 | 2 |";
  // Blocks the editor can't edit, deleted and then put back.
  const cases: { name: string; source: string; type: string; sameBytes: boolean }[] = [
    {
      name: "table, top level",
      source: `one\n\n${table}\n\ntwo\n`,
      type: "table",
      sameBytes: true,
    },
    {
      name: "table in a bullet item",
      source: "- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n\n- next\n",
      type: "table",
      sameBytes: true,
    },
    {
      name: "table in a nested numbered item",
      source: "1. top\n   - inner\n\n     | a | b |\n     | - | - |\n     | 1 | 2 |\n\n2. next\n",
      type: "table",
      sameBytes: true,
    },
    {
      name: "table in a quote in an item",
      source: "- item\n\n  > x\n  >\n  > | a | b |\n  > | - | - |\n  > | 1 | 2 |\n\n- next\n",
      type: "table",
      sameBytes: true,
    },
    {
      name: "HTML block in an item",
      source: "- item\n\n  <details>\n  <summary>s</summary>\n  body\n  </details>\n\n- next\n",
      type: "opaque",
      sameBytes: true,
    },
    {
      name: "callout in an item, with a blank quote line",
      source: "- item\n\n  > [!NOTE]\n  > first\n  >\n  > second\n\n- next\n",
      type: "callout",
      sameBytes: true,
    },
    {
      name: "table in an item, Windows line endings",
      source: "- item\r\n\r\n  | a | b |\r\n  | - | - |\r\n  | 1 | 2 |\r\n\r\n- next\r\n",
      type: "table",
      sameBytes: true,
    },
    {
      // Put back with the item's own indent, two spaces: it reads the same.
      name: "table in a tab-indented item",
      source: "- item\n\n\t| a | b |\n\t| - | - |\n\t| 1 | 2 |\n\n- next\n",
      type: "table",
      sameBytes: false,
    },
    {
      name: "table with a block ID in an item",
      source: `- item\n\n  <!-- nido:block-id=${ID} -->\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n\n- next\n`,
      type: "table",
      sameBytes: true,
    },
    {
      // Put back with the first line's quote marks on every line: it reads the same.
      name: "table in a quote in a quote, its later lines' marks written closer",
      source: "> > x\n> >\n> > | a | b |\n>> | - | - |\n>> | 1 | 2 |\n",
      type: "table",
      sameBytes: false,
    },
    {
      name: "colon fence in an item",
      source: "- item\n\n  :::{figure} x.png\n  caption\n  :::\n\n- next\n",
      type: "colon-fence",
      sameBytes: true,
    },
  ];

  /** The first block of the type, with its parent's key and its place there. */
  function find(
    blocks: PageBlock[],
    type: string,
    parent: string | null = null,
  ): { block: PageBlock; parent: string | null; index: number } | null {
    for (const [index, item] of blocks.entries()) {
      if (item.data.type === type) return { block: item, parent, index };
      const inside = find(item.children, type, item.key);
      if (inside) return inside;
    }
    return null;
  }

  test.each(cases)("$name: deleted, then put back", ({ source, type, sameBytes }) => {
    const found = find(blocksOf(source), type);
    if (found === null) throw new Error(`No ${type} block`);
    const { block: original, parent, index } = found;
    const exact: EditBlock = {
      kind: "exact",
      text: source.slice(original.range.start, original.range.end),
      front: frontAt(source, original.range.start),
    };
    const deleted = written(source, edit(parent, index, index + 1));
    expect(find(blocksOf(deleted), type)).toBeNull();
    const result = apply(deleted, [edit(parent, index, index, exact)]);
    if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
    expect(result.retake).toEqual([]);
    if (sameBytes) expect(result.text).toBe(source);
    expect(blockReadings(blocksOf(result.text), result.text)).toEqual(
      blockReadings(blocksOf(source), source),
    );
  });

  test("a table from an item, put at the top level and into a deeper item", () => {
    const source = "- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n";
    const exact: EditBlock = { kind: "exact", text: source.slice(10).trimEnd(), front: "  " };
    expect(written("one\n", edit(null, 1, 1, exact))).toBe(`one\n\n${table}\n`);
    expect(written("- a\n  - b\n", edit("b0.0.0.0", 0, 0, exact))).toBe(
      "- a\n  - b\n\n    | a | b |\n    | - | - |\n    | 1 | 2 |\n",
    );
  });

  test("a kept table in a quote in a quote stays a table when a block beside it changes", () => {
    const source = "> > x\n> >\n> > | a | b |\n>> | - | - |\n>> | 1 | 2 |\n";
    expect(written(source, edit("b0.0", 0, 2, paragraph("X", "b0.0.0"), keep("b0.0.1")))).toBe(
      "> > X\n> >\n> > | a | b |\n> > | - | - |\n> > | 1 | 2 |\n",
    );
  });

  test("a block from the top level put into a quote", () => {
    const exact: EditBlock = { kind: "exact", text: "```\na\n\nb\n```", front: "" };
    expect(written("> x\n", edit("b0", 1, 1, exact))).toBe("> x\n>\n> ```\n> a\n>\n> b\n> ```\n");
  });

  test("an exact block goes into a list only inside an item", () => {
    const result = apply("- a\n", [edit("b0", 1, 1, { kind: "exact", text: "- b", front: "" })]);
    expect(result.ok ? [] : result.refused.map((item) => item.reason)).toEqual(["malformed"]);
  });
});

describe("applyPageEdits: a divider on a file's first line", () => {
  const divider = (): EditBlock => block({ type: "thematic-break" });

  test("one added at the top of a file without frontmatter is written ***", () => {
    expect(written("a\n\n---\n\nb\n", edit(null, 0, 0, divider()))).toBe("***\n\na\n\n---\n\nb\n");
  });

  test("deleting the text above one writes it ***, so the text under it stays on the Page", () => {
    const source = "intro\n\n---\n\ntitle: Mine\n\n---\n\nrest\n";
    expect(written(source, edit(null, 0, 1))).toBe("***\n\ntitle: Mine\n\n---\n\nrest\n");
    const windows = source.replaceAll("\n", "\r\n");
    expect(written(windows, edit(null, 0, 1))).toBe(
      "***\r\n\r\ntitle: Mine\r\n\r\n---\r\n\r\nrest\r\n",
    );
  });

  test("one already first is written *** only when a save adds a --- line that would close it", () => {
    expect(written("---\n\na\n", edit(null, 1, 2, paragraph("A", "b1")))).toBe("---\n\nA\n");
    expect(written("---\n\na\n", edit(null, 2, 2, divider()))).toBe("***\n\na\n\n---\n");
  });

  test("one at the top of a Page under frontmatter stays ---", () => {
    expect(written(`---\nid: ${ID}\n---\na\n`, edit(null, 0, 0, divider()))).toBe(
      `---\nid: ${ID}\n---\n---\n\na\n`,
    );
  });
});

describe("applyPageEdits: nothing else changes", () => {
  test("an empty edit on an empty Page writes nothing", () => {
    expect(written("", edit(null, 0, 0))).toBe("");
    expect(written(`---\nid: ${ID}\n---\n`, edit(null, 0, 0))).toBe(`---\nid: ${ID}\n---\n`);
  });

  test("a block with another ID next to the edit is untouched", () => {
    const source = `a\n\n<!-- nido:block-id=${OTHER_ID} -->\nb\n`;
    expect(written(source, edit(null, 0, 1, paragraph("A", "b0")))).toBe(
      `A\n\n<!-- nido:block-id=${OTHER_ID} -->\nb\n`,
    );
  });
});

describe("applyPageEdits: footnote marks and reference links", () => {
  test("an edited paragraph keeps them working, and reads back as sent", () => {
    const start = "More[^1] on [the docs][d].\n\n[^1]: A note.\n\n[d]: https://example.com\n";
    const result = apply(start, [
      edit(null, 0, 1, paragraph("More words[^1] on [the docs][d].", "b0")),
    ]);
    expect(result).toEqual({
      ok: true,
      text: "More words[^1] on [the docs][d].\n\n[^1]: A note.\n\n[d]: https://example.com\n",
      retake: [],
      strayCellsDropped: 0,
    });
  });
});
