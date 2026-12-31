import { describe, expect, test } from "bun:test";
import type { EditBlock, PageBlock, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { pageBlocks } from "../page-blocks.js";
import { applyPageEdits, type PageEditResult } from "./apply-page-edits.js";

const ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
const COMMENT = `<!-- nido:block-id=${ID} -->`;

const apply = (text: string, ...edits: PageEdit[]): PageEditResult =>
  applyPageEdits(text, edits, { parser: mdastParser });

/** The written text; fails the test when an edit is refused or a block is handed back. */
function written(text: string, ...edits: PageEdit[]): string {
  const result = apply(text, ...edits);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

/** The written text when the edit makes two lists one, so the editor takes them from Core. */
function joined(text: string, ...edits: PageEdit[]): string {
  const result = apply(text, ...edits);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake.length).toBe(1);
  return result.text;
}

function refusedReasons(text: string, ...edits: PageEdit[]): string[] {
  const result = apply(text, ...edits);
  return result.ok ? [] : result.refused.map((item) => item.reason);
}

function blocksOf(text: string): PageBlock[] {
  return pageBlocks(mdastParser.parse(text, 0), {
    source: text,
    byteOffset: (offset) => offset,
    linkTarget: () => ({ kind: "external", href: "" }),
  });
}

function item(
  value: string,
  children: EditBlock[] = [],
  continues: string | null = null,
  checked: boolean | null = null,
): EditBlock {
  return {
    kind: "new",
    data: { type: "list-item", checked, inline: value === "" ? [] : [{ type: "text", value }] },
    continues,
    children,
  };
}

const task = (value: string, checked: boolean, continues: string | null = null) =>
  item(value, [], continues, checked);

function list(
  ordered: boolean,
  children: EditBlock[],
  continues: string | null = null,
  start: number | null = ordered ? 1 : null,
): EditBlock {
  return { kind: "new", data: { type: "list", ordered, start }, continues, children };
}

const paragraph = (value: string): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: [{ type: "text", value }] },
  continues: null,
  children: [],
});

const keep = (key: string): EditBlock => ({ kind: "keep", key });

const edit = (
  parent: string | null,
  from: number,
  to: number,
  ...blocks: EditBlock[]
): PageEdit => ({ parent, from, to, blocks });

describe("applyPageEdits: new lists", () => {
  test("each kind at two depths", () => {
    expect(
      written("a\n", edit(null, 1, 1, list(false, [item("x", [list(false, [item("y")])])]))),
    ).toBe("a\n\n- x\n  - y\n");
    expect(
      written(
        "a\n",
        edit(null, 1, 1, list(true, [item("x", [list(true, [item("y"), item("z")])])])),
      ),
    ).toBe("a\n\n1. x\n   1. y\n   2. z\n");
    expect(
      written(
        "a\n",
        edit(null, 1, 1, list(false, [item("x", [list(false, [task("y", true)])], null, false)])),
      ),
    ).toBe("a\n\n- [ ] x\n  - [x] y\n");
  });

  test("text that looks like a marker or a task box stays text", () => {
    expect(
      written(
        "a\n",
        edit(
          null,
          1,
          1,
          list(false, [item("[ ] no box")]),
          paragraph("b"),
          list(true, [item("1. no list")]),
        ),
      ),
    ).toBe("a\n\n- \\[ ] no box\n\nb\n\n1. 1\\. no list\n");
  });

  test("a numbered list from 3 under an item's text goes after a blank line, or it would be text", () => {
    expect(
      written(
        "- a\n- b\n",
        edit("b0", 0, 1, item("a", [list(true, [item("x")], null, 3)], "b0.0")),
      ),
    ).toBe("- a\n\n  3. x\n- b\n");
    expect(written("- a\n- b\n", edit("b0.1", 0, 0, list(false, [item("x")])))).toBe(
      "- a\n- b\n  - x\n",
    );
  });

  test("a list turned numbered keeps its items", () => {
    expect(
      written("- a\n- b\n", edit(null, 0, 1, list(true, [keep("b0.0"), keep("b0.1")], "b0"))),
    ).toBe("1. a\n2. b\n");
  });
});

describe("applyPageEdits: items in an existing list", () => {
  test("the list keeps its marker", () => {
    expect(written("* a\n* b\n", edit("b0", 1, 1, item("new")))).toBe("* a\n* new\n* b\n");
    expect(written("+ a\n+ b\n", edit("b0", 2, 2, item("new")))).toBe("+ a\n+ b\n+ new\n");
    expect(written("1) a\n2) b\n", edit("b0", 1, 1, item("new")))).toBe("1) a\n2) new\n3) b\n");
  });

  test("inserting and deleting renumber the items after", () => {
    expect(written("1. a\n2. b\n3. c\n", edit("b0", 1, 1, item("new")))).toBe(
      "1. a\n2. new\n3. b\n4. c\n",
    );
    expect(written("1. a\n2. b\n3. c\n", edit("b0", 1, 2))).toBe("1. a\n2. c\n");
    expect(written("1. a\n2. b\n3. c\n4. d\n", edit("b0", 0, 0, item("x")), edit("b0", 2, 3))).toBe(
      "1. x\n2. a\n3. b\n4. d\n",
    );
  });

  test("an edit numbers the whole list 1, 2, 3 from its first item, even a list written all 1.", () => {
    expect(written("1. a\n1. b\n1. c\n", edit("b0", 2, 2, item("new")))).toBe(
      "1. a\n2. b\n3. new\n4. c\n",
    );
    expect(written("1. a\n1. b\n", edit("b0", 1, 2, item("B", [], "b0.1")))).toBe("1. a\n2. B\n");
    expect(written("3. a\n3. b\n3. c\n", edit("b0", 2, 3))).toBe("3. a\n4. b\n");
  });

  test("an edit to a block inside an item is an edit to its list, and to the lists around it", () => {
    expect(written("1. a\n1. b\n\n   para\n", edit("b0.1", 0, 1, paragraph("PARA")))).toBe(
      "1. a\n2. b\n\n   PARA\n",
    );
    expect(written("1. a\n1. b\n   1. c\n   1. d\n\n      para\n", edit("b0.1.0.1", 0, 1))).toBe(
      "1. a\n2. b\n   1. c\n   2. d\n",
    );
  });

  test("a paragraph after a list is not inside it, so the list isn't numbered again", () => {
    expect(written("1. a\n1. b\n\npara\n", edit(null, 1, 2, paragraph("PARA")))).toBe(
      "1. a\n1. b\n\nPARA\n",
    );
  });

  test("a number written with a leading zero counts its zero in the width", () => {
    expect(written("08. a\n09. b\n    more\n", edit("b0", 1, 1, item("x")))).toBe(
      "08. a\n9. x\n10. b\n    more\n",
    );
  });

  test("deleting the first items of a numbered list below text restarts the list at 1", () => {
    for (const { above, front, parent } of [
      { above: "> [!NOTE]\n", front: "> ", parent: "b0.0" },
      { above: "- x\n", front: "  ", parent: "b0.0.0" },
      { above: "- x\n", front: "  > ", parent: "b0.0.0.0" },
      { above: "> - x\n", front: ">   ", parent: "b0.0.0.0" },
      { above: "x\n", front: "", parent: "b1" },
    ]) {
      const text = (...lines: string[]) =>
        above + lines.map((line) => `${front}${line}\n`).join("");
      const abc = text("1. a", "2. b", "   more", "3. c");
      expect(written(abc, edit(parent, 0, 1))).toBe(text("1. b", "   more", "2. c"));
      expect(written(abc, edit(parent, 0, 2))).toBe(text("1. c"));
      // An empty item or a number with multiple digits needs a blank line above it.
      const blank = above + `${front.trimEnd()}\n`;
      expect(written(text("1. a", "2.", "3. c"), edit(parent, 0, 1))).toBe(
        `${blank}${front}1.\n${front}2. c\n`,
      );
      expect(written(text("1. a", "10. b", "    more"), edit(parent, 0, 1))).toBe(
        `${blank}${front}1. b\n${front}   more\n`,
      );
    }
    expect(written("- x\r\n  1. a\r\n  2. b\r\n", edit("b0.0.0", 0, 1))).toBe("- x\r\n  1. b\r\n");
  });

  test("when deletion leaves an empty item first, exactly one blank line separates it from the text above", () => {
    expect(written("x\n- a\n-\n", edit("b1", 0, 1))).toBe("x\n\n-\n");
    expect(written("> [!NOTE]\n> - a\n> -\n", edit("b0.0", 0, 1))).toBe("> [!NOTE]\n>\n> -\n");
    expect(
      written("> x\n> 1. a\n> 2.\n", edit("b0", 1, 1, paragraph("new")), edit("b0.1", 0, 1)),
    ).toBe("> x\n>\n> new\n>\n> 1.\n");
  });

  test("an empty item written first under text gets one blank line above it, so the text stays text", () => {
    for (const { above, front, parent } of [
      { above: "x\n", front: "", parent: "b1" },
      { above: "- x\n", front: "  ", parent: "b0.0.0" },
      { above: "1. x\n", front: "   ", parent: "b0.0.0" },
      { above: "- x\n  - y\n", front: "    ", parent: "b0.0.0.0.0" },
      { above: "> x\n", front: "> ", parent: "b0.1" },
      { above: "> [!NOTE]\n", front: "> ", parent: "b0.0" },
      { above: "> [!NOTE] T\n> x\n", front: "> ", parent: "b0.1" },
    ]) {
      const blank = `${front.trimEnd()}\n`;
      const text = (gap: string, ...lines: string[]) =>
        above + gap + lines.map((line) => `${front}${line}\n`).join("");
      const kinds = (source: string) => blocksOf(source).map(({ data }) => data.type);
      const cases: [string[], EditBlock, string[]][] = [
        [["- a", "- b"], item(""), ["-", "- a", "- b"]],
        [["- [ ] a"], task("", false), ["- [ ]", "- [ ] a"]],
        [["1. a", "2. b"], item(""), ["1.", "2. a", "3. b"]],
      ];
      for (const [before, first, after] of cases) {
        const start = text("", ...before);
        // A box is text to the reader, so its item can stand right under other text.
        const gap = first.kind === "new" && after[0] === "- [ ]" ? "" : blank;
        const saved = written(start, edit(parent, 0, 0, first));
        expect(saved).toBe(text(gap, ...after));
        expect(kinds(saved)).toEqual(kinds(start));
        // A blank line that's there already is enough.
        expect(written(text(blank, ...before), edit(parent, 0, 0, first))).toBe(
          text(blank, ...after),
        );
      }
      // The first item's own text deleted, and typed again.
      expect(written(text("", "- a", "- b"), edit(parent, 0, 1, item("", [], `${parent}.0`)))).toBe(
        text(blank, "-", "- b"),
      );
      expect(
        written(text(blank, "-", "- b"), edit(parent, 0, 1, item("a", [], `${parent}.0`))),
      ).toBe(text(blank, "- a", "- b"));
      // One with text goes right under the text, as before.
      expect(written(text("", "- a"), edit(parent, 0, 0, item("new")))).toBe(
        text("", "- new", "- a"),
      );
    }
    expect(written("- x\r\n  - a\r\n", edit("b0.0.0", 0, 0, item("")))).toBe(
      "- x\r\n\r\n  -\r\n  - a\r\n",
    );
    // Text added above the list in the same save brings its own blank line.
    expect(
      written("> # H\n> - a\n", edit("b0", 1, 1, paragraph("new")), edit("b0.1", 0, 0, item(""))),
    ).toBe("> # H\n> new\n>\n> -\n> - a\n");
  });

  test("no blank line goes between a list and its ID, an empty parent item, or a heading", () => {
    const id = "<!-- nido:block-id=019a3a3f-0000-7000-8000-000000000001 -->\n";
    for (const { above, front, parent } of [
      { above: id, front: "", parent: "b0" },
      { above: `x\n${id}`, front: "", parent: "b1" },
      { above: "-\n", front: "  ", parent: "b0.0.0" },
      { above: "1.\n", front: "   ", parent: "b0.0.0" },
      { above: "# x\n", front: "", parent: "b1" },
    ]) {
      const text = (...lines: string[]) =>
        above + lines.map((line) => `${front}${line}\n`).join("");
      expect(written(text("- a", "-", "- c"), edit(parent, 0, 1))).toBe(text("-", "- c"));
      expect(written(text("9. a", "10. b", "11. c"), edit(parent, 0, 1))).toBe(
        text("9. b", "10. c"),
      );
    }
  });

  test("deleting the text above in the same save keeps the list apart from what's above that", () => {
    for (const gap of ["", ">\n"]) {
      const save = (...items: string[]) =>
        written(
          `> [!TIP] T\n> Text\n${gap}${items.map((item) => `> ${item}\n`).join("")}`,
          edit("b0", 0, 1),
          edit("b0.1", 0, 1),
        );
      expect(save("- a", "-", "- c")).toBe("> [!TIP] T\n>\n> -\n> - c\n");
      expect(save("1. a", "10. b")).toBe("> [!TIP] T\n>\n> 1. b\n");
      expect(save("1. a", "2. b")).toBe("> [!TIP] T\n> 1. b\n");
    }
    expect(
      written("> [!TIP] T\n> Text\n>\n> 3. a\n> 4. b\n", edit("b0", 0, 1), edit("b0.1", 0, 1)),
    ).toBe("> [!TIP] T\n>\n> 3. b\n");
    expect(written("[m]: /u\nx\n- a\n-\n", edit(null, 1, 2), edit("b2", 0, 1))).toBe(
      "[m]: /u\n\n-\n",
    );
  });

  test("a list starting at 3 keeps its start", () => {
    expect(written("3. a\n4. b\n", edit("b0", 0, 0, item("new")))).toBe("3. new\n4. a\n5. b\n");
    expect(written("3. a\n4. b\n5. c\n", edit("b0", 0, 1))).toBe("3. b\n4. c\n");
  });

  test("a loose list keeps its blank lines", () => {
    expect(written("- a\n\n- b\n", edit("b0", 1, 1, item("new")))).toBe("- a\n\n- new\n\n- b\n");
  });

  test("a mixed list keeps its [x] text, and a box is ticked", () => {
    expect(written("- [x] a\n- b\n- [ ] c\n", edit("b0", 1, 2, item("B", [], "b0.1")))).toBe(
      "- [x] a\n- B\n- [ ] c\n",
    );
    expect(written("- [ ] a\n- [ ] b\n", edit("b0", 0, 1, task("a", true, "b0.0")))).toBe(
      "- [x] a\n- [ ] b\n",
    );
  });

  test("an empty task is written as its box and read back as a task", () => {
    expect(written("- a\n", edit("b0", 1, 1, task("", false), task("", true)))).toBe(
      "- a\n- [ ]\n- [x]\n",
    );
    expect(written("- [ ]\n", edit("b0", 0, 1, task("b", false, "b0.0")))).toBe("- [ ] b\n");
  });

  test("an empty task's box stays alone on its line, above its blocks", () => {
    const emptyTask = (...children: EditBlock[]) => item("", children, "b0.0", false);
    expect(written("- a\n", edit("b0", 0, 1, emptyTask(paragraph("para"))))).toBe(
      "- [ ]\n\n  para\n",
    );
    expect(written("- a\n", edit("b0", 0, 1, emptyTask(list(false, [item("x")]))))).toBe(
      "- [ ]\n  - x\n",
    );
    expect(written("- a\n", edit("b0", 0, 1, emptyTask(list(true, [item("x")], null, 3))))).toBe(
      "- [ ]\n\n  3. x\n",
    );
    expect(written("- a\n", edit("b0", 0, 1, emptyTask(list(false, [item("")]))))).toBe(
      "- [ ]\n\n  -\n",
    );
  });

  test("typing into an empty item writes it at its place", () => {
    expect(written("- a\n-\n- c\n", edit("b0", 1, 2, item("b", [], "b0.1")))).toBe(
      "- a\n- b\n- c\n",
    );
  });

  test("an item's text changes and its blocks are kept", () => {
    expect(
      written(
        "- a\n  - b\n\n  para\n",
        edit("b0", 0, 1, item("A", [keep("b0.0.0"), keep("b0.0.1")], "b0.0")),
      ),
    ).toBe("- A\n  - b\n\n  para\n");
  });

  test("a nested list right under an item's text turned into a paragraph: a blank line first", () => {
    // Right under the text line, the paragraph would continue the item's text.
    expect(written("- a\n  - n1\n- b\n", edit("b0.0", 0, 1, paragraph("n1")))).toBe(
      "- a\n\n  n1\n- b\n",
    );
    expect(written("1. a\n   1. n1\n", edit("b0.0", 0, 1, paragraph("n1")))).toBe(
      "1. a\n\n   n1\n",
    );
    expect(written("> - a\n>   - n1\n", edit("b0.0.0", 0, 1, paragraph("n1")))).toBe(
      "> - a\n>\n>   n1\n",
    );
  });

  test("a paragraph put in front of a nested list right under an item's text: a blank line first", () => {
    expect(written("- a\n  - n1\n", edit("b0.0", 0, 0, paragraph("x")))).toBe(
      "- a\n\n  x\n\n  - n1\n",
    );
    expect(written("- a\r\n  - n1\r\n", edit("b0.0", 0, 0, paragraph("x")))).toBe(
      "- a\r\n\r\n  x\r\n\r\n  - n1\r\n",
    );
  });

  test("no blank line under an item that is only its marker, or whose list is on its marker's line", () => {
    // A second blank line would leave the item empty and the paragraph outside it. A plain empty
    // item can't hold a paragraph, so the block is handed back.
    const bare = apply("-\n  - n1\n", edit("b0.0", 0, 1, paragraph("x")));
    if (!bare.ok) throw new Error("refused");
    expect(bare.text).toBe("-\n  x\n");
    // The item's marker stays.
    const sameLine = apply("- a\n- - n1\n", edit("b0.1", 0, 1, paragraph("x")));
    if (!sameLine.ok) throw new Error("refused");
    expect(sameLine.text).toBe("- a\n- x\n");
  });

  test("a code block, quote, heading or table already right under an item's text stays there", () => {
    // None of them can continue the text, and a blank line would make the list loose.
    const install = "1. Install:\n   ```sh\n   npm install\n   ```\n2. Run it\n";
    const code = (text: string): EditBlock => ({
      kind: "new",
      data: { type: "code", lang: "sh", text },
      continues: null,
      children: [],
    });
    expect(written(install, edit("b0.0", 0, 1, code("bun install")))).toBe(
      "1. Install:\n   ```sh\n   bun install\n   ```\n2. Run it\n",
    );
    expect(written(install, edit("b0.0", 0, 1, keep("b0.0.0"), paragraph("p")))).toBe(
      "1. Install:\n   ```sh\n   npm install\n   ```\n\n   p\n2. Run it\n",
    );
    const quote: EditBlock = {
      kind: "new",
      data: { type: "quote" },
      continues: null,
      children: [paragraph("r")],
    };
    expect(written("- a\n  > q\n", edit("b0.0", 0, 1, quote))).toBe("- a\n  > r\n");
    const heading: EditBlock = {
      kind: "new",
      data: { type: "heading", depth: 2, inline: [{ type: "text", value: "H" }] },
      continues: "b0.0.0",
      children: [],
    };
    expect(written("- a\n  ## h\n", edit("b0.0", 0, 1, heading))).toBe("- a\n  ## H\n");
    expect(
      written("- a\n  | x |\n  | - |\n", edit("b0.0", 0, 1, keep("b0.0.0"), paragraph("p"))),
    ).toBe("- a\n  | x |\n  | - |\n\n  p\n");
    // In a save that also numbers the list again.
    const nine = "9. Install:\n   ```sh\n   npm install\n   ```\n";
    expect(
      written(nine, edit("b0.0", 0, 1, code("bun install")), edit("b0", 0, 0, item("first"))),
    ).toBe("9. first\n10. Install:\n    ```sh\n    bun install\n    ```\n");
  });

  test("the first block right under an item's text deleted: the next one keeps apart", () => {
    expect(written("- a\n  - n1\n\n  p\n", edit("b0.0", 0, 1))).toBe("- a\n\n  p\n");
    expect(written("- a\n  - n1\n\n  ---\n", edit("b0.0", 0, 1))).toBe("- a\n\n  ---\n");
    expect(written("- a\n  - n1\n\n  3. x\n", edit("b0.0", 0, 1))).toBe("- a\n\n  3. x\n");
    expect(written("> - a\n>   - n1\n>\n>   p\n", edit("b0.0.0", 0, 1))).toBe("> - a\n>\n>   p\n");
    expect(written("- a\n  ```\n  c\n  ```\n\n  p\n", edit("b0.0", 0, 1))).toBe("- a\n\n  p\n");
    expect(written("- a\r\n  - n1\r\n\r\n  p\r\n", edit("b0.0", 0, 1))).toBe("- a\r\n\r\n  p\r\n");
    // One that can stand right under the text goes up to it.
    expect(written("- a\n  - n1\n\n  ```\n  c\n  ```\n", edit("b0.0", 0, 1))).toBe(
      "- a\n  ```\n  c\n  ```\n",
    );
    expect(written("- a\n  > q\n\n  - x\n", edit("b0.0", 0, 1))).toBe("- a\n  - x\n");
    // Not right under the text: the delete is as before.
    expect(written("- a\n\n  - n1\n\n  p\n", edit("b0.0", 0, 1))).toBe("- a\n\n  p\n");
    expect(written("- a\n  ```\n  c\n  ```\n  - n1\n\n  p\n", edit("b0.0", 1, 2))).toBe(
      "- a\n  ```\n  c\n  ```\n  p\n",
    );
  });

  test("the blank line goes only before the first block, never before a list, and never twice", () => {
    // An edit to the second block leaves the first where it is.
    expect(written("- a\n  - n1\n\n  p\n", edit("b0.0", 1, 2, paragraph("P")))).toBe(
      "- a\n  - n1\n\n  P\n",
    );
    // A list written where the nested list stood goes on the next line.
    expect(written("- a\n  - n1\n", edit("b0.0", 0, 1, list(true, [item("x")])))).toBe(
      "- a\n  1. x\n",
    );
    // A blank line already there, with \r\n line breaks.
    expect(written("- a\r\n\r\n  b\r\n", edit("b0.0", 0, 1, paragraph("c")))).toBe(
      "- a\r\n\r\n  c\r\n",
    );
  });

  test("indent moves the nested items with their parent, and outdent moves them back", () => {
    const flat = "- a\n- b\n  - c\n- d\n";
    const indented = "- a\n  - b\n    - c\n- d\n";
    expect(written(flat, edit("b0", 0, 2, item("a", [list(false, [keep("b0.1")])], "b0.0")))).toBe(
      indented,
    );
    expect(written(indented, edit("b0", 0, 1, item("a", [], "b0.0"), keep("b0.0.0.0")))).toBe(flat);
  });

  test("an item moved into a numbered list takes its number and marker", () => {
    expect(
      written(
        "1. a\n2. b\n\n- x\n  more\n",
        edit(null, 0, 2, list(true, [keep("b0.0"), keep("b1.0"), keep("b0.1")], "b0")),
      ),
    ).toBe("1. a\n2. x\n   more\n3. b\n");
  });

  test("a list inside a quote", () => {
    expect(
      written("> - a\n> - b\n", edit("b0.0", 1, 1, item("new", [list(false, [item("x")])]))),
    ).toBe("> - a\n> - new\n>   - x\n> - b\n");
  });

  test("turning an item into a to-do keeps the blank line after its nested list in a quote or callout", () => {
    const todo = (key: string) => item("b", [keep(`${key}.0`)], key, false);
    for (const [below, nested] of [
      ["1. n", "- c"],
      ["After", "- c"],
      ["After", "- c\n>     - d"],
    ]) {
      expect(
        written(
          `> [!NOTE]\n> - b\n>   ${nested}\n>\n> ${below}\n`,
          edit("b0.0", 0, 1, todo("b0.0.0")),
        ),
      ).toBe(`> [!NOTE]\n> - [ ] b\n>   ${nested}\n>\n> ${below}\n`);
    }
    expect(
      written("> - b\r\n>   - c\r\n>\r\n> After\r\n", edit("b0.0", 0, 1, todo("b0.0.0"))),
    ).toBe("> - [ ] b\r\n>   - c\r\n>\r\n> After\r\n");
    expect(
      written(
        "- a\n  > - b\n  >   - c\n  >\n  > After\n",
        edit("b0.0.0.0", 0, 1, todo("b0.0.0.0.0")),
      ),
    ).toBe("- a\n  > - [ ] b\n  >   - c\n  >\n  > After\n");
  });

  test("adding, deleting or moving items keeps the blank line between the quoted list and the next paragraph", () => {
    const text = "> - a\n> - b\n>   - c\n>\n> After\n";
    expect(written(text, edit("b0.0", 2, 2, item("new")))).toBe(
      "> - a\n> - b\n>   - c\n> - new\n>\n> After\n",
    );
    expect(written(text, edit("b0.0", 1, 2))).toBe("> - a\n>\n> After\n");
    expect(written(text, edit("b0.0", 0, 2, keep("b0.0.1"), keep("b0.0.0")))).toBe(
      "> - b\n>   - c\n> - a\n>\n> After\n",
    );
  });

  test("editing a loose list in a quote preserves the blank line after a nested list", () => {
    const text = "> - a\n>   - b\n>\n> - d\n";
    expect(written(text, edit("b0.0", 0, 1, item("x", [keep("b0.0.0.0")], "b0.0.0")))).toBe(
      "> - x\n>   - b\n>\n> - d\n",
    );
    expect(written(text, edit("b0.0", 2, 2, item("new")))).toBe(
      "> - a\n>   - b\n>\n> - d\n>\n> - new\n",
    );
  });

  test("Windows line endings stay", () => {
    expect(written("1. a\r\n2. b\r\n", edit("b0", 0, 0, item("new")))).toBe(
      "1. new\r\n2. a\r\n3. b\r\n",
    );
  });
});

describe("applyPageEdits: a number gets wider or narrower", () => {
  const BLOCKS = (indent: string) =>
    `\n\n${indent}para\n\n${indent}| x | y |\n${indent}| - | - |\n${indent}| 1 | 2 |\n`;
  const NINE = `1. a\n2. b\n3. c\n4. d\n5. e\n6. f\n7. g\n8. h\n9. i${BLOCKS("   ")}`;
  const TEN = `1. new\n2. a\n3. b\n4. c\n5. d\n6. e\n7. f\n8. g\n9. h\n10. i${BLOCKS("    ")}`;

  test("9 to 10 and 10 to 9: the item's paragraph and table stay inside it", () => {
    expect(written(NINE, edit("b0", 0, 0, item("new")))).toBe(TEN);
    expect(written(TEN, edit("b0", 0, 1))).toBe(NINE);
    const last = (text: string) => blocksOf(text)[0]!.children.at(-1)!;
    expect(last(TEN).children.map((child) => child.data.type)).toEqual(["paragraph", "table"]);
    expect(last(NINE).children.map((child) => child.data.type)).toEqual(["paragraph", "table"]);
  });

  test("an edit inside a renumbered item is written with it", () => {
    expect(
      written(
        "1. a\n2. b\n\n   p\n",
        edit("b0", 0, 0, item("x")),
        edit("b0.1", 0, 1, paragraph("P")),
      ),
    ).toBe("1. x\n2. a\n3. b\n\n   P\n");
  });
});

describe("applyPageEdits: lists that end up touching", () => {
  test("two numbered lists join and are numbered through; no blank line was between their items", () => {
    expect(joined("1. a\n2. b\n\npara\n\n1. c\n2. d\n", edit(null, 1, 2))).toBe(
      "1. a\n2. b\n3. c\n4. d\n",
    );
  });

  test("lists with blank lines between their items keep the one between them", () => {
    expect(joined("- a\n\n- b\n\npara\n\n- c\n", edit(null, 1, 2))).toBe("- a\n\n- b\n\n- c\n");
  });

  test("two lists with different markers stay two", () => {
    expect(written("* a\n\npara\n\n- c\n", edit(null, 1, 2))).toBe("* a\n\n- c\n");
    expect(written("1. a\n\npara\n\n1) c\n", edit(null, 1, 2))).toBe("1. a\n\n1) c\n");
  });

  test("a new list joins the list above and the list below", () => {
    expect(joined("para\n\n- c\n- d\n", edit(null, 0, 1, list(false, [item("p")])))).toBe(
      "- p\n- c\n- d\n",
    );
    expect(
      joined("1. c\n2. d\n\npara\n", edit(null, 1, 2, list(true, [item("p"), item("q")]))),
    ).toBe("1. c\n2. d\n3. p\n4. q\n");
  });

  test("in a quote and inside an item", () => {
    expect(joined("> 1. a\n>\n> p\n>\n> 1. b\n", edit("b0", 1, 2))).toBe("> 1. a\n> 2. b\n");
    expect(joined("- top\n  - a\n\n  p\n\n  - b\n", edit("b0.0", 1, 2))).toBe(
      "- top\n  - a\n  - b\n",
    );
  });
});

describe("applyPageEdits: list items with a block ID", () => {
  const WITH_ID = `- a\n  ${COMMENT}\n- b\n- c\n`;

  test("the ID comment stays under the item before, whatever is written there", () => {
    expect(written(WITH_ID, edit("b0", 1, 1, item("new")))).toBe(
      `- a\n- new\n  ${COMMENT}\n- b\n- c\n`,
    );
    expect(written(`- z\n${WITH_ID}`, edit("b0", 1, 2))).toBe(`- z\n  ${COMMENT}\n- b\n- c\n`);
    expect(written(WITH_ID, edit("b0", 1, 3, keep("b0.2"), keep("b0.1")))).toBe(
      `- a\n- c\n  ${COMMENT}\n- b\n`,
    );
  });

  test("it goes with its item, and stays when the item's text changes", () => {
    expect(written(WITH_ID, edit("b0", 1, 2))).toBe("- a\n- c\n");
    expect(written(WITH_ID, edit("b0", 1, 2, item("B", [], "b0.1")))).toBe(
      `- a\n  ${COMMENT}\n- B\n- c\n`,
    );
  });

  test("it shifts with the item above when that item's number gets wider", () => {
    const nine = `1. a\n2. b\n3. c\n4. d\n5. e\n6. f\n7. g\n8. h\n9. i\n   ${COMMENT}\n10. j\n`;
    expect(written(nine, edit("b0", 0, 0, item("new")))).toBe(
      `1. new\n2. a\n3. b\n4. c\n5. d\n6. e\n7. f\n8. g\n9. h\n10. i\n    ${COMMENT}\n11. j\n`,
    );
  });

  test("an item with an ID can't be first in its list, where the comment would be the list's", () => {
    expect(refusedReasons(WITH_ID, edit("b0", 0, 1))).toEqual(["cannot-write"]);
    expect(refusedReasons(WITH_ID, edit("b0", 0, 2, keep("b0.1"), keep("b0.0")))).toEqual([
      "cannot-write",
    ]);
  });
});

describe("applyPageEdits: list refusals", () => {
  test("a list keeps an item", () => {
    expect(refusedReasons("- a\n", edit("b0", 0, 1))).toEqual(["malformed"]);
  });

  test("a numbered list can't count past 999999999, so the edit that would is refused", () => {
    const near = "intro\n\n999999998. a\n999999999. b\n";
    // Renumbering after the insert would give the last item 1000000000.
    const result = apply(near, edit(null, 0, 1, paragraph("Intro")), edit("b1", 0, 0, item("x")));
    expect(result.ok ? [] : result.refused.map(({ edit, reason }) => [edit, reason])).toEqual([
      [1, "cannot-write"],
    ]);
    // The writer would number the new item 1000000000.
    expect(refusedReasons("999999999. a\n", edit("b0", 1, 1, item("x")))).toEqual(["cannot-write"]);
    expect(written("999999998. a\n", edit("b0", 1, 1, item("x")))).toBe(
      "999999998. a\n999999999. x\n",
    );
  });

  test("two lists that would count past 999999999 in one save are both named at once", () => {
    const two = "999999999. a\n\npara\n\n999999999. b\n";
    const result = apply(two, edit("b0", 0, 0, item("x")), edit("b2", 0, 0, item("y")));
    expect(result.ok ? [] : result.refused.map(({ edit }) => edit)).toEqual([0, 1]);
  });

  test("a list holds only items, and an item goes only in a list", () => {
    expect(refusedReasons("- a\n", edit("b0", 1, 1, paragraph("x")))).toEqual(["malformed"]);
    expect(refusedReasons("a\n", edit(null, 1, 1, item("x")))).toEqual(["malformed"]);
    expect(refusedReasons("- a\n", edit(null, 0, 1, list(false, [keep("b0")])))).toEqual([
      "malformed",
    ]);
  });
});

describe("applyPageEdits: a block right under a paragraph", () => {
  // A list can stand right under a paragraph; most other blocks written there would continue it.
  const shop = "Things to buy:\n- milk\n- eggs\n\nThen go home.\n";
  const code = (text: string, continues: string | null = null): EditBlock => ({
    kind: "new",
    data: { type: "code", lang: null, text },
    continues,
    children: [],
  });
  const divider: EditBlock = {
    kind: "new",
    data: { type: "thematic-break" },
    continues: null,
    children: [],
  };
  const continuing = (value: string, continues: string): EditBlock => ({
    kind: "new",
    data: { type: "paragraph", inline: [{ type: "text", value }] },
    continues,
    children: [],
  });

  test("a list right under a paragraph turned into a paragraph, or one put in front of it: a blank line first", () => {
    expect(written(shop, edit(null, 1, 2, paragraph("q")))).toBe(
      "Things to buy:\n\nq\n\nThen go home.\n",
    );
    expect(written(shop, edit(null, 1, 1, paragraph("q")))).toBe(
      "Things to buy:\n\nq\n\n- milk\n- eggs\n\nThen go home.\n",
    );
    expect(written("- a\n\n  Things:\n  - milk\n", edit("b0.0", 1, 2, paragraph("q")))).toBe(
      "- a\n\n  Things:\n\n  q\n",
    );
    expect(written("> Things:\n> - milk\n", edit("b0", 1, 2, paragraph("q")))).toBe(
      "> Things:\n>\n> q\n",
    );
    // A divider there would make the paragraph a heading.
    expect(written(shop, edit(null, 1, 2, divider))).toBe(
      "Things to buy:\n\n---\n\nThen go home.\n",
    );
  });

  test("a list right under a paragraph deleted: the next block keeps apart", () => {
    expect(written(shop, edit(null, 1, 2))).toBe("Things to buy:\n\nThen go home.\n");
    expect(written(shop.replaceAll("\n", "\r\n"), edit(null, 1, 2))).toBe(
      "Things to buy:\r\n\r\nThen go home.\r\n",
    );
    expect(written("- a\n\n  Things:\n  - milk\n\n  Then.\n", edit("b0.0", 1, 2))).toBe(
      "- a\n\n  Things:\n\n  Then.\n",
    );
    expect(written("> Things:\n> - milk\n>\n> Then.\n", edit("b0", 1, 2))).toBe(
      "> Things:\n>\n> Then.\n",
    );
    // One that can stand right under the paragraph goes up to it.
    expect(written("Things:\n- milk\n\n```\nc\n```\n", edit(null, 1, 2))).toBe(
      "Things:\n```\nc\n```\n",
    );
  });

  test("under a table, text would be a new row: a blank line first", () => {
    const table = "| x |\n| - |\n- milk\n\nThen\n";
    expect(written(table, edit(null, 1, 2, paragraph("q")))).toBe("| x |\n| - |\n\nq\n\nThen\n");
    expect(written(table, edit(null, 1, 2))).toBe("| x |\n| - |\n\nThen\n");
  });

  test("under a list or a quote, text would join its last paragraph: a blank line first", () => {
    expect(written("- milk\n# H\n", edit(null, 1, 2, paragraph("q")))).toBe("- milk\n\nq\n");
    expect(written("> q\n# H\n", edit(null, 1, 2, paragraph("x")))).toBe("> q\n\nx\n");
    expect(written("> [!note]\n> q\n# H\n", edit(null, 1, 2, paragraph("x")))).toBe(
      "> [!note]\n> q\n\nx\n",
    );
    expect(written("- milk\n# H\nThen\n", edit(null, 1, 2))).toBe("- milk\n\nThen\n");
    expect(written("- a\n  - n1\n  # H\n", edit("b0.0", 1, 2, paragraph("p")))).toBe(
      "- a\n  - n1\n\n  p\n",
    );
  });

  test("a list written under a list it joins stays tight", () => {
    // Neither could follow a paragraph, but each is more of the list above.
    expect(joined("1. a\n# H\n", edit(null, 1, 2, list(true, [item("x")], null, 3)))).toBe(
      "1. a\n2. x\n",
    );
    expect(joined("- a\n# H\n", edit(null, 1, 2, list(false, [item(""), item("y")])))).toBe(
      "- a\n-\n- y\n",
    );
  });

  test("what can stand right under a paragraph stays there", () => {
    // The list kept, a list written there, a code block changed, a blank line already there.
    expect(written(shop, edit(null, 1, 2, keep("b1")))).toBe(shop);
    expect(written("Things:\n- milk\n", edit(null, 1, 2, list(false, [item("eggs")])))).toBe(
      "Things:\n- eggs\n",
    );
    expect(written("Run:\n```\nnpm i\n```\n", edit(null, 1, 2, code("bun i")))).toBe(
      "Run:\n```\nbun i\n```\n",
    );
    expect(written("Things:\n\n- milk\n", edit(null, 1, 2, paragraph("q")))).toBe("Things:\n\nq\n");
    // Not under a paragraph: a heading.
    expect(written("# H\n- milk\n", edit(null, 1, 2, paragraph("q")))).toBe("# H\nq\n");
  });

  test("a block with an ID right under an item's text stays there", () => {
    // Its ID comment can't continue the text.
    const fenced = `- a\n  ${COMMENT}\n  \`\`\`\n  c\n  \`\`\`\n`;
    expect(written(fenced, edit("b0.0", 0, 1, code("d", "b0.0.0")))).toBe(
      `- a\n  ${COMMENT}\n  \`\`\`\n  d\n  \`\`\`\n`,
    );
    expect(
      written(`- a\n  ${COMMENT}\n  - n1\n`, edit("b0.0", 0, 1, continuing("p", "b0.0.0"))),
    ).toBe(`- a\n  ${COMMENT}\n  p\n`);
  });

  test("a block that moves up under an item's text", () => {
    // A fence of either kind goes right under; a paragraph that starts with # gets a blank line.
    expect(written("- a\n  - n1\n\n  ~~~\n  c\n  ~~~\n", edit("b0.0", 0, 1))).toBe(
      "- a\n  ~~~\n  c\n  ~~~\n",
    );
    expect(written("- a\n  - n1\n\n  #hash\n", edit("b0.0", 0, 1))).toBe("- a\n\n  #hash\n");
    // A kept paragraph put in the first place isn't the block that stood there.
    expect(written("- a\n  - n1\n\n  p\n", edit("b0.0", 0, 2, keep("b0.0.1")))).toBe(
      "- a\n\n  p\n",
    );
  });
});

describe("applyPageEdits: a block right above or below text it would join", () => {
  const block = (
    data: Extract<EditBlock, { kind: "new" }>["data"],
    ...children: EditBlock[]
  ): EditBlock => ({ kind: "new", data, continues: null, children });
  const heading = (value: string) =>
    block({ type: "heading", depth: 2, inline: [{ type: "text", value }] });
  const quote = (value: string) => block({ type: "quote" }, paragraph(value));
  const divider = block({ type: "thematic-break" });

  test("a quote under a quote or callout: a blank line first", () => {
    // Under a quote a `>` line is more of it; under a paragraph it isn't.
    expect(written("> q\n# H\n", edit(null, 1, 2, quote("x")))).toBe("> q\n\n> x\n");
    expect(written("> [!note]\n> q\n# H\n", edit(null, 1, 2, quote("x")))).toBe(
      "> [!note]\n> q\n\n> x\n",
    );
    expect(written("> q\n# H\n> r\n", edit(null, 1, 2))).toBe("> q\n\n> r\n");
    expect(
      written("# H\n> q\n", edit(null, 0, 1, { kind: "exact", text: "> [!note]\n> x", front: "" })),
    ).toBe("> [!note]\n> x\n\n> q\n");
    expect(written("Things:\n# H\n", edit(null, 1, 2, quote("x")))).toBe("Things:\n> x\n");
  });

  test("text right under what's written that would continue it: a blank line after", () => {
    expect(written("# Goals\nShip it.\n", edit(null, 0, 1, paragraph("Goals")))).toBe(
      "Goals\n\nShip it.\n",
    );
    expect(written("# Goals\r\nShip it.\r\n", edit(null, 0, 1, paragraph("Goals")))).toBe(
      "Goals\r\n\r\nShip it.\r\n",
    );
    expect(written("```\nc\n```\nThen.\n", edit(null, 0, 1, paragraph("c")))).toBe("c\n\nThen.\n");
    expect(written("# H\nThen.\n", edit(null, 0, 1, keep("b0"), paragraph("q")))).toBe(
      "# H\n\nq\n\nThen.\n",
    );
    // A divider would make it a heading; under a list it's more of the last item.
    expect(written("# H\n---\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n\n---\n");
    expect(written("# H\r\n---\r\n", edit(null, 0, 1, paragraph("q")))).toBe("q\r\n\r\n---\r\n");
    expect(written("# H\n---\n", edit(null, 0, 1, { kind: "exact", text: "q", front: "" }))).toBe(
      "q\n\n---\n",
    );
    // Inside a quote the blank line keeps its quote mark, or it would end the quote.
    expect(written("> # H\n> Then.\n", edit("b0", 0, 1, paragraph("q")))).toBe("> q\n>\n> Then.\n");
    expect(written("# H\nThen.\n", edit(null, 0, 1, list(false, [item("x")])))).toBe(
      "- x\n\nThen.\n",
    );
    expect(written("Things:\n> q\n", edit(null, 0, 1, quote("x")))).toBe("> x\n\n> q\n");
    expect(written("# H\nThen.\n", edit(null, 0, 1, { kind: "exact", text: "q", front: "" }))).toBe(
      "q\n\nThen.\n",
    );
    // A kept paragraph that ends up right above the text.
    expect(written("p\n# H\nThen.\n", edit(null, 0, 2, keep("b0")))).toBe("p\n\nThen.\n");
    // The text below is outside the item.
    expect(written("- a\n  ```\n  c\n  ```\nThen.\n", edit("b0.0", 0, 1, paragraph("c")))).toBe(
      "- a\n\n  c\n\nThen.\n",
    );
  });

  test("what can stand right under what's written stays there", () => {
    expect(written("# H\n# I\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n# I\n");
    expect(written("# H\n- x\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n- x\n");
    expect(written("# H\n***\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n***\n");
    expect(written("# H\n___\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n___\n");
    expect(written("# H\n3. x\n", edit(null, 0, 1, paragraph("q")))).toBe("q\n\n3. x\n");
    expect(written("- a\n  # H\n- b\n", edit("b0.0", 0, 1, paragraph("c")))).toBe(
      "- a\n\n  c\n- b\n",
    );
  });

  test("the last blocks of an item or quote deleted, with text right under it: a blank line stays", () => {
    expect(written("- a\n  ```\n  c\n  ```\nThen.\n", edit("b0.0", 0, 1))).toBe("- a\n\nThen.\n");
    expect(written("- a\n\n  p\n  ```\n  c\n  ```\nThen.\n", edit("b0.0", 1, 2))).toBe(
      "- a\n\n  p\n\nThen.\n",
    );
    expect(written("> p\n> ```\n> c\n> ```\nThen.\n", edit("b0", 1, 2))).toBe("> p\n>\nThen.\n");
    // Inside a quote, the line below stays its own line.
    expect(
      written(`> - it\n>\n>   - a\n>\n>   ${COMMENT}\n>   - milk\n> 3. x\n`, edit("b0.0.0", 1, 2)),
    ).toBe("> - it\n>\n>   - a\n>\n> 3. x\n");
    expect(written("> - it\n>   - a\n>   1. one\n> 1. z\n", edit("b0.0.0", 1, 2))).toBe(
      "> - it\n>   - a\n> 1. z\n",
    );
    expect(written("> - it\n>   > q\n> 1. z\n", edit("b0.0.0", 0, 1))).toBe("> - it\n> 1. z\n");
    expect(written("> - it\n>\n>   p\n>   1. one\n> 1. z\n", edit("b0.0.0", 1, 2))).toBe(
      "> - it\n>\n>   p\n> 1. z\n",
    );
    // The next item is never more of the one above.
    expect(written("- a\n  ```\n  c\n  ```\n- b\n", edit("b0.0", 0, 1))).toBe("- a\n- b\n");
    expect(written("- a\n  ```\n  c\n  ```\n1. x\n", edit("b0.0", 0, 1))).toBe("- a\n1. x\n");
  });

  test("a block inside a quote replaced or followed: the stretch ends after its own text", () => {
    expect(written("> - milk\n>\n> Then.\n", edit("b0", 0, 1, paragraph("q")))).toBe(
      "> q\n>\n> Then.\n",
    );
    expect(written("> - milk\n>\n> 1. one\n", edit("b0", 0, 1, heading("Z")))).toBe(
      "> ## Z\n>\n> 1. one\n",
    );
    expect(written("> - a\n>\n> q\n", edit("b0", 1, 2))).toBe("> - a\n");
    // A list that ends its quote takes the quote's last line.
    expect(written("> p\n>\n> - a\n>\n", edit("b0", 2, 2, paragraph("q")))).toBe(
      "> p\n>\n> - a\n>\n> q\n>\n",
    );
    expect(written("> - a\n>\n> - b\n", edit("b0", 1, 1, paragraph("q")))).toBe(
      "> - a\n>\n> - b\n>\n> q\n",
    );
    // A quote, callout or footnote's range runs on to the next line too.
    expect(written("> > q\n> 1. z\n", edit("b0", 0, 1, paragraph("x")))).toBe("> x\n> 1. z\n");
    expect(written("> > [!note]\n> > q\n> - z\n", edit("b0", 0, 1, paragraph("x")))).toBe(
      "> x\n> - z\n",
    );
    expect(written("> [^1]: note\n> - milk\n", edit("b0", 0, 1, paragraph("x")))).toBe(
      "> x\n> - milk\n",
    );
  });

  test("a block inside a quote that's kept is written as it stood", () => {
    for (const text of [
      "> - milk\n>\n> Then.\n",
      "> - milk\n>\n>\n> Then.\n",
      "> [^1]: note\n>\n> q\n",
      "> > q\n> 1. z\n",
      "> - milk\r\n>\r\n> Then.\r\n",
    ]) {
      expect(written(text, edit("b0", 0, 1, keep("b0.0")))).toBe(text);
    }
    expect(
      written("> - milk\n>\n> Then.\n", edit("b0", 0, 1, paragraph("New"), keep("b0.0"))),
    ).toBe("> New\n>\n> - milk\n>\n> Then.\n");
    // A footnote that loses the block after it reads the same without the blank quote line.
    expect(written("> p\n> [^1]: n\n>\n> p\n", edit("b0", 2, 3))).toBe("> p\n> [^1]: n\n");
    const inItem = "- it\n  > - milk\n  >\n  > Then.\n";
    expect(written(inItem, edit("b0.0.0", 0, 1, keep("b0.0.0.0")))).toBe(inItem);
  });

  test("under a footnote or a link definition", () => {
    expect(written("[^1]: note\n- milk\n", edit(null, 1, 2, paragraph("q")))).toBe(
      "[^1]: note\n\nq\n",
    );
    // Core's parser reads a list that couldn't interrupt a paragraph as text there.
    expect(
      written("[a]: http://x\n# H\n", edit(null, 1, 2, list(true, [item("x")], null, 3))),
    ).toBe("[a]: http://x\n\n3. x\n");
    expect(written("[a]: http://x\n# H\n", edit(null, 1, 2, paragraph("q")))).toBe(
      "[a]: http://x\nq\n",
    );
  });

  test("a block already at its place, and a quote's first block, stay right under the text", () => {
    expect(written("Things:\n| x |\n| - |\n", edit(null, 1, 2, keep("b1"), paragraph("p")))).toBe(
      "Things:\n| x |\n| - |\n\np\n",
    );
    expect(written("Things:\n> q\n", edit("b1", 0, 1, paragraph("r")))).toBe("Things:\n> r\n");
  });

  test("a block kept, or a paragraph written over a paragraph, leaves the block below as it stood", () => {
    const changed = (value: string, key: string): EditBlock => ({
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: key,
      children: [],
    });
    const table = "Text:\n| x |\n| - |\n";
    expect(written(table, edit(null, 0, 1, changed("Text!", "b0")))).toBe("Text!\n| x |\n| - |\n");
    expect(written(table, edit(null, 0, 1, keep("b0")))).toBe(table);
    expect(written(table, edit(null, 0, 1, paragraph("New"), keep("b0")))).toBe(`New\n\n${table}`);
    for (const below of ["<div>y</div>", "[^1]: note", ":::{card}\nx\n:::"]) {
      expect(written(`Intro\n${below}\n`, edit(null, 0, 1, changed("Intro!", "b0")))).toBe(
        `Intro!\n${below}\n`,
      );
    }
    const code = "- a\n  ```\n  c\n  ```\nThen.\n";
    expect(written(code, edit(null, 0, 1, keep("b0")))).toBe(code);
    expect(written("> q\n---\n", edit("b0", 0, 1, changed("q!", "b0.0")))).toBe("> q!\n---\n");
    expect(written(table, edit(null, 0, 1, paragraph("New")))).toBe("New\n| x |\n| - |\n");
    // The closing code fence separated the list or quote from the next paragraph. Its replacement
    // needs a blank line.
    const listCode = "- a\n  ```\n  c\n  ```\nThen.\n";
    expect(written(listCode, edit(null, 0, 1, list(false, [item("x")])))).toBe("- x\n\nThen.\n");
    expect(written(listCode, edit(null, 0, 1, list(false, [item("x")], "b0")))).toBe(
      "- x\n\nThen.\n",
    );
    const quoteCode = "> q\n> ```\n> c\n> ```\nThen.\n";
    expect(written(quoteCode, edit(null, 0, 1, quote("x")))).toBe("> x\n\nThen.\n");
    // Changed into another kind, it gets the blank line.
    expect(written(table, edit(null, 0, 1, list(false, [item("Text")], "b0")))).toBe(
      "- Text\n\n| x |\n| - |\n",
    );
  });

  test("a divider right under a list, quote or table: no blank line", () => {
    expect(written("- a\n- b\n# H\n", edit(null, 1, 2, divider))).toBe("- a\n- b\n---\n");
    expect(written("- it\n  - n\n  # H\n- b\n", edit("b0.0", 1, 2, divider))).toBe(
      "- it\n  - n\n  ---\n- b\n",
    );
    expect(written("> q\n# H\n", edit(null, 1, 2, divider))).toBe("> q\n---\n");
    expect(written("Things:\n# H\n", edit(null, 1, 2, divider))).toBe("Things:\n\n---\n");
  });
});

describe("applyPageEdits: a list's first item and an edit just above the list", () => {
  test("in a quote, both go in one save", () => {
    const start = "> - a\n> - b\n>\n> 3. c\n> 4. d\n";
    expect(written(start, edit("b0", 1, 1, paragraph("new")), edit("b0.1", 0, 1))).toBe(
      "> - a\n> - b\n>\n> new\n>\n> 3. d\n",
    );
  });
});

describe("applyPageEdits: edits that touch, checked together", () => {
  test("two that each delete an item can't delete a list's every item", () => {
    expect(refusedReasons("- a\n- b\n\nafter\n", edit("b0", 0, 1), edit("b0", 1, 2))).toEqual([
      "malformed",
      "malformed",
    ]);
  });

  test("nor leave an item with a block ID first", () => {
    const start = `- a\n- b\n  ${COMMENT}\n- c\n`;
    expect(refusedReasons(start, edit("b0", 0, 1), edit("b0", 1, 2))).toEqual([
      "cannot-write",
      "cannot-write",
    ]);
  });
});
