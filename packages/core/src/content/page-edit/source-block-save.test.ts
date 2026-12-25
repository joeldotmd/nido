import { describe, expect, test } from "bun:test";
import type { BlockData, EditBlock, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { applyPageEdits } from "./apply-page-edits.js";
import { readDocument } from "./start-document.js";

const ID = "019a4b2e-0000-7000-8000-0000000000b1";
const COMMENT = `<!-- nido:block-id=${ID} -->`;

const source = (text: string, continues: string | null, name: string | null = null): EditBlock => ({
  kind: "new",
  data: { type: "source", text, name },
  continues,
  children: [],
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
function written(text: string, ...edits: PageEdit[]): string {
  const result = applyPageEdits(text, edits, { parser: mdastParser });
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  expect(result.retake).toEqual([]);
  return result.text;
}

function refused(text: string, ...edits: PageEdit[]) {
  const result = applyPageEdits(text, edits, { parser: mdastParser });
  return result.ok ? null : result.refused.map(({ reason }) => reason);
}

describe("a block shown as its source, saved as typed", () => {
  test("HTML is written exactly as typed and keeps its block ID", () => {
    const start = `Before.\n\n${COMMENT}\n<details>\n<summary>Code</summary>\n4711\n</details>\n\nAfter.\n`;
    const typed = "<details>\n<summary>Code</summary>\n4712\n</details>";
    expect(written(start, edit(null, 1, 2, source(typed, "b1")))).toBe(
      `Before.\n\n${COMMENT}\n${typed}\n\nAfter.\n`,
    );
  });

  test("a footnote keeps its later lines' indent as typed", () => {
    const start = "[^tram]: Day tickets are sold\n    at the kiosk only.\n";
    const typed = "[^tram]: Day tickets are sold\n    at the kiosk only, until 8";
    expect(written(start, edit(null, 0, 1, source(typed, "b0")))).toBe(`${typed}\n`);
  });

  test("a fence's body goes between its own first and closing lines, which stay as written", () => {
    const start = `${COMMENT}\n::::{math} euler\n:label: e\ne^{i\\pi} + 1 = 0\n::::\n\nAfter.\n`;
    expect(
      written(start, edit(null, 0, 1, source(":label: e\ne^{i\\pi} = -1", "b0", "math"))),
    ).toBe(`${COMMENT}\n::::{math} euler\n:label: e\ne^{i\\pi} = -1\n::::\n\nAfter.\n`);
  });

  test("a fence whose body is emptied keeps its first and closing lines", () => {
    expect(
      written(":::{mermaid}\ngraph TD\n:::\n", edit(null, 0, 1, source("", "b0", "mermaid"))),
    ).toBe(":::{mermaid}\n:::\n");
  });

  test("a kind change rewrites only the name in the first line", () => {
    const start = `${COMMENT}\n::::{Math} euler\n:label: e\nx\n::::\n`;
    expect(written(start, edit(null, 0, 1, source(":label: e\nx", "b0", "mermaid")))).toBe(
      `${COMMENT}\n::::{mermaid} euler\n:label: e\nx\n::::\n`,
    );
  });

  test("a fence's body in a list item takes the item's indent", () => {
    const start = "- item\n\n  :::{math}\n  x = 1\n  :::\n\n- next\n";
    expect(written(start, edit("b0.0", 0, 1, source("x = 1\ny = 2", "b0.0.0", "math")))).toBe(
      "- item\n\n  :::{math}\n  x = 1\n  y = 2\n  :::\n\n- next\n",
    );
  });

  test("HTML in a quote takes the quote marks", () => {
    expect(
      written("> <div>\n> raw\n> </div>\n", edit("b0", 0, 1, source("<div>\nnew\n</div>", "b0.0"))),
    ).toBe("> <div>\n> new\n> </div>\n");
  });

  test("a fence with a block ID in a quote keeps its ID, its lines and the quote marks", () => {
    const start = `> ${COMMENT}\n> :::{math}\n> x\n> :::\n`;
    expect(written(start, edit("b0", 0, 1, source("y", "b0.0", "mermaid")))).toBe(
      `> ${COMMENT}\n> :::{mermaid}\n> y\n> :::\n`,
    );
  });

  test("Windows line endings are kept around a fence's body", () => {
    expect(
      written(":::{math}\r\nx\r\n:::\r\n", edit(null, 0, 1, source("y\nz", "b0", "math"))),
    ).toBe(":::{math}\r\ny\r\nz\r\n:::\r\n");
  });

  test("text that reads as another kind once saved is saved, and the editor takes that reading", () => {
    const cases: { start: string; typed: string; type: BlockData["type"] }[] = [
      { start: `${COMMENT}\n<div>x</div>\n`, typed: "Plain now.", type: "paragraph" },
      { start: ":::{open}\nText.\n", typed: ":::{open}\nText.\n:::", type: "colon-fence" },
    ];
    for (const { start, typed, type } of cases) {
      const result = applyPageEdits(start, [edit(null, 0, 1, source(typed, "b0"))], {
        parser: mdastParser,
      });
      if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
      expect(result.text).toBe(`${start.startsWith(COMMENT) ? `${COMMENT}\n` : ""}${typed}\n`);
      expect(readDocument(result.text, mdastParser).blocks[0]!.data.type).toBe(type);
      expect(result.retake).toEqual([{ parent: null, from: 0, to: 1, sent: 1 }]);
    }
  });

  test("a name is only for a block that continues a closed fence shown as source", () => {
    expect(refused("<div>x</div>\n", edit(null, 0, 1, source("y", "b0", "math")))).toEqual([
      "malformed",
    ]);
    expect(refused(":::{open}\nx\n", edit(null, 0, 1, source("y", "b0", "math")))).toEqual([
      "malformed",
    ]);
    expect(refused("x\n", edit(null, 1, 1, source("y", null, "math")))).toEqual(["malformed"]);
    expect(
      refused(":::{math}\nx\n:::\n", edit(null, 0, 1, source("y", "b0", "two words"))),
    ).toEqual(["malformed"]);
  });

  test("a body line of colons alone would close the fence early and change the text after it", () => {
    expect(
      refused(":::{math}\nx\n:::\n", edit(null, 0, 1, source("x\n:::\ny", "b0", "math"))),
    ).toEqual(["changes-other-text"]);
    expect(
      refused("::::{math}\nx\n::::\n", edit(null, 0, 1, source("x\n::::\ny", "b0", "math"))),
    ).toEqual(["changes-other-text"]);
    expect(
      refused(":::{math}\nx\n:::\n", edit(null, 0, 1, source("x\n   :::\ny", "b0", "math"))),
    ).toEqual(["changes-other-text"]);
  });

  test("a body line of colons indented four spaces or after a quote mark doesn't close the fence", () => {
    expect(
      written(":::{math}\nx\n:::\n", edit(null, 0, 1, source("x\n    :::\ny", "b0", "math"))),
    ).toBe(":::{math}\nx\n    :::\ny\n:::\n");
    expect(
      written(":::{math}\nx\n:::\n", edit(null, 0, 1, source("x\n> :::\ny", "b0", "math"))),
    ).toBe(":::{math}\nx\n> :::\ny\n:::\n");
  });

  test("a save that writes the fence with a block above it takes that block's > with no space", () => {
    const paragraph: EditBlock = {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value: "Para!" }] },
      continues: "b0.0",
      children: [],
    };
    // The paragraph is written `>`, the fence `> `; the two are written as one run.
    const mixed = ">Para.\n>\n> :::{math}\n> x\n> :::\n";
    expect(
      refused(mixed, edit("b0", 0, 2, paragraph, source("x\n    :::\ny", "b0.1", "math"))),
    ).toEqual(["changes-other-text"]);
    // The same in a quote in a list item.
    const listed = "- >Para.\n  >\n  > :::{math}\n  > x\n  > :::\n";
    const inItem = { ...paragraph, continues: "b0.0.0.0" };
    expect(
      refused(listed, edit("b0.0.0", 0, 2, inItem, source("x\n    :::\ny", "b0.0.0.1", "math"))),
    ).toEqual(["changes-other-text"]);
    const code = ">Para.\n>\n> ```text\n> a\n>     :::\n> b\n> ```\n";
    expect(
      written(code, edit("b0", 0, 2, paragraph, source("a\n    :::\nb", "b0.1", "math"))),
    ).toBe(">Para!\n>\n>::::{math}\n>a\n>    :::\n>b\n>::::\n");
    // A quote in the quote, written `>> `: the outer `>` has no space; the save deletes it.
    const nested = ">> inner\n>\n> :::{math}\n> x\n> :::\n";
    expect(refused(nested, edit("b0", 0, 2, source("x\n    :::\ny", "b0.1", "math")))).toEqual([
      "changes-other-text",
    ]);
    const nestedCode = ">> inner\n>\n> ```text\n> a\n>     :::\n> b\n> ```\n";
    expect(written(nestedCode, edit("b0", 0, 2, source("a\n    :::\nb", "b0.1", "math")))).toBe(
      ">::::{math}\n>a\n>    :::\n>b\n>::::\n",
    );
  });

  test("a > inside a line's text, not after list or quote marks, doesn't count as a quote", () => {
    for (const line of ["2>1 holds.", "->next", "a >b"]) {
      expect(
        written(
          `${line}\n\n:::{math}\nx\n:::\n`,
          edit(null, 1, 2, source("x\n    :::\ny", "b1", "math")),
        ),
      ).toBe(`${line}\n\n:::{math}\nx\n    :::\ny\n:::\n`);
    }
  });

  test("in a quote written > with a space, four spaces before the colons don't end the fence", () => {
    // The quote's marker takes the space after `>`, so all four are left.
    const spaced = "> :::{math}\n> x\n> :::\n";
    expect(written(spaced, edit("b0", 0, 1, source("x\n    :::\ny", "b0.0", "math")))).toBe(
      "> :::{math}\n> x\n>     :::\n> y\n> :::\n",
    );
    const listed = "> - :::{math}\n>   x\n>   :::\n";
    expect(written(listed, edit("b0.0.0", 0, 1, source("x\n    :::\ny", "b0.0.0.0", "math")))).toBe(
      "> - :::{math}\n>   x\n>       :::\n>   y\n>   :::\n",
    );
  });

  test("in a quote written > with no space, four spaces before the colons end the fence", () => {
    // The quote's marker takes one space after `>`, and three are left.
    const tight = ">:::{math}\n>x\n>:::\n>\n>After.\n";
    expect(refused(tight, edit("b0", 0, 1, source("x\n    :::\ny", "b0.0", "math")))).toEqual([
      "changes-other-text",
    ]);
    const code = ">```text\n>a\n>    :::\n>b\n>```\n";
    expect(written(code, edit("b0", 0, 1, source("a\n    :::\nb", "b0.0", "math")))).toBe(
      ">::::{math}\n>a\n>    :::\n>b\n>::::\n",
    );
  });

  test("a tab before the colons can end a fence in a list item or a quote, so it's refused", () => {
    // After `- ` or `> `, a tab reaches only the next tab stop: two columns.
    expect(
      refused(":::{math}\nx\n:::\n", edit(null, 0, 1, source("x\n\t:::\ny", "b0", "math"))),
    ).toEqual(["changes-other-text"]);
    const item = "- item\n\n  :::{math}\n  x\n  :::\n";
    expect(refused(item, edit("b0.0", 0, 1, source("x\n\t:::\ny", "b0.0.0", "math")))).toEqual([
      "changes-other-text",
    ]);
    expect(refused(item, edit("b0.0", 0, 1, source("x\n \t:::\ny", "b0.0.0", "math")))).toEqual([
      "changes-other-text",
    ]);
    const quote = "> :::{math}\n> x\n> :::\n";
    expect(refused(quote, edit("b0", 0, 1, source("x\n\t:::\ny", "b0.0", "math")))).toEqual([
      "changes-other-text",
    ]);
  });

  test("a block with a line of colons, added to a callout in a quote or a nested item, is refused", () => {
    const code: EditBlock = {
      kind: "new",
      data: { type: "code", lang: null, text: "a\n:::\nb" },
      continues: null,
      children: [],
    };
    const quote = "> :::{tip}\n> Old.\n> :::\n>\n> Later.\n";
    expect(refused(quote, edit("b0.0", 1, 1, code))).toEqual(["changes-other-text"]);
    const nested = "- item\n\n  - inner\n\n    :::{tip}\n    Old.\n    :::\n\n    Later.\n";
    expect(refused(nested, edit("b0.0.0.0.0", 1, 1, code))).toEqual(["changes-other-text"]);
  });

  test("a line of colons in a block inside a named block would end that block early", () => {
    const start = ':::{note-box}\n<hr class="tram">\n:::\n\nAfter.\n';
    expect(refused(start, edit("b0", 0, 1, source('<hr class="tram">\n:::', "b0.0")))).toEqual([
      "changes-other-text",
    ]);
    const four = '::::{note-box}\n<hr class="tram">\n::::\n\nAfter.\n';
    expect(refused(four, edit("b0", 0, 1, source('<hr class="tram">\n::::', "b0.0")))).toEqual([
      "changes-other-text",
    ]);
  });
});

describe("between a fenced code block with a language and a colon fence", () => {
  const code = (text: string, lang: string | null, continues: string): EditBlock => ({
    kind: "new",
    data: { type: "code", lang, text },
    continues,
    children: [],
  });

  test("a colon fence made a code block gets backtick lines with the language, its text kept", () => {
    const start = `${COMMENT}\n:::{math} e\n:label: x\ne = 1\n:::\n`;
    expect(written(start, edit(null, 0, 1, code(":label: x\ne = 1", "sql", "b0")))).toBe(
      `${COMMENT}\n\`\`\`sql e\n:label: x\ne = 1\n\`\`\`\n`,
    );
  });

  test("a code block made a colon fence gets :::{name} lines, its text kept", () => {
    const start = `${COMMENT}\n\`\`\`sql\nselect 1;\n  -- two\n\`\`\`\n`;
    expect(written(start, edit(null, 0, 1, source("select 1;\n  -- two", "b0", "math")))).toBe(
      `${COMMENT}\n:::{math}\nselect 1;\n  -- two\n:::\n`,
    );
  });

  test("a code block holding a line of colons takes more colons, so the line stays inside", () => {
    const start = "```text\na\n:::\nb\n```\n";
    expect(written(start, edit(null, 0, 1, source("a\n:::\nb", "b0", "mermaid")))).toBe(
      "::::{mermaid}\na\n:::\nb\n::::\n",
    );
  });

  test("an indented code block made a colon fence, and one in a list item", () => {
    expect(written("    x = 1\n", edit(null, 0, 1, source("x = 1", "b0", "math")))).toBe(
      ":::{math}\nx = 1\n:::\n",
    );
    const item = "- item\n\n  ```sql\n  select 1;\n  ```\n";
    expect(written(item, edit("b0.0", 0, 1, source("select 1;", "b0.0.0", "math")))).toBe(
      "- item\n\n  :::{math}\n  select 1;\n  :::\n",
    );
  });

  test("a colon fence whose text has backticks made a code block takes a longer fence", () => {
    const start = ":::{mermaid}\n```\nx\n:::\n";
    expect(written(start, edit(null, 0, 1, code("```\nx", "ts", "b0")))).toBe(
      "````ts\n```\nx\n````\n",
    );
  });

  test("a code block's language changed rewrites only its first line", () => {
    const start = `${COMMENT}\n\`\`\`python\nx = 1\n\n\`\`\`\n`;
    expect(written(start, edit(null, 0, 1, code("x = 1\n", "sql", "b0")))).toBe(
      `${COMMENT}\n\`\`\`sql\nx = 1\n\n\`\`\`\n`,
    );
  });

  test("a code block reports its language", () => {
    const read = (text: string) => readDocument(text, mdastParser).blocks[0]!.data;
    expect(read("```sql\nselect 1;\n```\n")).toEqual({
      type: "code",
      lang: "sql",
      text: "select 1;",
    });
    expect(read("~~~ts title=x\nlet a;\n~~~\n")).toEqual({
      type: "code",
      lang: "ts",
      text: "let a;",
    });
    expect(read("    plain\n")).toEqual({ type: "code", lang: null, text: "plain" });
  });

  test("a name is still refused for a block that's neither a code block nor a source fence", () => {
    expect(refused("Text.\n", edit(null, 0, 1, source("x", "b0", "math")))).toEqual(["malformed"]);
  });
});

describe("a kind change keeps the rest of the first line", () => {
  const code = (text: string, lang: string | null, continues: string): EditBlock => ({
    kind: "new",
    data: { type: "code", lang, text },
    continues,
    children: [],
  });

  test("a colon fence's argument goes after the code block's language", () => {
    const start = `${COMMENT}\n:::{math} euler\ne = 1\n:::\n`;
    expect(written(start, edit(null, 0, 1, code("e = 1", "sql", "b0")))).toBe(
      `${COMMENT}\n\`\`\`sql euler\ne = 1\n\`\`\`\n`,
    );
  });

  test("a code block's extra info goes after the colon fence's name", () => {
    const start = `${COMMENT}\n\`\`\`sql title=x {1}\nselect 1;\n\`\`\`\n`;
    expect(written(start, edit(null, 0, 1, source("select 1;", "b0", "math")))).toBe(
      `${COMMENT}\n:::{math} title=x {1}\nselect 1;\n:::\n`,
    );
  });

  test("a code block's language changed keeps its extra info", () => {
    const start = "```python title=x\nx = 1\n```\n";
    expect(written(start, edit(null, 0, 1, code("x = 1", "sql", "b0")))).toBe(
      "```sql title=x\nx = 1\n```\n",
    );
  });

  test("there and back again, the first line's rest is the same", () => {
    const start = ":::{mermaid} flow chart\ngraph TD\n:::\n";
    const asCode = written(start, edit(null, 0, 1, code("graph TD", "ts", "b0")));
    expect(asCode).toBe("```ts flow chart\ngraph TD\n```\n");
    expect(written(asCode, edit(null, 0, 1, source("graph TD", "b0", "mermaid")))).toBe(start);
  });
});

describe("what was sent is what's written", () => {
  test("a name with $ patterns is written as sent", () => {
    // Not a fence shown as source, so each reads back as a named block and comes back in retake.
    for (const name of ["a$&b", "$`", "$'", "a$$b", "$1"]) {
      const result = applyPageEdits(
        ":::{math} euler\nx\n:::\n",
        [edit(null, 0, 1, source("x", "b0", name))],
        { parser: mdastParser },
      );
      expect(result.ok && result.text).toBe(`:::{${name}} euler\nx\n:::\n`);
    }
  });

  test("blank lines at the end of a fence's body are kept, also when sent back unchanged", () => {
    expect(written(":::{math}\nx\n\n:::\n", edit(null, 0, 1, source("x\n", "b0", "math")))).toBe(
      ":::{math}\nx\n\n:::\n",
    );
    const item = "- item\n\n  :::{code-block}\n  y\n\n\n  :::\n";
    expect(written(item, edit("b0.0", 0, 1, source("y\n\n", "b0.0.0", "code-block")))).toBe(item);
  });

  test("a fence with an argument can't become a code block without a language", () => {
    const code: EditBlock = {
      kind: "new",
      data: { type: "code", lang: null, text: "x" },
      continues: "b0",
      children: [],
    };
    expect(refused(":::{math} euler\nx\n:::\n", edit(null, 0, 1, code))).toEqual(["malformed"]);
    expect(refused("```python title=x\nx\n```\n", edit(null, 0, 1, code))).toEqual(["malformed"]);
    expect(written(":::{math}\nx\n:::\n", edit(null, 0, 1, code))).toBe("```\nx\n```\n");
  });
});
