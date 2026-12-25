import { describe, expect, test } from "bun:test";
import type { EditBlock, EditBlockData, EditInline, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "./apply-page-edits.js";
import { readDocument } from "./start-document.js";

const text = (value: string): EditInline => ({ type: "text", value });
const keep = (key: string): EditBlock => ({ kind: "keep", key });
const block = (
  data: EditBlockData,
  continues: string | null = null,
  children: EditBlock[] = [],
): EditBlock => ({ kind: "new", data, continues, children });
const paragraph = (value: string, continues: string | null = null) =>
  block({ type: "paragraph", inline: [text(value)] }, continues);
const named = (name: string, argument: string | null = null): EditBlockData => ({
  type: "colon-fence",
  name,
  argument,
});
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

/** What the edits write; the new text reads as the editor expects, with nothing to take back. */
function written(source: string, ...edits: PageEdit[]): string {
  const result = applyPageEdits(source, edits, { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

function refused(source: string, ...edits: PageEdit[]) {
  const result = applyPageEdits(source, edits, { parser: mdastParser });
  return result.ok ? null : result.refused.map(({ reason }) => reason);
}

/** The first top-level block of `text` as read: its data, and its body's types. */
function readBack(text: string) {
  const first = readDocument(text, mdastParser).blocks[0]!;
  return { data: first.data, body: first.children.map((child) => child.data.type) };
}

const DETAILS = ":::{details} More\n:open:\n\nOld.\n:::\n\nAfter.\n";

describe("a named block's body", () => {
  test("a paragraph changed and added, between its option lines and its closing colons", () => {
    expect(written(DETAILS, edit("b0", 0, 1, paragraph("New.", "b0.0"), paragraph("Two.")))).toBe(
      ":::{details} More\n:open:\n\nNew.\n\nTwo.\n:::\n\nAfter.\n",
    );
  });

  test("blocks added to an empty named block go inside it, after its option lines", () => {
    expect(written(":::{details} More\n:::\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      ":::{details} More\nNew\n:::\n",
    );
    expect(written(":::{details} More\n:open:\n:::\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      ":::{details} More\n:open:\n\nNew\n:::\n",
    );
    expect(written(":::{details} More\n:open:\n\n:::\n", edit("b0", 0, 0, paragraph("New")))).toBe(
      ":::{details} More\n:open:\n\nNew\n:::\n",
    );
    const quoted = "> :::{details} More\n> :::\n";
    expect(written(quoted, edit("b0.0", 0, 0, paragraph("New")))).toBe(
      "> :::{details} More\n> New\n> :::\n",
    );
  });
});

describe("a named block sent as new content", () => {
  test("a new one is written :::{name} argument, its body inside", () => {
    const made = written(
      "Before.\n",
      edit(null, 1, 1, block(named("details", "More"), null, [paragraph("Inside.")])),
    );
    expect(made).toBe("Before.\n\n:::{details} More\nInside.\n:::\n");
    expect(readBack(made.slice("Before.\n\n".length))).toEqual({
      data: { type: "colon-fence", name: "details", argument: "More" },
      body: ["paragraph"],
    });
    expect(written("", edit(null, 0, 0, block(named("aside"))))).toBe(":::{aside}\n:::\n");
  });

  test("one that continues a start named block keeps its first line as written and its option lines", () => {
    const source = "::::{details}   More\n:open:\n:class: wide\n\nOld.\n::::\n";
    const body = [keep("b0.0"), paragraph("New.")];
    expect(written(source, edit(null, 0, 1, block(named("details", "More"), "b0", body)))).toBe(
      "::::{details}   More\n:open:\n:class: wide\n\nOld.\n\nNew.\n::::\n",
    );
    // A new argument: the first line is written again; the option lines stay.
    expect(written(source, edit(null, 0, 1, block(named("details", "Less"), "b0", body)))).toBe(
      "::::{details} Less\n:open:\n:class: wide\n\nOld.\n\nNew.\n::::\n",
    );
  });

  test("a new one read from Markdown, such as one undo brings back, keeps its first line and option lines", () => {
    const readFrom = (argument: string | null, text: string, front = "") =>
      block({ type: "colon-fence", name: "details", argument, readFrom: { text, front } }, null, [
        paragraph("Body."),
      ]);
    const at = (made: EditBlock) => written("Before.\n", edit(null, 1, 1, made));
    expect(at(readFrom("More", "::::{details}   More\n:open:\n\nOld.\n::::"))).toBe(
      "Before.\n\n::::{details}   More\n:open:\n\nBody.\n::::\n",
    );
    expect(at(readFrom("New", ":::{details} More\n:open:\n:::"))).toBe(
      "Before.\n\n:::{details} New\n:open:\n\nBody.\n:::\n",
    );
    expect(at(readFrom("More", ":::{details} More\n  :class: x\n  :::", "- "))).toBe(
      "Before.\n\n:::{details} More\n:class: x\n\nBody.\n:::\n",
    );
    // Markdown that isn't one named block is left aside.
    expect(at(readFrom("More", "Two.\n\nParagraphs."))).toBe(
      "Before.\n\n:::{details} More\nBody.\n:::\n",
    );
  });

  test("a named block inside a new one takes fewer colons, so the outer one gets more", () => {
    const inner = block(named("note-box"), null, [paragraph("Deep.")]);
    const made = written("", edit(null, 0, 0, block(named("details", "More"), null, [inner])));
    expect(made).toBe("::::{details} More\n:::{note-box}\nDeep.\n:::\n::::\n");
    const start = ":::{details} More\n\nOld.\n:::\n";
    const continued = written(
      start,
      edit(null, 0, 1, block(named("details", "More"), "b0", [keep("b0.0"), inner])),
    );
    expect(continued).toBe("::::{details} More\n\nOld.\n\n:::{note-box}\nDeep.\n:::\n::::\n");
  });

  test("a named block added inside one with as few colons is refused, and nothing is written", () => {
    const inner = block(named("note-box"), null, [paragraph("Deep.")]);
    expect(refused(":::{details} More\n\nOld.\n:::\n", edit("b0", 1, 1, inner))).toEqual([
      "changes-other-text",
    ]);
    expect(written("::::{details} More\n\nOld.\n::::\n", edit("b0", 1, 1, inner))).toBe(
      "::::{details} More\n\nOld.\n\n:::{note-box}\nDeep.\n:::\n::::\n",
    );
  });

  test("a name with a space or a brace, or an argument with a line break, is refused", () => {
    expect(refused("", edit(null, 0, 0, block(named("two words"))))).toEqual(["malformed"]);
    expect(refused("", edit(null, 0, 0, block(named("a}b"))))).toEqual(["malformed"]);
    expect(refused("", edit(null, 0, 0, block(named("details", "a\nb"))))).toEqual(["malformed"]);
  });

  test("a name that reads as a callout or as source, or a blank argument, is refused", () => {
    for (const name of ["note", "Tip", "code", "MERMAID"]) {
      expect(refused("", edit(null, 0, 0, block(named(name, "x"))))).toEqual(["malformed"]);
    }
    for (const argument of ["", "  "]) {
      expect(refused("", edit(null, 0, 0, block(named("details", argument))))).toEqual([
        "malformed",
      ]);
    }
  });
});

const TIP = ":::{tip}\nOld.\n:::\n\nAfter.\n";
const code = (value: string) => block({ type: "code", lang: null, text: value });

describe("lines of colons in a fence's body", () => {
  test("colons with text after them, or in code with text after them, end no fence and are written", () => {
    expect(written(TIP, edit("b0", 1, 1, paragraph(":::: not a fence")))).toBe(
      ":::{tip}\nOld.\n\n:::: not a fence\n:::\n\nAfter.\n",
    );
    expect(written(TIP, edit("b0", 1, 1, code(":::{note}\n::: x")))).toBe(
      ":::{tip}\nOld.\n\n```\n:::{note}\n::: x\n```\n:::\n\nAfter.\n",
    );
    expect(readBack(written(DETAILS, edit("b0", 1, 1, paragraph("::: x")))).body).toEqual([
      "paragraph",
      "paragraph",
    ]);
  });

  test("a paragraph of colons alone is written escaped, so it ends no fence", () => {
    expect(written(TIP, edit("b0", 1, 1, paragraph(":::")))).toBe(
      ":::{tip}\nOld.\n\n\\:::\n:::\n\nAfter.\n",
    );
    expect(written("", edit(null, 0, 0, paragraph("::::  ")))).toBe("\\::::\n");
  });

  test("code holding a line of colons alone, in a fence with no more colons, is refused", () => {
    expect(refused(TIP, edit("b0", 1, 1, code("a\n:::\nb")))).toEqual(["changes-other-text"]);
  });
});

describe("a body whose first lines read as option lines", () => {
  test("gets a blank line after the fence's first line, so it stays the body", () => {
    const made = written(
      "",
      edit(null, 0, 0, block(named("details", "More"), null, [paragraph(":open: yes")])),
    );
    expect(made).toBe(":::{details} More\n\n:open: yes\n:::\n");
    expect(
      written(":::{details} More\nOld.\n:::\n", edit("b0", 0, 1, paragraph(":open:", "b0.0"))),
    ).toBe(":::{details} More\n\n:open:\n:::\n");
    expect(written(":::{details} More\n:::\n", edit("b0", 0, 0, paragraph(":open: yes")))).toBe(
      ":::{details} More\n\n:open: yes\n:::\n",
    );
  });

  test("in a fenced callout too", () => {
    expect(written(TIP, edit("b0", 0, 1, paragraph(":tada: Launch", "b0.0")))).toBe(
      ":::{tip}\n\n:tada: Launch\n:::\n\nAfter.\n",
    );
    expect(written(":::{tip}\n:::\n", edit("b0", 0, 0, paragraph(":tada: Launch")))).toBe(
      ":::{tip}\n\n:tada: Launch\n:::\n",
    );
  });
});

const FIGURE = ":::{figure} img.png\n:alt: A picture\n:width: 50%\nCaption body.\n:::\n";
const RUN_IN = ":alt: A picture\n:width: 50%\n";
const figure = (children: EditBlock[]) => block(named("figure", "img.png"), "b0", children);

describe("option lines that run straight into the body's text", () => {
  test("a letter typed in the caption keeps them as written, with no blank line", () => {
    expect(written(FIGURE, edit("b0", 0, 1, paragraph(`${RUN_IN}Caption body.!`, "b0.0")))).toBe(
      FIGURE.replace("body.", "body.!"),
    );
  });

  test("a second paragraph after the caption keeps them too", () => {
    expect(
      written(
        FIGURE,
        edit("b0", 0, 1, paragraph(`${RUN_IN}Caption body.`, "b0.0"), paragraph("Second.")),
      ),
    ).toBe(FIGURE.replace("Caption body.\n", "Caption body.\n\nSecond.\n"));
  });

  test("the whole block written again, or brought back by undo, keeps them", () => {
    const changed = FIGURE.replace("body.", "body.!");
    expect(
      written(FIGURE, edit(null, 0, 1, figure([paragraph(`${RUN_IN}Caption body.!`, "b0.0")]))),
    ).toBe(changed);
    const undone = block(
      {
        type: "colon-fence",
        name: "figure",
        argument: "img.png",
        readFrom: { text: FIGURE.trimEnd(), front: "" },
      },
      null,
      [paragraph(`${RUN_IN}Caption body.!`)],
    );
    expect(written("Above.\n", edit(null, 1, 1, undone))).toBe(`Above.\n\n${changed}`);
  });

  test("in a list item", () => {
    const item =
      "- :::{figure} img.png\n  :alt: A picture\n  :width: 50%\n  Caption body.\n  :::\n";
    expect(
      written(item, edit("b0.0.0", 0, 1, paragraph(`${RUN_IN}Caption body.!`, "b0.0.0.0"))),
    ).toBe(item.replace("body.", "body.!"));
  });

  test("a letter typed in one of them, or taken out again, keeps them run in", () => {
    const typed = FIGURE.replace("A picture", "A pictures");
    expect(
      written(
        FIGURE,
        edit(
          "b0",
          0,
          1,
          paragraph(`${RUN_IN.replace("A picture", "A pictures")}Caption body.`, "b0.0"),
        ),
      ),
    ).toBe(typed);
    expect(written(typed, edit("b0", 0, 1, paragraph(`${RUN_IN}Caption body.`, "b0.0")))).toBe(
      FIGURE,
    );
    expect(written(FIGURE, edit("b0", 0, 1, paragraph(":alt: Other\nCaption body.", "b0.0")))).toBe(
      ":::{figure} img.png\n:alt: Other\nCaption body.\n:::\n",
    );
  });

  test("a caption that holds nothing after them, or a body that had none run in, gets the blank line", () => {
    expect(written(FIGURE, edit("b0", 0, 1, paragraph(RUN_IN.trimEnd(), "b0.0")))).toBe(
      `:::{figure} img.png\n\n${RUN_IN}:::\n`,
    );
    const apart = ":::{figure} img.png\n:alt: A picture\n\nCaption body.\n:::\n";
    expect(written(apart, edit("b0", 0, 1, paragraph(":alt: B\nCaption body.", "b0.0")))).toBe(
      ":::{figure} img.png\n:alt: A picture\n\n:alt: B\nCaption body.\n:::\n",
    );
  });
});
