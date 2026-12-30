import { describe, expect, test } from "bun:test";
import type { EditBlock, EditBlockData, EditInline, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { mergePageEdits } from "../page-merge/merge-page-edits.js";
import { applyPageEdits } from "./apply-page-edits.js";
import { readDocument } from "./start-document.js";

const text = (value: string): EditInline => ({ type: "text", value });
const keep = (key: string): EditBlock => ({ kind: "keep", key });
const block = (
  data: EditBlockData,
  continues: string | null = null,
  children: EditBlock[] = [],
): EditBlock => ({
  kind: "new",
  data,
  continues,
  children,
});
const paragraph = (value: string, continues: string | null = null) =>
  block({ type: "paragraph", inline: [text(value)] }, continues);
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

/** The callout at `key` sent back with a new kind and title, its blocks kept. */
function firstLine(source: string, key: string, kind: string, title: string): PageEdit {
  const callout = readDocument(source, mdastParser).byKey.get(key)!;
  const parts = key.split(".");
  const at = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
  const parent = parts.length === 1 ? null : parts.slice(0, -1).join(".");
  const children = callout.children.map((child) => keep(child.key));
  const data: EditBlockData = { type: "callout", kind, title: title === "" ? [] : [text(title)] };
  return edit(parent, at, at + 1, block(data, key, children));
}

function written(source: string, ...edits: PageEdit[]): string {
  const result = applyPageEdits(source, edits, { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

const QUOTED = "> [!NOTE] Title\n> One.\n>\n> Two.\n";
const FENCED = ":::{note} Title\n:class: wide\n\nOne.\n\nTwo.\n:::\n";

describe("a callout's body", () => {
  test("a paragraph changed, added and deleted, written in a quote", () => {
    expect(written(QUOTED, edit("b0", 1, 2, paragraph("TWO", "b0.1")))).toBe(
      "> [!NOTE] Title\n> One.\n>\n> TWO\n",
    );
    expect(written(QUOTED, edit("b0", 2, 2, paragraph("Three.")))).toBe(
      "> [!NOTE] Title\n> One.\n>\n> Two.\n>\n> Three.\n",
    );
    expect(written(QUOTED, edit("b0", 1, 2))).toBe("> [!NOTE] Title\n> One.\n");
  });

  test("a paragraph changed, added and deleted, written in a fence, its option lines kept", () => {
    expect(written(FENCED, edit("b0", 0, 1, paragraph("ONE", "b0.0")))).toBe(
      ":::{note} Title\n:class: wide\n\nONE\n\nTwo.\n:::\n",
    );
    expect(written(FENCED, edit("b0", 2, 2, paragraph("Three.")))).toBe(
      ":::{note} Title\n:class: wide\n\nOne.\n\nTwo.\n\nThree.\n:::\n",
    );
    expect(written(FENCED, edit("b0", 0, 1))).toBe(":::{note} Title\n:class: wide\n\nTwo.\n:::\n");
  });

  test("a list in a callout, and a callout in a list item", () => {
    const list = "> [!TIP]\n> - a\n> - b\n";
    expect(
      written(
        list,
        edit(
          "b0.0",
          1,
          2,
          block({ type: "list-item", checked: null, inline: [text("B")] }, "b0.0.1"),
        ),
      ),
    ).toBe("> [!TIP]\n> - a\n> - B\n");
    const inItem = "- item\n\n  > [!WARNING]\n  > Careful.\n";
    expect(written(inItem, edit("b0.0.0", 0, 1, paragraph("Very careful.", "b0.0.0.0")))).toBe(
      "- item\n\n  > [!WARNING]\n  > Very careful.\n",
    );
  });

  test("a named block's body changes, and its first line is never rewritten", () => {
    const named = ":::{recipe}   Pancakes \nMix.\n:::\n";
    expect(written(named, edit("b0", 0, 1, paragraph("Mix well.", "b0.0")))).toBe(
      ":::{recipe}   Pancakes \nMix well.\n:::\n",
    );
  });

  test("a callout in a callout", () => {
    const nested = "> [!NOTE]\n> Outer.\n>\n> > [!TIP]\n> > Inner.\n";
    expect(written(nested, edit("b0.1", 0, 1, paragraph("INNER", "b0.1.0")))).toBe(
      "> [!NOTE]\n> Outer.\n>\n> > [!TIP]\n> > INNER\n",
    );
  });

  test("blocks added to an empty callout go in its body, written in a quote", () => {
    expect(written("> [!TIP]\n\nAfter.\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      "> [!TIP]\n> New\n\nAfter.\n",
    );
    expect(
      written("> [!NOTE] Title\n", edit("b0", 0, 0, paragraph("One."), paragraph("Two."))),
    ).toBe("> [!NOTE] Title\n> One.\n>\n> Two.\n");
    expect(written("- > [!TIP]\n", edit("b0.0.0", 0, 0, paragraph("New")))).toBe(
      "- > [!TIP]\n  > New\n",
    );
    // The empty lines a body emptied by a save left go.
    expect(written("> [!NOTE] Title\n> \n\nAfter.\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      "> [!NOTE] Title\n> New\n\nAfter.\n",
    );
  });

  test("blocks added to an empty callout go in its body, written in a fence", () => {
    expect(written(":::{tip}\n\n:::\n\nAfter.\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      ":::{tip}\nNew\n:::\n\nAfter.\n",
    );
    expect(
      written(":::{note} Title\n:class: wide\n:::\n", edit("b0", 0, 0, paragraph("New"))),
    ).toBe(":::{note} Title\n:class: wide\n\nNew\n:::\n");
    expect(written("- :::{tip}\n  :::\n", edit("b0.0.0", 0, 0, paragraph("New")))).toBe(
      "- :::{tip}\n  New\n  :::\n",
    );
  });

  test("an empty fenced callout replaced whole is written with its body inside the fence", () => {
    const tip = ":::{tip}\n\n:::\n\nAfter.\n";
    const data: EditBlockData = { type: "callout", kind: "tip", title: [] };
    expect(written(tip, edit(null, 0, 1, block(data, "b0", [paragraph("New")])))).toBe(
      ":::{tip}\n\nNew\n:::\n\nAfter.\n",
    );
    const options = ":::{note} Title\n:class: wide\n:::\n";
    const note: EditBlockData = { type: "callout", kind: "note", title: [text("Title")] };
    expect(written(options, edit(null, 0, 1, block(note, "b0", [paragraph("New")])))).toBe(
      ":::{note} Title\n:class: wide\n\nNew\n:::\n",
    );
  });
});

describe("a numbered list that doesn't start at 1 first in a quoted callout's body", () => {
  const numbered = (start: number, ...items: EditBlock[]) =>
    block({ type: "list", ordered: true, start }, null, items);
  const item = (value: string) =>
    block({ type: "list-item", checked: null, inline: [text(value)] });
  const note: EditBlockData = { type: "callout", kind: "note", title: [] };
  /** The first top-level block of `text` as read: its type and the types in its body. */
  function readBack(text: string) {
    const callout = readDocument(text, mdastParser).blocks[0]!;
    return { type: callout.data.type, body: callout.children.map((c) => c.data.type) };
  }

  test("goes on its own after a blank line, so it isn't read as more of the first line", () => {
    // A list turned into a note, its items kept.
    const turned = written(
      "3. Three\n4. Four\n",
      edit(null, 0, 1, block(note, "b0", [numbered(3, keep("b0.0"), keep("b0.1"))])),
    );
    expect(turned).toBe("> [!NOTE]\n>\n> 3. Three\n> 4. Four\n");
    expect(readBack(turned)).toEqual({ type: "callout", body: ["list"] });
    // Added above the first paragraph, and in an empty callout.
    const above = written(
      "> [!NOTE] Title\n> first\n",
      edit("b0", 0, 0, numbered(3, item("Three"))),
    );
    expect(above).toBe("> [!NOTE] Title\n>\n> 3. Three\n>\n> first\n");
    expect(readBack(above)).toEqual({ type: "callout", body: ["list", "paragraph"] });
    const empty = written("> [!TIP]\n\nAfter.\n", edit("b0", 0, 0, numbered(3, item("Three"))));
    expect(empty).toBe("> [!TIP]\n>\n> 3. Three\n\nAfter.\n");
    expect(readBack(empty)).toEqual({ type: "callout", body: ["list"] });
  });

  test("a list that starts at 1, and a paragraph that starts with a number, stay right under the first line", () => {
    const turned = written(
      "1. One\n2. Two\n",
      edit(null, 0, 1, block(note, "b0", [numbered(1, keep("b0.0"), keep("b0.1"))])),
    );
    expect(turned).toBe("> [!NOTE]\n> 1. One\n> 2. Two\n");
    expect(readBack(turned)).toEqual({ type: "callout", body: ["list"] });
    const number = written(
      "3.14 is close enough.\n",
      edit(null, 0, 1, block(note, "b0", [paragraph("3.14 is close enough.")])),
    );
    expect(number).toBe("> [!NOTE]\n> 3.14 is close enough.\n");
    expect(readBack(number)).toEqual({ type: "callout", body: ["paragraph"] });
  });
});

describe("the first block in a quoted callout", () => {
  const kinds = [
    ["a link definition", "[r]: https://example.com"],
    ["indented code", "    const a = 1;"],
    ["a line of equals signs", "==="],
    ["a single equals sign", "="],
    ["a heading underlined with equals signs", "Head\n> ==="],
    ["a heading underlined with dashes", "Head\n> ---"],
    ["an underlined heading with two lines of text", "Head\n> more\n> ---"],
    ["an underlined heading that starts with inline code", "```npm install``` first\n> ---"],
    ["a heading with a tab before its underline", "Head\n> \t---"],
    ["a line containing only two dashes", "--"],
    ["a link definition with a two-line label", "[r\n> s]: https://example.com"],
    ["a table delimiter row", "|-|"],
    ["a custom HTML tag", "<my-tag>\n> text\n> </my-tag>"],
    ["an inline HTML tag", '<span title="a > b">\n> text\n> </span>'],
  ];
  const types = (source: string) =>
    readDocument(source, mdastParser).blocks[0]!.children.map(({ data }) =>
      data.type === "opaque" ? data.kind.type : data.type,
    );

  test.each(kinds)("adds a blank line before %s with or without a callout title", (_, first) => {
    for (const mark of ["> [!TIP]", "> [!TIP] Title"]) {
      const source = `${mark}\n> One.\n>\n> ${first}\n`;
      const moved = written(source, edit("b0", 0, 2, keep("b0.1"), keep("b0.0")));
      expect(moved).toBe(`${mark}\n>\n> ${first}\n>\n> One.\n`);
      expect(types(moved)).toEqual(types(source).reverse());
      const left = written(source, edit("b0", 0, 1));
      expect(left).toBe(`${mark}\n>\n> ${first}\n`);
      expect(types(left)).toEqual(types(source).slice(1));
    }
  });

  test("keeps a footnote definition directly below the callout opening", () => {
    const source = "> [!TIP] Title\n> One[^1].\n>\n> [^1]: Note\n";
    const moved = written(source, edit("b0", 0, 2, keep("b0.1"), keep("b0.0")));
    expect(moved).toBe("> [!TIP] Title\n> [^1]: Note\n>\n> One[^1].\n");
    expect(types(moved)).toEqual(types(source).reverse());
  });
});

describe("a divider first in a quoted callout's body", () => {
  const divider = block({ type: "thematic-break" });
  /** The first top-level block of `text` as read: its type, title and the types in its body. */
  function readBack(text: string) {
    const callout = readDocument(text, mdastParser).blocks[0]!;
    const title =
      callout.data.type === "callout" ? callout.data.title.map((part) => part.type) : null;
    return { type: callout.data.type, title, body: callout.children.map((c) => c.data.type) };
  }

  test("goes on its own after a blank line, so the first line doesn't read as a heading", () => {
    // Typed at the start of the body's first paragraph: a divider, then the paragraph.
    const typed = written(
      "> [!NOTE] Title\n> first\n\nAfter.\n",
      edit("b0", 0, 1, divider, paragraph("first", "b0.0")),
    );
    expect(typed).toBe("> [!NOTE] Title\n>\n> ---\n>\n> first\n\nAfter.\n");
    expect(readBack(typed)).toEqual({
      type: "callout",
      title: ["text"],
      body: ["thematic-break", "paragraph"],
    });
    // Added above the first paragraph, in a callout with no title.
    const untitled = written("> [!NOTE]\n> first\n", edit("b0", 0, 0, divider));
    expect(untitled).toBe("> [!NOTE]\n>\n> ---\n>\n> first\n");
    expect(readBack(untitled)).toEqual({
      type: "callout",
      title: [],
      body: ["thematic-break", "paragraph"],
    });
  });

  test("the paragraph above a divider deleted: a blank line stays between", () => {
    const left = written("> [!NOTE] Title\n> first\n>\n> ---\n", edit("b0", 0, 1));
    expect(left).toBe("> [!NOTE] Title\n>\n> ---\n");
    expect(readBack(left)).toEqual({ type: "callout", title: ["text"], body: ["thematic-break"] });
  });

  test("in an empty callout, and in a new one", () => {
    const empty = written("> [!TIP]\n\nAfter.\n", edit("b0", 0, 0, divider, paragraph("x")));
    expect(empty).toBe("> [!TIP]\n>\n> ---\n>\n> x\n\nAfter.\n");
    expect(readBack(empty)).toEqual({
      type: "callout",
      title: [],
      body: ["thematic-break", "paragraph"],
    });
    const fresh = block({ type: "callout", kind: "note", title: [text("Title")] }, null, [
      divider,
      paragraph("first"),
    ]);
    const added = written("intro\n", edit(null, 1, 1, fresh));
    expect(added).toBe("intro\n\n> [!NOTE] Title\n>\n> ---\n>\n> first\n");
    expect(readBack(added.slice("intro\n\n".length))).toEqual({
      type: "callout",
      title: ["text"],
      body: ["thematic-break", "paragraph"],
    });
  });

  test("a fenced callout, and a divider lower in the body, stay as they were written", () => {
    expect(written(":::{tip}\nfirst\n:::\n", edit("b0", 0, 0, divider))).toBe(
      ":::{tip}\n---\n\nfirst\n:::\n",
    );
    expect(written("> [!NOTE] Title\n> first\n", edit("b0", 1, 1, divider))).toBe(
      "> [!NOTE] Title\n> first\n>\n> ---\n",
    );
  });
});

describe("a callout's first line", () => {
  test("the kind changed: capitals in a quote, lower case in a fence; the body untouched", () => {
    expect(written(QUOTED, firstLine(QUOTED, "b0", "warning", "Title"))).toBe(
      "> [!WARNING] Title\n> One.\n>\n> Two.\n",
    );
    expect(written(FENCED, firstLine(FENCED, "b0", "Tip", "Title"))).toBe(
      ":::{tip} Title\n:class: wide\n\nOne.\n\nTwo.\n:::\n",
    );
  });

  test("an unchanged kind keeps its letters as written", () => {
    const lower = "> [!note] Title\n> Body.\n";
    expect(written(lower, firstLine(lower, "b0", "NOTE", "New"))).toBe("> [!note] New\n> Body.\n");
  });

  test("a title added, changed and removed", () => {
    const bare = "> [!NOTE]\n> Body.\n";
    expect(written(bare, firstLine(bare, "b0", "note", "Added"))).toBe(
      "> [!NOTE] Added\n> Body.\n",
    );
    expect(written(QUOTED, firstLine(QUOTED, "b0", "note", "Changed"))).toBe(
      "> [!NOTE] Changed\n> One.\n>\n> Two.\n",
    );
    expect(written(QUOTED, firstLine(QUOTED, "b0", "note", ""))).toBe(
      "> [!NOTE]\n> One.\n>\n> Two.\n",
    );
  });

  test("a kind and a body changed in one block: the whole callout, still in its fence", () => {
    const callout = readDocument(FENCED, mdastParser).byKey.get("b0")!;
    const changed = block({ type: "callout", kind: "tip", title: [text("Title")] }, "b0", [
      paragraph("ONE", callout.children[0]!.key),
      keep(callout.children[1]!.key),
    ]);
    expect(written(FENCED, edit(null, 0, 1, changed))).toBe(
      ":::{tip} Title\n:class: wide\n\nONE\n\nTwo.\n:::\n",
    );
  });

  test("a folded or open callout keeps its `-` or `+` when its kind or title changes", () => {
    expect(
      written(
        "> [!faq]- Folded title\n> Body.\n",
        firstLine("> [!faq]- Folded title\n> Body.\n", "b0", "tip", "Folded title"),
      ),
    ).toBe("> [!TIP]- Folded title\n> Body.\n");
    expect(
      written(
        "> [!faq]+ Open title\n> Body.\n",
        firstLine("> [!faq]+ Open title\n> Body.\n", "b0", "warning", "Open title"),
      ),
    ).toBe("> [!WARNING]+ Open title\n> Body.\n");
    expect(
      written("> [!faq]-\n> Body.\n", firstLine("> [!faq]-\n> Body.\n", "b0", "tip", "")),
    ).toBe("> [!TIP]-\n> Body.\n");
    expect(
      written(
        "> [!faq]- Old\n> Body.\n",
        firstLine("> [!faq]- Old\n> Body.\n", "b0", "faq", "New"),
      ),
    ).toBe("> [!faq]- New\n> Body.\n");
  });

  test("a `-` or `+` with text right after it is the title's, not a fold mark", () => {
    const source = "> [!NOTE]-5 degrees\n> Body.\n";
    expect(written(source, firstLine(source, "b0", "tip", "-5 degrees"))).toBe(
      "> [!TIP] -5 degrees\n> Body.\n",
    );
  });

  test("a kind that isn't letters or a title with a line break is refused", () => {
    const refused = (kind: string, title: EditInline[]) => {
      const sent = firstLine(QUOTED, "b0", "note", "");
      const first = sent.blocks[0];
      if (first?.kind !== "new") throw new Error("Not new");
      sent.blocks[0] = { ...first, data: { type: "callout", kind, title } };
      const result = applyPageEdits(QUOTED, [sent], { parser: mdastParser });
      return result.ok ? [] : result.refused.map((refusal) => refusal.reason);
    };
    expect(refused("a b", [])).toEqual(["malformed"]);
    expect(refused("note", [text("a"), { type: "break" }, text("b")])).toEqual(["malformed"]);
  });
});

describe("a fenced callout whose option lines run straight into its text", () => {
  const RUN_IN = ":::{tip} Title\n:class: wide\nTip body.\n:::\n";
  test("a letter typed in it, or the whole callout written, keeps them as written", () => {
    expect(written(RUN_IN, edit("b0", 0, 1, paragraph(":class: wide\nTip body.!", "b0.0")))).toBe(
      RUN_IN.replace("body.", "body.!"),
    );
    const tip: EditBlockData = { type: "callout", kind: "tip", title: [text("Title")] };
    expect(
      written(
        RUN_IN,
        edit(null, 0, 1, block(tip, "b0", [paragraph(":class: wide\nTip body.!", "b0.0")])),
      ),
    ).toBe(RUN_IN.replace("body.", "body.!"));
  });
});

describe("new callouts, and callouts turned into quotes and back", () => {
  test("a new callout is written `> [!NOTE]`", () => {
    const fresh = block({ type: "callout", kind: "note", title: [] }, null, [paragraph("Body.")]);
    expect(written("intro\n", edit(null, 1, 1, fresh))).toBe("intro\n\n> [!NOTE]\n> Body.\n");
  });

  describe("a new callout with the Markdown it was read from is written that way", () => {
    /** A new callout of `kind` holding "Body!", read from `text` with `front` before it. */
    const readFrom = (kind: string, title: string, text: string, front = "") =>
      block(
        {
          type: "callout",
          kind,
          title: title === "" ? [] : [{ type: "text", value: title }],
          readFrom: { text, front },
        },
        null,
        [paragraph("Body!")],
      );
    const at = (callout: EditBlock) => written("intro\n", edit(null, 1, 1, callout));

    test("in a fence, its option lines kept", () => {
      expect(
        at(
          readFrom(
            "warning",
            "Fenced title",
            ":::{warning} Fenced title\n:class: wide\n\nBody.\n:::",
          ),
        ),
      ).toBe("intro\n\n:::{warning} Fenced title\n:class: wide\n\nBody!\n:::\n");
      expect(at(readFrom("tip", "", "::::{tip}\nBody.\n::::"))).toBe(
        "intro\n\n::::{tip}\nBody!\n::::\n",
      );
    });

    test("in a quote, its kind's letters and its `-` kept", () => {
      expect(at(readFrom("important", "", "> [!important]\n> Body."))).toBe(
        "intro\n\n> [!important]\n> Body!\n",
      );
      expect(at(readFrom("tip", "Hint", "> [!TIP]- Hint\n> Body."))).toBe(
        "intro\n\n> [!TIP]- Hint\n> Body!\n",
      );
    });

    test("read where its later lines carried a list's indent, or with an ID line", () => {
      expect(at(readFrom("tip", "", ":::{tip}\n  :class: x\n\n  Body.\n  :::", "- "))).toBe(
        "intro\n\n:::{tip}\n:class: x\n\nBody!\n:::\n",
      );
      expect(
        at(
          readFrom(
            "tip",
            "",
            "<!-- nido:block-id=019a0000-0000-7000-8000-000000000001 -->\n:::{tip}\nBody.\n:::",
          ),
        ),
      ).toBe("intro\n\n:::{tip}\nBody!\n:::\n");
    });

    test("its kind and title as sent, not as read", () => {
      expect(at(readFrom("warning", "New", ":::{tip} Old\nBody.\n:::"))).toBe(
        "intro\n\n:::{warning} New\nBody!\n:::\n",
      );
    });

    test("Markdown that doesn't read as one callout is left aside: `> [!NOTE]`", () => {
      for (const text of ["Just text.", "> [!TIP]\n> a\n\n> [!TIP]\n> b", ":::{details}\nx\n:::"]) {
        expect(at(readFrom("tip", "", text))).toBe("intro\n\n> [!TIP]\n> Body!\n");
      }
    });
  });

  test("a callout turned into a quote loses its first line; a quote turned into a callout gets one", () => {
    expect(
      written(
        QUOTED,
        edit(null, 0, 1, block({ type: "quote" }, "b0", [keep("b0.0"), keep("b0.1")])),
      ),
    ).toBe("> One.\n>\n> Two.\n");
    const quote = "> Said.\n";
    expect(
      written(
        quote,
        edit(null, 0, 1, block({ type: "callout", kind: "tip", title: [] }, "b0", [keep("b0.0")])),
      ),
    ).toBe("> [!TIP]\n> Said.\n");
  });
});

describe("merging callout edits", () => {
  const merge = (start: string, current: string, ...edits: PageEdit[]) => {
    const result = mergePageEdits(start, current, edits, { parser: mdastParser });
    if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
    return result;
  };

  test("my edit to one paragraph and theirs to another both apply", () => {
    const current = "> [!NOTE] Title\n> One, theirs.\n>\n> Two.\n";
    const result = merge(QUOTED, current, edit("b0", 1, 2, paragraph("Two, mine.", "b0.1")));
    expect(result.text).toBe("> [!NOTE] Title\n> One, theirs.\n>\n> Two, mine.\n");
    expect(result.report.keptBoth).toEqual([]);
  });

  test("their kind and my title merge on the first line", () => {
    const current = "> [!TIP] Title\n> One.\n>\n> Two.\n";
    const result = merge(QUOTED, current, firstLine(QUOTED, "b0", "note", "My title"));
    expect(result.text).toBe("> [!TIP] My title\n> One.\n>\n> Two.\n");
  });

  test("a callout deleted elsewhere: my block stays, as a plain paragraph where it was", () => {
    const start = "Before.\n\n> [!NOTE] Title\n> One.\n>\n> Two.\n\nAfter.\n";
    const result = merge(
      start,
      "Before.\n\nAfter.\n",
      edit("b1", 1, 2, paragraph("Two, mine.", "b1.1")),
    );
    expect(result.text).toBe("Before.\n\nTwo, mine.\n\nAfter.\n");
    expect(result.report.kept).toEqual(["b1"]);
  });

  test("titles changed on both sides keep both callouts, mine right after theirs", () => {
    const current = "> [!NOTE] Their title\n> One.\n>\n> Two.\n";
    const result = merge(QUOTED, current, firstLine(QUOTED, "b0", "note", "My title"));
    expect(result.report.keptBoth).toHaveLength(1);
    expect(result.text).toBe("> [!NOTE] Their title\n> One.\n>\n> Two.\n\n> [!NOTE] My title\n");
  });
});

describe("callouts and tables in one Page", () => {
  const source =
    "> [!NOTE] Title\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n\n| x | y |\n|---|---|\n| 3 | 4 |\n";
  /** The table at `key`, every cell kept but row 1's cell at `column`, which says `value`. */
  const tableEdit = (key: string, column: number, value: string): PageEdit => {
    const parts = key.split(".");
    const at = Number(parts[parts.length - 1]!.replace(/^b/u, ""));
    const keep = (row: number, cell: number) => ({ kind: "keep" as const, row, column: cell });
    return {
      parent: parts.length === 1 ? null : parts.slice(0, -1).join("."),
      from: at,
      to: at + 1,
      blocks: [
        {
          kind: "new",
          data: {
            type: "table",
            align: [
              { kind: "keep", column: 0 },
              { kind: "keep", column: 1 },
            ],
            rows: [
              [keep(0, 0), keep(0, 1)],
              [0, 1].map((cell) =>
                cell === column ? { kind: "new" as const, inline: [text(value)] } : keep(1, cell),
              ),
            ],
          },
          continues: key,
          children: [],
        },
      ],
    };
  };

  test("a table in a callout's body saves its changed cell", () => {
    expect(written(source, tableEdit("b0.0", 1, "two"))).toBe(
      "> [!NOTE] Title\n> | a   | b   |\n> | --- | --- |\n> | 1   | two |\n\n| x | y |\n|---|---|\n| 3 | 4 |\n",
    );
  });

  test("a callout's first line and a table elsewhere change in one save", () => {
    expect(
      written(source, firstLine(source, "b0", "tip", "New"), tableEdit("b1", 0, "three")),
    ).toBe(
      "> [!TIP] New\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n\n| x     | y   |\n| ----- | --- |\n| three | 4   |\n",
    );
  });
});
