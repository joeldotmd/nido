import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../utils/frontmatter.js";
import {
  editFrontmatter,
  type FrontmatterEdit,
  type FrontmatterValue,
} from "./frontmatter-edit.js";

// Written by hand: comments, fields Nido doesn't know, and quoting of every kind.
const ITEM = `---
# Written by hand
title: "Fix login"   # the title
status: 'In progress'
tags:
  - login
  - web
aliases: [fix-login]
due: 2027-01-15
nido:
  schema: nido.page.v1
  # Nido's own
  id: 0194f1a2-7c3e-7d40-9b1a-5e2c8f6a1d03
  fields:
    estimate: {type: number}
---
# Fix login

Body text.
`;

/** The edited text, or the reason it was refused. */
function edited(text: string, edit: FrontmatterEdit): string {
  const result = editFrontmatter(text, edit);
  return result.ok ? result.text : `refused: ${result.reason}`;
}

/** `text` with `from` replaced by `to`, once, failing when `from` isn't there. */
function replaced(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

describe("setting a top-level field", () => {
  test("changes only its value, keeping a comment after it", () => {
    expect(edited(ITEM, { kind: "set-field", name: "status", value: "Done" })).toBe(
      replaced(ITEM, "status: 'In progress'\n", "status: Done\n"),
    );
    expect(edited(ITEM, { kind: "set-field", name: "title", value: "Fix the gate" })).toBe(
      replaced(ITEM, 'title: "Fix login"   # the title', "title: Fix the gate   # the title"),
    );
  });

  test("writes a list as `[a, b]`, in place of a list written one item a line", () => {
    expect(edited(ITEM, { kind: "set-field", name: "tags", value: ["login", "mobile"] })).toBe(
      replaced(ITEM, "tags:\n  - login\n  - web\n", "tags: [login, mobile]\n"),
    );
  });

  test("adds a new field before the `nido:` block, or at the end without one", () => {
    expect(edited(ITEM, { kind: "set-field", name: "priority", value: "High" })).toBe(
      replaced(ITEM, "nido:\n", "priority: High\nnido:\n"),
    );
    expect(
      edited("---\ntitle: Notes\n---\nText\n", { kind: "set-field", name: "n", value: 2 }),
    ).toBe("---\ntitle: Notes\nn: 2\n---\nText\n");
    expect(edited("---\n---\nText\n", { kind: "set-field", name: "done", value: true })).toBe(
      "---\ndone: true\n---\nText\n",
    );
  });

  test("gives a file with no frontmatter one", () => {
    expect(
      edited("# Notes\n", { kind: "set-field", name: "due", value: { date: "2027-01-15" } }),
    ).toBe("---\ndue: 2027-01-15\n---\n# Notes\n");
  });

  test("quotes text that YAML would read as a number, a date or true or false", () => {
    const written = (value: FrontmatterEdit & { kind: "set-field" }) =>
      edited("---\n---\n", value).split("\n")[1];
    const cases: [string | readonly string[], string][] = [
      ["007", "code: '007'"],
      ["1.10", "code: '1.10'"],
      ["yes", "code: 'yes'"],
      ["true", "code: 'true'"],
      ["2027-01-15", "code: '2027-01-15'"],
      ["null", "code: 'null'"],
      ["", "code: ''"],
      ["a: b", "code: 'a: b'"],
      ["#tag", "code: '#tag'"],
      ["plain words", "code: plain words"],
      ["two\nlines", 'code: "two\\nlines"'],
      [["a, b", "007", "web"], "code: [\"a, b\", '007', web]"],
      [[], "code: []"],
    ];
    for (const [value, line] of cases) {
      expect(written({ kind: "set-field", name: "code", value })).toBe(line);
      const text = edited("---\n---\n", { kind: "set-field", name: "code", value });
      expect(parseFrontmatter(text).data).toEqual({ code: value });
    }
    expect(written({ kind: "set-field", name: "due", value: { date: "2027-01-15" } })).toBe(
      "due: 2027-01-15",
    );
    expect(written({ kind: "set-field", name: "cost", value: 12.5 })).toBe("cost: 12.5");
    expect(written({ kind: "set-field", name: "due date", value: "soon" })).toBe("due date: soon");
    expect(written({ kind: "set-field", name: "a: b", value: "x" })).toBe('"a: b": x');
  });

  test("keeps the file's line endings", () => {
    const crlf = ITEM.replaceAll("\n", "\r\n");
    expect(edited(crlf, { kind: "set-field", name: "status", value: "Done" })).toBe(
      replaced(crlf, "status: 'In progress'\r\n", "status: Done\r\n"),
    );
    expect(edited(crlf, { kind: "set-field", name: "priority", value: "High" })).toBe(
      replaced(crlf, "nido:\r\n", "priority: High\r\nnido:\r\n"),
    );
  });

  test("finds a field whose name is quoted, and a list written at the key's own indent", () => {
    const text = "---\n'due': 2027-01-15\ntags:\n- a\n- b\nnext: 1\n---\n";
    expect(edited(text, { kind: "set-field", name: "due", value: { date: "2027-02-01" } })).toBe(
      "---\n'due': 2027-02-01\ntags:\n- a\n- b\nnext: 1\n---\n",
    );
    expect(edited(text, { kind: "set-field", name: "tags", value: ["c"] })).toBe(
      "---\n'due': 2027-01-15\ntags: [c]\nnext: 1\n---\n",
    );
  });
});

describe("long values and comments inside a value", () => {
  test("keeps long text on one line, and a comment between a list's items with its list", () => {
    const long = "word ".repeat(30).trim();
    expect(edited("---\n---\n", { kind: "set-field", name: "note", value: long })).toBe(
      `---\nnote: ${long}\n---\n`,
    );
    const commented = "---\ntags:\n  - a\n# the old one\n  - b\n# next\nx: 1\n---\n";
    expect(edited(commented, { kind: "set-field", name: "tags", value: ["c"] })).toBe(
      "---\ntags: [c]\n# next\nx: 1\n---\n",
    );
  });
});

describe("removing a top-level field", () => {
  test("removes its lines, a list written one item a line included", () => {
    expect(edited(ITEM, { kind: "remove-field", name: "due" })).toBe(
      replaced(ITEM, "due: 2027-01-15\n", ""),
    );
    expect(edited(ITEM, { kind: "remove-field", name: "tags" })).toBe(
      replaced(ITEM, "tags:\n  - login\n  - web\n", ""),
    );
  });

  test("leaves a file without the field as it is", () => {
    expect(edited(ITEM, { kind: "remove-field", name: "priority" })).toBe(ITEM);
    expect(edited("# Notes\n", { kind: "remove-field", name: "priority" })).toBe("# Notes\n");
  });
});

describe("a key under `nido:`", () => {
  test("is set in place, keeping the block's comments and other keys", () => {
    expect(
      edited(ITEM, {
        kind: "set-nido",
        key: "fields",
        value: { estimate: { type: "number" }, owner: { type: "text", show: "always" } },
      }),
    ).toBe(
      replaced(
        ITEM,
        "  fields:\n    estimate: {type: number}\n",
        "  fields:\n    estimate:\n      type: number\n    owner:\n      type: text\n      show: always\n",
      ),
    );
  });

  test("is added at the end of the block, and removed with its lines", () => {
    expect(edited(ITEM, { kind: "set-nido", key: "collection", value: {} })).toBe(
      replaced(
        ITEM,
        "    estimate: {type: number}\n",
        "    estimate: {type: number}\n  collection: {}\n",
      ),
    );
    expect(edited(ITEM, { kind: "remove-nido", key: "fields" })).toBe(
      replaced(ITEM, "  fields:\n    estimate: {type: number}\n", ""),
    );
  });

  test("quotes a choice's name that YAML would read as a number or true or false", () => {
    const text = edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
      kind: "set-nido",
      key: "fields",
      value: { level: { type: "single-choice", choices: [{ name: "1.0" }, { name: "yes" }] } },
    });
    expect(parseFrontmatter(text).data).toEqual({
      nido: {
        schema: "nido.page.v1",
        fields: { level: { type: "single-choice", choices: [{ name: "1.0" }, { name: "yes" }] } },
      },
    });
  });
});

describe("keeping what is written", () => {
  test("keeps a comment after a value with `#` inside, or on the line of a list below", () => {
    const set = (value: FrontmatterValue): FrontmatterEdit => ({
      kind: "set-field",
      name: "tags",
      value,
    });
    expect(edited('---\ntags: ["a # b"] # real\n---\n', set(["c"]))).toBe(
      "---\ntags: [c] # real\n---\n",
    );
    expect(edited("---\ntags: # my tags\n  - a\n---\n", set(["c"]))).toBe(
      "---\ntags: [c] # my tags\n---\n",
    );
    expect(edited("---\ntags: a#b # note\n---\n", set("c"))).toBe("---\ntags: c # note\n---\n");
  });

  test("leaves a value set to what it reads as already as it is written", () => {
    const text =
      "---\nstatus:   'a'   # c\nnido:\n  schema: nido.page.v1\n  views: [] # none\n---\n";
    expect(edited(text, { kind: "set-field", name: "status", value: "a" })).toBe(text);
    expect(edited(text, { kind: "set-nido", key: "views", value: [] })).toBe(text);
  });

  test("adds a field named `__proto__` as any other", () => {
    for (const [value, written] of [
      ["x", "x"],
      [["x"], "[x]"],
      [{ date: "2027-01-15" }, "2027-01-15"],
    ] satisfies [FrontmatterValue, string][]) {
      expect(edited("---\na: 1\n---\n", { kind: "set-field", name: "__proto__", value })).toBe(
        `---\na: 1\n__proto__: ${written}\n---\n`,
      );
    }
  });

  test("writes the number -0 as it is", () => {
    expect(edited("---\n---\n", { kind: "set-field", name: "n", value: -0 })).toBe(
      "---\nn: -0\n---\n",
    );
  });

  test("finds a `nido:` block whose key is quoted, and calls an empty one unknown", () => {
    expect(
      edited('---\n"nido":\n  schema: nido.page.v1\n---\n', {
        kind: "set-nido",
        key: "fields",
        value: {},
      }),
    ).toBe('---\n"nido":\n  schema: nido.page.v1\n  fields: {}\n---\n');
    expect(edited("---\nnido:\n---\n", { kind: "set-nido", key: "fields", value: {} })).toBe(
      "refused: unknown-schema",
    );
  });
});

describe("refusing an edit", () => {
  test("of frontmatter that can't be read, or isn't fields", () => {
    expect(edited("---\ntitle: [a\n---\n", { kind: "set-field", name: "n", value: 1 })).toBe(
      "refused: unreadable",
    );
    expect(edited("---\na: 1\na: 2\n---\n", { kind: "set-field", name: "n", value: 1 })).toBe(
      "refused: unreadable",
    );
    expect(edited("---\nhello\n---\n", { kind: "set-field", name: "n", value: 1 })).toBe(
      "refused: unreadable",
    );
  });

  test("of a key under `nido:` in a file with no `nido:` block, which needs its ID first", () => {
    for (const text of ["# Notes\n", "---\ntitle: Notes\n---\n"]) {
      expect(edited(text, { kind: "set-nido", key: "fields", value: {} })).toBe(
        "refused: no-nido-block",
      );
      expect(edited(text, { kind: "remove-nido", key: "fields" })).toBe(text);
    }
  });

  test("of a `nido:` block written on one line, or under a schema Nido doesn't know", () => {
    const inline = "---\nnido: {schema: nido.page.v1}\n---\n";
    expect(edited(inline, { kind: "set-nido", key: "fields", value: {} })).toBe(
      "refused: nido-on-one-line",
    );
    const newer = "---\nnido:\n  schema: nido.page.v2\n---\n";
    expect(edited(newer, { kind: "set-nido", key: "fields", value: {} })).toBe(
      "refused: unknown-schema",
    );
    // The fields beside it are the file's own.
    expect(edited(newer, { kind: "set-field", name: "n", value: 1 })).toBe(
      "---\nn: 1\nnido:\n  schema: nido.page.v2\n---\n",
    );
  });

  test("of a value YAML can't hold as it is", () => {
    expect(edited("---\n---\n", { kind: "set-field", name: "n", value: Number.NaN })).toBe(
      "refused: value",
    );
    expect(
      edited("---\n---\n", { kind: "set-field", name: "d", value: { date: "2027-02-30" } }),
    ).toBe("refused: value");
    expect(
      edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
        kind: "set-nido",
        key: "c",
        value: { a: () => 1 },
      }),
    ).toBe("refused: value");
    expect(
      edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
        kind: "set-nido",
        key: "c",
        value: undefined,
      }),
    ).toBe("refused: value");
  });

  test("of Nido's own block, its schema or its ID, which their own writers keep", () => {
    const edits: FrontmatterEdit[] = [
      { kind: "set-field", name: "nido", value: "x" },
      { kind: "remove-field", name: "nido" },
      { kind: "set-nido", key: "schema", value: "nido.page.v9" },
      { kind: "set-nido", key: "id", value: "x" },
      { kind: "remove-nido", key: "schema" },
      { kind: "remove-nido", key: "id" },
    ];
    for (const edit of edits) expect(edited(ITEM, edit)).toBe("refused: nido-owned");
  });

  test("of frontmatter the reader finds and this writer doesn't, rather than add a second", () => {
    const set: FrontmatterEdit = { kind: "set-field", name: "status", value: "b" };
    expect(edited("---\ntitle: X\nstatus: a\n", set)).toBe("refused: unreadable");
    expect(edited("---yaml\nstatus: a\n---\nBody\n", set)).toBe("refused: unreadable");
    expect(edited("\uFEFF---\nstatus: a\n---\nBody\n", set)).toBe("refused: unreadable");
    // A file that only starts with dashes has no frontmatter, and gets one.
    expect(edited("----\nBody\n", set)).toBe("---\nstatus: b\n---\n----\nBody\n");
  });

  test("that would change anything else, such as a value another field repeats", () => {
    const anchored = "---\nfirst: &same Done\nsecond: *same\n---\n";
    expect(edited(anchored, { kind: "set-field", name: "first", value: "Open" })).toBe(
      "refused: changes-more",
    );
  });
});

describe("text over several lines", () => {
  const TEXTS = [
    "|\n  Call them\n  # Secret plan",
    "|\n  # Only\n  # comments, it seems",
    "|-\n  One\n\n  # Secret plan",
    "|+\n  One\n  # Secret plan\n\n",
    "|2\n    # In\n  One\n  # Secret plan",
    "| # hint\n  One\n  # Secret plan",
    ">\n  One\n  # Secret plan",
    ">-\n  # Secret plan\n\n  # More",
    '"one\n  # Secret plan"',
    "'one\n\n  # Secret plan'",
    "\n  - |\n    One\n    # Secret plan",
    "\n- 'One\n  # Secret plan'",
    "\n  a: |\n    One\n    # Secret plan",
  ];

  test("goes whole, its lines that start with `#` too, while real comments under it stay", () => {
    for (const eol of ["\n", "\r\n"]) {
      const lines = (text: string) => text.replaceAll("\n", eol);
      for (const value of TEXTS) {
        for (const above of ["", "a: 1\n", "a: |\n  Text\n  # Its own\n"]) {
          for (const below of ["", "x: 1\n", "# Next\nx: 1\n", "  # Next\nx: |\n  # Its own\n"]) {
            // A comment indented as a text's lines would be more of the text above it.
            if (below.startsWith("  #") && (above.includes("|") || !value.startsWith('"')))
              continue;
            const file = lines(`---\n${above}note: ${value}\n${below}---\nBody\n`);
            expect(edited(file, { kind: "remove-field", name: "note" })).toBe(
              lines(`---\n${above}${below}---\nBody\n`),
            );
            const hint = value.startsWith("| #") ? " # hint" : "";
            expect(edited(file, { kind: "set-field", name: "note", value: "new" })).toBe(
              lines(`---\n${above}note: new${hint}\n${below}---\nBody\n`),
            );
          }
        }
      }
    }
  });

  test("that keeps its last blank lines goes with them, and leaves the comment under them", () => {
    const file = "---\nnote: >+\n  One\n\n\n# Next\n---\n";
    expect(edited(file, { kind: "remove-field", name: "note" })).toBe("---\n# Next\n---\n");
  });

  test("goes whole under `nido:` too, and a key is added after one", () => {
    const page = (inside: string) =>
      `---\nnido:\n  schema: nido.page.v1\n${inside}# Next\nx: 1\n---\n`;
    const note = "  note: |\n    One\n    # Secret plan\n";
    expect(edited(page(note), { kind: "remove-nido", key: "note" })).toBe(page(""));
    expect(edited(page(note), { kind: "set-nido", key: "note", value: "new" })).toBe(
      page("  note: new\n"),
    );
    expect(edited(page(note), { kind: "set-nido", key: "icon", value: "star" })).toBe(
      page(`${note}  icon: star\n`),
    );
  });
});

describe("a field this writer can't find, or write plainly", () => {
  test("isn't said to be removed while it's still there", () => {
    for (const [fields, name] of [
      ["  title: a\n  due: b\n", "due"],
      ["{title: a, due: b}\n", "due"],
      ["&k due: b\n", "due"],
      ["? due\n: b\n", "due"],
      ["1.10: b\n", "1.1"],
    ] as [string, string][]) {
      expect(editFrontmatter(`---\n${fields}---\n`, { kind: "remove-field", name })).toEqual({
        ok: false,
        reason: "changes-more",
      });
    }
    const nido = "---\nnido:\n  schema: nido.page.v1\n  ? icon\n  : star\n---\n";
    expect(editFrontmatter(nido, { kind: "remove-nido", key: "icon" })).toEqual({
      ok: false,
      reason: "changes-more",
    });
  });

  test("named like a number is written in quotes when YAML would change the number", () => {
    for (const [name, written] of [
      ["1.10", '"1.10"'],
      ["007", '"007"'],
      ["1e3", '"1e3"'],
      ["2026", "2026"],
      ["true", "true"],
    ] as [string, string][]) {
      expect(edited("---\na: 1\n---\n", { kind: "set-field", name, value: "x" })).toBe(
        `---\na: 1\n${written}: x\n---\n`,
      );
    }
  });

  test("with no value yet keeps the comment on its line", () => {
    expect(
      edited("---\ndue: # YYYY-MM-DD\nx: 1\n---\n", {
        kind: "set-field",
        name: "due",
        value: { date: "2027-01-15" },
      }),
    ).toBe("---\ndue: 2027-01-15 # YYYY-MM-DD\nx: 1\n---\n");
  });

  test("shares a value with another without an anchor in the file", () => {
    const choices = [{ name: "Open" }];
    const text = edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
      kind: "set-nido",
      key: "fields",
      value: { a: { choices }, b: { choices } },
    });
    expect(text).not.toMatch(/[&*]ref/u);
    expect(text.split("name: Open")).toHaveLength(3);
  });
});
