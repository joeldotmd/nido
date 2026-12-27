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
    for (const time of ["2027-01-15T14:30:00", "2027-01-15T14:30:00Z", "2027-01-15 14:30"]) {
      expect(written({ kind: "set-field", name: "starts", value: { date: time } })).toBe(
        `starts: ${time}`,
      );
    }
    expect(
      edited("---\n---\n", { kind: "set-field", name: "due", value: { date: "2027-02-30" } }),
    ).toBe("refused: value");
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
        path: ["fields"],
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
    expect(edited(ITEM, { kind: "set-nido", path: ["collection"], value: {} })).toBe(
      replaced(
        ITEM,
        "    estimate: {type: number}\n",
        "    estimate: {type: number}\n  collection: {}\n",
      ),
    );
    expect(edited(ITEM, { kind: "remove-nido", path: ["fields"] })).toBe(
      replaced(ITEM, "  fields:\n    estimate: {type: number}\n", ""),
    );
  });

  test("quotes a choice's name that YAML would read as a number or true or false", () => {
    const text = edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
      kind: "set-nido",
      path: ["fields"],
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

describe("a key deeper under `nido:`", () => {
  const PAGE = [
    "---",
    "budget: 1200 # euros",
    "nido:",
    "  schema: nido.page.v1",
    "  fields:",
    "    # money",
    "    budget: {type: number}   # kept",
    "    booked:",
    "      type: checkbox",
    "---",
    "Text",
    "",
  ].join("\n");

  test("adds an entry in one-line style, and the mapping above it when there is none", () => {
    expect(
      edited(PAGE, { kind: "set-nido", path: ["fields", "due"], value: { type: "date" } }),
    ).toBe(
      replaced(PAGE, "      type: checkbox\n", "      type: checkbox\n    due: {type: date}\n"),
    );
    const bare = "---\nnido:\n  schema: nido.page.v1\n---\n";
    expect(
      edited(bare, { kind: "set-nido", path: ["fields", "due"], value: { type: "date" } }),
    ).toBe("---\nnido:\n  schema: nido.page.v1\n  fields:\n    due: {type: date}\n---\n");
  });

  test("changes one key of an entry, in the entry's own style", () => {
    expect(
      edited(PAGE, { kind: "set-nido", path: ["fields", "budget", "show"], value: "always" }),
    ).toBe(
      replaced(
        PAGE,
        "budget: {type: number}   # kept",
        "budget: {type: number, show: always}   # kept",
      ),
    );
    expect(
      edited(PAGE, { kind: "set-nido", path: ["fields", "booked", "type"], value: "text" }),
    ).toBe(replaced(PAGE, "      type: checkbox", "      type: text"));
  });

  test("removes an entry, and leaves `{}` when it was the last", () => {
    const one = edited(PAGE, { kind: "remove-nido", path: ["fields", "booked"] });
    expect(one).toBe(replaced(PAGE, "    booked:\n      type: checkbox\n", ""));
    expect(edited(one, { kind: "remove-nido", path: ["fields", "budget"] })).toBe(
      replaced(
        PAGE,
        "  fields:\n    # money\n    budget: {type: number}   # kept\n    booked:\n      type: checkbox\n",
        "  fields: {}\n",
      ),
    );
  });

  test("renames a key in its place, its value and comment kept, and a top-level field too", () => {
    expect(edited(PAGE, { kind: "rename-nido", path: ["fields", "budget"], to: "cost" })).toBe(
      replaced(PAGE, "    budget: {type: number}", "    cost: {type: number}"),
    );
    expect(edited(PAGE, { kind: "rename-field", name: "budget", to: "cost" })).toBe(
      replaced(PAGE, "budget: 1200 # euros", "cost: 1200 # euros"),
    );
    expect(edited(PAGE, { kind: "rename-field", name: "budget", to: "Total cost" })).toBe(
      replaced(PAGE, "budget: 1200", "Total cost: 1200"),
    );
  });

  test("refuses a rename to a name that is taken", () => {
    expect(edited(PAGE, { kind: "rename-nido", path: ["fields", "budget"], to: "booked" })).toBe(
      "refused: name-taken",
    );
    expect(edited("---\na: 1\nb: 2\n---\n", { kind: "rename-field", name: "a", to: "b" })).toBe(
      "refused: name-taken",
    );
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
    expect(edited(text, { kind: "set-nido", path: ["views"], value: [] })).toBe(text);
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
        path: ["fields"],
        value: {},
      }),
    ).toBe('---\n"nido":\n  schema: nido.page.v1\n  fields: {}\n---\n');
    expect(edited("---\nnido:\n---\n", { kind: "set-nido", path: ["fields"], value: {} })).toBe(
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
      expect(edited(text, { kind: "set-nido", path: ["fields"], value: {} })).toBe(
        "refused: no-nido-block",
      );
      expect(edited(text, { kind: "remove-nido", path: ["fields"] })).toBe(text);
    }
  });

  test("of a `nido:` block written on one line, or under a schema Nido doesn't know", () => {
    const inline = "---\nnido: {schema: nido.page.v1}\n---\n";
    expect(edited(inline, { kind: "set-nido", path: ["fields"], value: {} })).toBe(
      "refused: nido-on-one-line",
    );
    const newer = "---\nnido:\n  schema: nido.page.v2\n---\n";
    expect(edited(newer, { kind: "set-nido", path: ["fields"], value: {} })).toBe(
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
        path: ["c"],
        value: { a: () => 1 },
      }),
    ).toBe("refused: value");
    expect(
      edited("---\nnido:\n  schema: nido.page.v1\n---\n", {
        kind: "set-nido",
        path: ["c"],
        value: undefined,
      }),
    ).toBe("refused: value");
  });

  test("of Nido's own block, its schema or its ID, which their own writers keep", () => {
    const edits: FrontmatterEdit[] = [
      { kind: "set-field", name: "nido", value: "x" },
      { kind: "remove-field", name: "nido" },
      { kind: "set-nido", path: ["schema"], value: "nido.page.v9" },
      { kind: "set-nido", path: ["id"], value: "x" },
      { kind: "remove-nido", path: ["schema"] },
      { kind: "remove-nido", path: ["id"] },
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

// A Collection's views, a list of settings, with a comment inside one and a list at its own indent.
const TASKS = `---
title: Tasks
nido:
  schema: nido.page.v1
  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55
  collection:
    fields:
      due: {type: date}
    views:
      - name: This week
        layout: list
        # due soon first
        sort: [{field: due, order: ascending}]
      - name: Board
        layout: board

      - {name: All, layout: table}
---
`;

const VIEWS = ["collection", "views"];

describe("a list under `nido:`", () => {
  test("changes one key of an item, every other item's lines kept", () => {
    expect(edited(TASKS, { kind: "set-nido", path: [...VIEWS, 1, "layout"], value: "table" })).toBe(
      replaced(TASKS, "        layout: board\n", "        layout: table\n"),
    );
    expect(edited(TASKS, { kind: "set-nido", path: [...VIEWS, 0, "name"], value: "Soon" })).toBe(
      replaced(TASKS, "      - name: This week\n", "      - name: Soon\n"),
    );
    expect(edited(TASKS, { kind: "set-nido", path: [...VIEWS, 1, "show"], value: ["due"] })).toBe(
      replaced(TASKS, "        layout: board\n", "        layout: board\n        show: [due]\n"),
    );
  });

  test("removes a key of an item, the first on the item's line too", () => {
    expect(edited(TASKS, { kind: "remove-nido", path: [...VIEWS, 0, "sort"] })).toBe(
      replaced(TASKS, "        sort: [{field: due, order: ascending}]\n", ""),
    );
    expect(edited(TASKS, { kind: "remove-nido", path: [...VIEWS, 1, "name"] })).toBe(
      replaced(TASKS, "      - name: Board\n        layout: board\n", "      - layout: board\n"),
    );
  });

  test("writes an item written on one line again, on one line", () => {
    expect(edited(TASKS, { kind: "set-nido", path: [...VIEWS, 2, "group"], value: "due" })).toBe(
      replaced(
        TASKS,
        "      - {name: All, layout: table}\n",
        "      - {name: All, layout: table, group: due}\n",
      ),
    );
  });

  test("adds an item at the end, and the list and the keys above it when there are none", () => {
    expect(
      edited(TASKS, {
        kind: "add-nido-item",
        path: VIEWS,
        value: { name: "Later", layout: "list", show: ["due"] },
      }),
    ).toBe(
      replaced(
        TASKS,
        "      - {name: All, layout: table}\n",
        "      - {name: All, layout: table}\n      - name: Later\n        layout: list\n        show: [due]\n",
      ),
    );
    const plain = TASKS.replace(/  collection:[^]*(?=---\n$)/u, "");
    expect(
      edited(plain, {
        kind: "add-nido-item",
        path: VIEWS,
        value: { name: "All", layout: "table" },
      }),
    ).toBe(
      replaced(
        plain,
        "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55\n",
        "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55\n  collection:\n    views:\n      - name: All\n        layout: table\n",
      ),
    );
  });

  test("adds to a list written on one line inside its brackets", () => {
    const empty = TASKS.replace(/    views:[^]*(?=---\n$)/u, "    views: [] # none yet\n");
    expect(
      edited(empty, {
        kind: "add-nido-item",
        path: VIEWS,
        value: { name: "All", layout: "table" },
      }),
    ).toBe(
      replaced(
        empty,
        "    views: [] # none yet\n",
        "    views: [{name: All, layout: table}] # none yet\n",
      ),
    );
  });

  test("removes an item with its lines, and leaves `[]` when it was the last", () => {
    expect(edited(TASKS, { kind: "remove-nido", path: [...VIEWS, 1] })).toBe(
      replaced(TASKS, "      - name: Board\n        layout: board\n", ""),
    );
    const one = TASKS.replace(/      - name: Board[^]*(?=---\n$)/u, "").replace(
      /      - name: This week[^]*(?=---\n$)/u,
      "      - name: All\n        layout: table\n",
    );
    expect(edited(one, { kind: "remove-nido", path: [...VIEWS, 0] })).toBe(
      replaced(one, "    views:\n      - name: All\n        layout: table\n", "    views: []\n"),
    );
    expect(edited(TASKS, { kind: "remove-nido", path: [...VIEWS, 5] })).toBe(TASKS);
  });

  test("puts the items in a new order, each with its lines", () => {
    expect(edited(TASKS, { kind: "order-nido-items", path: VIEWS, order: [2, 0, 1] })).toBe(
      replaced(
        TASKS,
        [
          "      - name: This week",
          "        layout: list",
          "        # due soon first",
          "        sort: [{field: due, order: ascending}]",
          "      - name: Board",
          "        layout: board",
          "",
          "      - {name: All, layout: table}",
          "",
        ].join("\n"),
        [
          "      - {name: All, layout: table}",
          "      - name: This week",
          "        layout: list",
          "        # due soon first",
          "        sort: [{field: due, order: ascending}]",
          "      - name: Board",
          "        layout: board",
          "",
          "",
        ].join("\n"),
      ),
    );
    expect(edited(TASKS, { kind: "order-nido-items", path: VIEWS, order: [0, 1, 2] })).toBe(TASKS);
  });

  test("refuses an order that isn't each item once, and an item that isn't there", () => {
    for (const order of [
      [0, 1],
      [0, 1, 1],
      [0, 1, 3],
    ]) {
      expect(edited(TASKS, { kind: "order-nido-items", path: VIEWS, order })).toBe(
        "refused: value",
      );
    }
    expect(edited(TASKS, { kind: "set-nido", path: [...VIEWS, 3, "layout"], value: "list" })).toBe(
      "refused: value",
    );
    expect(
      edited(TASKS, { kind: "set-nido", path: ["collection", "fields", 0], value: "list" }),
    ).toBe("refused: value");
  });

  test("keeps CRLF line endings", () => {
    const crlf = TASKS.replaceAll("\n", "\r\n");
    expect(edited(crlf, { kind: "set-nido", path: [...VIEWS, 1, "layout"], value: "table" })).toBe(
      crlf.replace("layout: board\r\n", "layout: table\r\n"),
    );
    expect(edited(crlf, { kind: "order-nido-items", path: VIEWS, order: [1, 0, 2] })).toBe(
      crlf.replace(
        "      - name: This week\r\n        layout: list\r\n        # due soon first\r\n        sort: [{field: due, order: ascending}]\r\n      - name: Board\r\n        layout: board\r\n\r\n",
        "      - name: Board\r\n        layout: board\r\n\r\n      - name: This week\r\n        layout: list\r\n        # due soon first\r\n        sort: [{field: due, order: ascending}]\r\n",
      ),
    );
  });
});

describe("a comment after a value written on one line", () => {
  test("stays when the value is written again", () => {
    const flat = TASKS.replace(
      "      - {name: All, layout: table}\n",
      "      - {name: All, layout: table} # one line\n",
    );
    expect(edited(flat, { kind: "set-nido", path: [...VIEWS, 2, "layout"], value: "list" })).toBe(
      replaced(
        flat,
        "      - {name: All, layout: table} # one line\n",
        "      - {name: All, layout: list} # one line\n",
      ),
    );
    const due = TASKS.replace("      due: {type: date}\n", "      due: {type: date} # how soon\n");
    expect(
      edited(due, {
        kind: "set-nido",
        path: ["collection", "fields", "due", "show"],
        value: "always",
      }),
    ).toBe(
      replaced(
        due,
        "      due: {type: date} # how soon\n",
        "      due: {type: date, show: always} # how soon\n",
      ),
    );
    expect(
      edited(due, {
        kind: "set-nido",
        path: ["collection", "fields", "due"],
        value: { type: "text" },
      }),
    ).toBe(
      replaced(due, "      due: {type: date} # how soon\n", "      due: {type: text} # how soon\n"),
    );
  });

  test("stays when an item of a list on that line changes", () => {
    const flow = TASKS.replace(
      /    views:[^]*(?=---\n$)/u,
      "    views: [{name: Board, layout: board}, {name: All, layout: table}] # flow\n",
    );
    expect(edited(flow, { kind: "set-nido", path: [...VIEWS, 1, "layout"], value: "list" })).toBe(
      replaced(
        flow,
        "    views: [{name: Board, layout: board}, {name: All, layout: table}] # flow\n",
        "    views: [{name: Board, layout: board}, {name: All, layout: list}] # flow\n",
      ),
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
            // An indented comment is about the field above it, so it goes with it.
            const left = below.replace(/^ +#.*\n/u, "");
            expect(edited(file, { kind: "remove-field", name: "note" })).toBe(
              lines(`---\n${above}${left}---\nBody\n`),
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

  test("goes whole when the frontmatter ends with an empty text of spaces only", () => {
    const plan = "plan: |\n  Call them\n  # Secret plan\n";
    for (const last of [
      "note: |\n  \n",
      "note: >\n \n",
      "note: |-\n   \n",
      "note: |+\n  \n  \n",
      "notes:\n  - |\n    \n",
      "nido:\n  schema: nido.page.v1\n  note: |\n    \n",
    ]) {
      const file = (inside: string) => `---\ntitle: a\n${inside}# Next\ndue: 1\n${last}---\nBody\n`;
      expect(edited(file(plan), { kind: "remove-field", name: "plan" })).toBe(file(""));
      expect(edited(file(plan), { kind: "set-field", name: "plan", value: "new" })).toBe(
        file("plan: new\n"),
      );
    }
  });

  test("goes whole under `nido:` too, and a key is added after one", () => {
    const page = (inside: string) =>
      `---\nnido:\n  schema: nido.page.v1\n${inside}# Next\nx: 1\n---\n`;
    const note = "  note: |\n    One\n    # Secret plan\n";
    expect(edited(page(note), { kind: "remove-nido", path: ["note"] })).toBe(page(""));
    expect(edited(page(note), { kind: "set-nido", path: ["note"], value: "new" })).toBe(
      page("  note: new\n"),
    );
    expect(edited(page(note), { kind: "set-nido", path: ["icon"], value: "star" })).toBe(
      page(`${note}  icon: star\n`),
    );
  });

  test("goes whole deeper under `nido:`, in a mapping and in a list's item", () => {
    const page = (inside: string) =>
      `---\nnido:\n  schema: nido.page.v1\n  collection:\n${inside}x: 1\n---\n`;
    const views = (first: string, second = "") =>
      page(`    views:\n      - name: A\n${first}      # Second\n${second}      - name: B\n`);
    const text = "        note: |\n          One\n          # Secret plan\n";
    const inFirst = ["collection", "views", 0, "note"];
    expect(edited(views(text), { kind: "remove-nido", path: inFirst })).toBe(views(""));
    expect(edited(views(text), { kind: "set-nido", path: inFirst, value: "new" })).toBe(
      views("        note: new\n"),
    );
    expect(edited(views(text), { kind: "remove-nido", path: ["collection", "views", 0] })).toBe(
      page("    views:\n      # Second\n      - name: B\n"),
    );
    const last = (inside: string) => page(`    views:\n      - name: A\n${inside}`);
    expect(
      edited(last(text), {
        kind: "add-nido-item",
        path: ["collection", "views"],
        value: { name: "B" },
      }),
    ).toBe(last(`${text}      - name: B\n`));
    const fields = (inside: string) => page(`    a: 1\n${inside}    b: 2\n`);
    const note = "    note: 'One\n      # Secret plan'\n";
    expect(edited(fields(note), { kind: "remove-nido", path: ["collection", "note"] })).toBe(
      fields(""),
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
    expect(editFrontmatter(nido, { kind: "remove-nido", path: ["icon"] })).toEqual({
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
      path: ["fields"],
      value: { a: { choices }, b: { choices } },
    });
    expect(text).not.toMatch(/[&*]ref/u);
    expect(text.split("name: Open")).toHaveLength(3);
  });
});

describe("a value written on one line, or between brackets over several", () => {
  const page = (inside: string) => `---\nnido:\n  schema: nido.page.v1\n${inside}---\nBody\n`;
  const CHOICES = ["fields", "version", "choices"];
  const add = (value: unknown, path = CHOICES): FrontmatterEdit => ({
    kind: "add-nido-item",
    path,
    value,
  });

  test("takes a new item without rewriting the others, wherever the brackets are", () => {
    const list = "[{name: 1.0}, {name: 1.10}, {name: 007}, {name: True}]";
    const longer = list.replace("]", ', {name: "2.0"}]');
    for (const inside of [
      (choices: string) =>
        `  fields: {version: {type: single-choice, choices: ${choices}}} # mine\n`,
      (choices: string) => `  fields:\n    version: {type: single-choice, choices: ${choices}}\n`,
      (choices: string) =>
        `  fields:\n    version:\n      choices: ${choices} # all\n    b: 1.10\n`,
    ]) {
      expect(edited(page(inside(list)), add({ name: "2.0" }))).toBe(
        page(inside(longer.replaceAll('"2.0"', "'2.0'"))),
      );
    }
  });

  test("keeps the comments and lines between its brackets", () => {
    const list = (items: string) =>
      page(`  fields:\n    version:\n      choices: [\n${items}        ]\n    b: 2\n`);
    const first = "        {name: 1.10}, # sign in\n";
    expect(edited(list(`${first}        {name: web} # the site\n`), add({ name: "ios" }))).toBe(
      list(`${first}        {name: web}, # the site\n        {name: ios}\n`),
    );
    expect(edited(list(`${first}        # the end\n`), add({ name: "ios" }))).toBe(
      list(`${first}        # the end\n        {name: ios},\n`),
    );
    const two = `${first}        {name: web} # the site\n`;
    expect(edited(list(two), { kind: "remove-nido", path: [...CHOICES, 0] })).toBe(
      list("        {name: web} # the site\n"),
    );
    expect(
      edited(list(two), { kind: "set-nido", path: [...CHOICES, 1, "color"], value: "red" }),
    ).toBe(list(`${first}        {name: web, color: red} # the site\n`));
    // Putting the items in a new order would leave the comments behind.
    expect(edited(list(two), { kind: "order-nido-items", path: CHOICES, order: [1, 0] })).toBe(
      "refused: value",
    );
  });

  test("changes one key or item, the others as they were spelled", () => {
    const fields = "{version: {type: single-choice, choices: [{name: 1.10}, {name: 'a, b'}]}}";
    const at = (path: (string | number)[]) => ["fields", "version", ...path];
    for (const [edit, from, to] of [
      [{ kind: "set-nido", path: at(["show"]), value: true }, "}]}", "}], show: true}"],
      [{ kind: "set-nido", path: at(["type"]), value: "status" }, "single-choice", "status"],
      [{ kind: "remove-nido", path: at(["type"]) }, "type: single-choice, ", ""],
      [{ kind: "rename-nido", path: ["fields", "version"], to: "a b" }, "version", "a b"],
      [{ kind: "remove-nido", path: at(["choices", 1]) }, ", {name: 'a, b'}", ""],
      [{ kind: "remove-nido", path: at(["choices", 0, "name"]) }, "{name: 1.10}", "{}"],
      [
        { kind: "order-nido-items", path: at(["choices"]), order: [1, 0] },
        "{name: 1.10}, {name: 'a, b'}",
        "{name: 'a, b'}, {name: 1.10}",
      ],
      [
        { kind: "set-nido", path: at(["choices", 0, "color"]), value: "red" },
        "1.10}",
        "1.10, color: red}",
      ],
    ] as [FrontmatterEdit, string, string][]) {
      const text = page(`  fields: ${fields} # mine\n`);
      expect(edited(text, edit)).toBe(replaced(text, from, to));
    }
    const items = page("  views:\n    - {name: 1.10, show: [007]} # all\n    - {name: b}\n");
    expect(
      edited(items, { kind: "add-nido-item", path: ["views", 0, "show"], value: "x, y" }),
    ).toBe(replaced(items, "[007]", "[007, 'x, y']"));
  });

  test("isn't replaced when it's not a list, or not a group of keys, as the edit needs", () => {
    for (const choices of ["login, web", "{login: red}", "7", "''"]) {
      const text = page(`  fields:\n    version: {choices: ${choices}}\n`);
      expect(edited(text, add({ name: "ios" }))).toBe("refused: value");
      const block = page(`  fields:\n    version:\n      choices: ${choices}\n`);
      expect(edited(block, add({ name: "ios" }))).toBe("refused: value");
    }
    const text = page("  fields: later\n");
    expect(edited(text, { kind: "set-nido", path: ["fields", "a"], value: 1 })).toBe(
      "refused: value",
    );
    // No value yet is an empty list.
    for (const [none, one] of [
      ["choices: null", "choices: [{name: ios}]"],
      ["choices: []", "choices: [{name: ios}]"],
      ["choices:", "choices: [{name: ios}]"],
    ] as [string, string][]) {
      const empty = page(`  fields:\n    version: {${none}}\n`);
      expect(edited(empty, add({ name: "ios" }))).toBe(replaced(empty, none, one));
    }
  });

  test("starts from no value written as `~` or `null` on the key's own line", () => {
    for (const none of ["~", "null", "~ # none", "null   # none"]) {
      for (const after of ["", "      show: true\n", "    b: 2\n"]) {
        const list = (value: string) =>
          page(`  fields:\n    version:\n      choices: ${value}\n${after}`);
        const comment = none.slice(none.split(" ")[0]!.length);
        expect(edited(list(none), add({ name: "ios" }))).toBe(list(`[{name: ios}]${comment}`));
      }
      const limits = (value: string) => page(`  limits: ${value}\n`);
      const comment = none.slice(none.split(" ")[0]!.length);
      expect(edited(limits(none), { kind: "set-nido", path: ["limits", "max"], value: 5 })).toBe(
        limits(`{max: 5}${comment}`),
      );
    }
  });

  test("reads names with `#` or `:` inside, quoted keys, and keys alone, as YAML does", () => {
    const text = page(
      '  view: {link: https://a.example/b#c, tag: a#b, "sort by": [x], hidden, last: }\n',
    );
    const set = (key: string, value: unknown): FrontmatterEdit => ({
      kind: "set-nido",
      path: ["view", key],
      value,
    });
    expect(edited(text, set("tag", "new"))).toBe(replaced(text, "a#b", "new"));
    expect(edited(text, set("sort by", 1))).toBe(replaced(text, "[x]", "1"));
    expect(edited(text, set("hidden", true))).toBe(replaced(text, "hidden", "hidden: true"));
    expect(edited(text, set("last", 1))).toBe(replaced(text, "last: }", "last: 1 }"));
    expect(edited(text, set("more", 1))).toBe(replaced(text, "last: }", "last:, more: 1 }"));
    // A key that isn't there is no change.
    expect(edited(text, { kind: "remove-nido", path: ["view", "none"] })).toBe(text);
    expect(edited(text, { kind: "rename-nido", path: ["view", "none"], to: "some" })).toBe(text);
  });

  test("puts a new entry on its own line at the others' indent", () => {
    for (const [before, after] of [
      ["{\n      a: 1\n    }", "{\n      a: 1,\n      b: 2\n    }"],
      ["{ # start\n      a: 1, c: 3\n    }", "{ # start\n      a: 1, c: 3,\n      b: 2\n    }"],
      ["{ # start\n      a: 1, c: 3\n      }", "{ # start\n      a: 1, c: 3,\n      b: 2\n      }"],
      ["{a: 1\n    }", "{a: 1,\n      b: 2\n    }"],
      ["{\n    }", "{\n      b: 2\n    }"],
      ["{\n    # none yet\n    }", "{\n    # none yet\n      b: 2\n    }"],
    ] as [string, string][]) {
      const text = page(`  fields: ${before}\n`);
      expect(edited(text, { kind: "set-nido", path: ["fields", "b"], value: 2 })).toBe(
        replaced(text, before, after),
      );
    }
  });

  test("is refused, with nothing changed, where the edit would move a comment or guess", () => {
    const order: FrontmatterEdit = { kind: "order-nido-items", path: ["views"], order: [1, 0] };
    for (const views of [
      "[\n    # one\n    a,\n    b\n    ]",
      "[\n    a, # one\n    b\n    ]",
      "[\n    a,\n    b # two\n    ]",
      "[\n    a,\n    b\n    # end\n    ]",
    ]) {
      expect(edited(page(`  views: ${views}\n`), order)).toBe("refused: value");
    }
    const pair = page("  views: [name: a, b]\n");
    expect(edited(pair, { kind: "set-nido", path: ["views", 0, "name"], value: "c" })).toBe(
      "refused: value",
    );
    for (const [value, path] of [
      ["{a: later}", ["view", "a", "b"]],
      ["{a: [x]}", ["view", "a", "b"]],
      ["{a: {x: 1}}", ["view", "a", 0]],
    ] as [string, (string | number)[]][]) {
      const text = page(`  view: ${value}\n`);
      expect(edited(text, { kind: "set-nido", path, value: 1 })).toBe("refused: value");
    }
  });
});

describe("a comment below an item or a key, indented deeper, is about it", () => {
  const page = (inside: string) =>
    `---\nnido:\n  schema: nido.page.v1\n  views:\n${inside}  # After\nx: 1\n---\n`;
  const first = "    - name: To do\n      # not started\n";
  const last = "    - name: Done\n      # shipped\n\n      # and closed\n";
  const add = (value: unknown): FrontmatterEdit => ({
    kind: "add-nido-item",
    path: ["views"],
    value,
  });
  const remove = (...path: (string | number)[]): FrontmatterEdit => ({
    kind: "remove-nido",
    path: ["views", ...path],
  });

  test("so a new item goes below it", () => {
    expect(edited(page(first + last), add({ name: "Parked" }))).toBe(
      page(`${first}${last}    - name: Parked\n`),
    );
    const inline = "    - {name: Done}\n      # shipped\n";
    expect(edited(page(inline), add({ name: "Parked" }))).toBe(
      page(`${inline}    - {name: Parked}\n`),
    );
  });

  test("so it goes when the item goes", () => {
    expect(edited(page(first + last), remove(1))).toBe(page(first));
    expect(edited(page(first + last), remove(0))).toBe(page(last));
    expect(edited(page(last), remove(0))).toBe(
      page(last).replace(`views:\n${last}`, "views: []\n"),
    );
  });

  test("so a new key goes below it, and it goes with its key", () => {
    const keys = "    a: 1\n      # about a\n";
    const added = `${keys}    b: 2\n`;
    expect(edited(page(keys), { kind: "set-nido", path: ["views", "b"], value: 2 })).toBe(
      page(added),
    );
    expect(edited(page(added), remove("a"))).toBe(page("    b: 2\n"));
    expect(edited(page(keys), remove("a"))).toBe(
      page(keys).replace(`views:\n${keys}`, "views: {}\n"),
    );
  });

  test("so it goes when a page's own field is cleared, and stays when the field is set", () => {
    for (const eol of ["\n", "\r\n"]) {
      const file = (inside: string) =>
        `---\ntitle: T\n${inside}# About next\nnext: 1.50\n---\nBody\n`.replaceAll("\n", eol);
      for (const value of [" Open", "\n  - a", " |\n  text\n  # text too"]) {
        const field = `status:${value}\n # about status\n\n  # and more\n`;
        expect(edited(file(field), { kind: "remove-field", name: "status" })).toBe(file(""));
        // A comment that isn't indented isn't the field's.
        expect(edited(file(`${field}# Not its\n`), { kind: "remove-field", name: "status" })).toBe(
          file("# Not its\n"),
        );
      }
      const set: FrontmatterEdit = { kind: "set-field", name: "status", value: "Done" };
      expect(edited(file("status: Open\n  # about status\n"), set)).toBe(
        file("status: Done\n  # about status\n"),
      );
    }
    const last = "---\ntitle: T\nstatus: Open\n  # about status\n---\n";
    expect(edited(last, { kind: "remove-field", name: "status" })).toBe("---\ntitle: T\n---\n");
  });
});

describe("putting a list's items in a new order", () => {
  test("moves the comments right above an item with it", () => {
    const page = (inside: string) =>
      `---\nnido:\n  schema: nido.page.v1\n  views:\n${inside}x: 1\n---\n`;
    const open =
      "    # Open\n    # and new\n    - name: To do\n      # its group\n      group: a\n";
    const closed = "    # Closed\n    - name: Done # last\n      # deeper, so of Done\n";
    const more = "    - name: Later\n      # deeper, so of Later\n";
    const after = "  # After the list\n";
    expect(
      edited(page(open + closed + more + after), {
        kind: "order-nido-items",
        path: ["views"],
        order: [2, 1, 0],
      }),
    ).toBe(page(more + closed + open + after));
  });
});

describe("one value set in several places", () => {
  const page = (choices: string, eol = "\n") =>
    `---\ntitle: T\nnido:\n  schema: nido.page.v1\n  fields:\n    mood:\n      choices:${choices}\n      show: always\n---\nBody\n`.replaceAll(
      "\n",
      eol,
    );
  const groups = (...places: number[]): FrontmatterEdit => ({
    kind: "set-nido-each",
    paths: places.map((place) => ["fields", "mood", "choices", place, "group"]),
    value: "to-do",
  });

  test("changes the same text as one edit after another, however the list is written", () => {
    for (const eol of ["\n", "\r\n"]) {
      for (const choices of [
        " [{name: a}, {name: b, group: done}, {name: c}] # on it",
        " [\n        {name: a}, # one\n        {name: b},\n        {name: c, note: x}\n        ]",
        "\n        # First\n        - {name: a} # one\n        - name: b # two\n          group: null\n          # below b\n        -\n          name: c",
        "\n      - name: a\n      - {name: b}\n\n      - name: c\n        note: |\n          # not a comment",
      ]) {
        const text = page(choices, eol);
        const oneByOne = [0, 1, 2].reduce((made, place) => edited(made, groups(place)), text);
        expect(oneByOne.split("group: to-do")).toHaveLength(4);
        expect(edited(text, groups(0, 1, 2))).toBe(oneByOne);
      }
    }
  });

  test("is refused whole when one place can't be set", () => {
    const text = page(" [{name: a}, b]");
    expect(edited(text, groups(0, 1))).toBe("refused: value");
    expect(edited(text, groups(0, 2))).toBe("refused: value");
    expect(edited(text, groups())).toBe(text);
    expect(
      edited(text, { kind: "set-nido-each", paths: [["fields", "x"], ["id"]], value: "y" }),
    ).toBe("refused: nido-owned");
  });
});

describe("spaces that YAML reads as text", () => {
  // A no-break space, an em space, a line separator and a byte order mark: blank to JavaScript.
  const SPACES = ["\u00a0", "\u2003", "\u2028", "\ufeff"];
  const file = (name: string, value = "v") =>
    `---\n${name}: ${value}\nnext: 1\nnido:\n  schema: nido.page.v1\n  fields:\n    ${name}: {type: text}\n    flow: {${name}: ${value}, z: [${value}, b]}\n---\nBody\n`;

  test("stay part of a name or a value at its start, middle and end", () => {
    for (const space of SPACES) {
      for (const name of [`${space}ab`, `a${space}b`, `ab${space}`, `${space}#ab`]) {
        const text = file(name);
        const edits: [FrontmatterEdit, string, string][] = [
          [{ kind: "rename-field", name, to: "x" }, `---\n${name}: v`, "---\nx: v"],
          [{ kind: "remove-field", name }, `---\n${name}: v\n`, "---\n"],
          [{ kind: "set-field", name, value: "w" }, `---\n${name}: v`, `---\n${name}: w`],
          [{ kind: "rename-nido", path: ["fields", name], to: "x" }, `    ${name}: {`, "    x: {"],
          [{ kind: "remove-nido", path: ["fields", name] }, `    ${name}: {type: text}\n`, ""],
          [
            { kind: "set-nido", path: ["fields", "flow", name], value: "w" },
            `{${name}: v`,
            `{${name}: w`,
          ],
        ];
        for (const [edit, from, to] of edits)
          expect(edited(text, edit)).toBe(replaced(text, from, to));
        // The value has the space.
        const valued = file("k", name);
        expect(
          edited(valued, { kind: "set-nido", path: ["fields", "flow", "z", 0], value: "w" }),
        ).toBe(replaced(valued, `[${name},`, "[w,"));
        expect(
          edited(valued, { kind: "set-nido", path: ["fields", "flow", "k"], value: "w" }),
        ).toBe(replaced(valued, `{k: ${name},`, "{k: w,"));
      }
      // A comment goes on past it.
      const noted = `---\nk: | # one${space}two\n  text\nnext: 1\n---\n`;
      expect(edited(noted, { kind: "set-field", name: "k", value: "w" })).toBe(
        `---\nk: w # one${space}two\nnext: 1\n---\n`,
      );
    }
  });

  test("are written at the start of a name and the end of a value", () => {
    // Try full-width, em, thin, Ogham, and nonbreaking spaces, then a byte order mark.
    for (const space of ["\u3000", "\u2003", "\u2009", "\u1680", "\u00a0", "\ufeff"]) {
      const text = "---\nnido:\n  schema: nido.page.v1\n  fields:\n    a: {type: text}\n---\n";
      for (const words of [`${space}東京`, `東${space}京`, `東京${space}`]) {
        const edits: [FrontmatterEdit, Record<string, unknown>][] = [
          [{ kind: "set-field", name: "note", value: words }, { note: words }],
          [{ kind: "set-field", name: words, value: "x" }, { [words]: "x" }],
          [{ kind: "set-field", name: "tags", value: ["a", words] }, { tags: ["a", words] }],
          [{ kind: "set-nido", path: ["fields", words], value: { type: "date" } }, {}],
          [{ kind: "set-nido", path: ["summary"], value: words }, {}],
          [{ kind: "set-nido", path: [words], value: { a: { b: words } } }, {}],
          [{ kind: "add-nido-item", path: ["items"], value: { [words]: words } }, {}],
        ];
        for (const [edit, top] of edits) {
          const made = edited(text, edit);
          // The writer reads the result back and refuses the edit if a space was lost.
          expect(made).not.toStartWith("refused");
          expect(parseFrontmatter(made).data).toMatchObject(top);
        }
      }
    }
  });
});

describe("one item of a field's list", () => {
  const file = (tags: string) =>
    `---\ntitle: T\ntags:${tags}\nnext: 1.50 # kept\nnido:\n  schema: nido.page.v1\n---\nBody\n`;
  const set = (at: number, value: string, name = "tags"): FrontmatterEdit => ({
    kind: "set-field-item",
    name,
    at,
    value,
  });
  const remove = (at: number, name = "tags"): FrontmatterEdit => ({
    kind: "remove-field-item",
    name,
    at,
  });

  test("is set or removed in place, the others spelled as they were", () => {
    for (const eol of ["\n", "\r\n"]) {
      const cases: [string, string | null, string | null][] = [
        [" [1.10, web, 'a b'] # c", " [1.10, 'x, y', 'a b'] # c", " [1.10, 'a b'] # c"],
        ["\n  - 1.10\n  - web # w\n  - b", "\n  - 1.10\n  - x, y # w\n  - b", "\n  - 1.10\n  - b"],
        [
          "\n- 007\n# on web\n- 'web'\n- b",
          "\n- 007\n# on web\n- x, y\n- b",
          "\n- 007\n# on web\n- b",
        ],
        ["\n  [\n  1.10, # one\n  web, # w\n  b\n  ]", null, null],
      ];
      for (const [before, changed, removed] of cases) {
        const text = file(before).replaceAll("\n", eol);
        const want = (tags: string | null) =>
          tags === null ? "refused: value" : file(tags).replaceAll("\n", eol);
        expect(edited(text, set(1, "x, y")).replace('"x, y"', "'x, y'")).toBe(want(changed));
        expect(edited(text, remove(1))).toBe(want(removed));
      }
    }
  });

  test("is refused where there is none, and never touches Nido's own block", () => {
    expect(edited(file(" [a]"), set(1, "b"))).toBe("refused: value");
    expect(edited(file(" a"), set(0, "b"))).toBe("refused: value");
    expect(edited(file(" [a]"), set(0, "b", "none"))).toBe("refused: value");
    expect(edited(file(" [a]"), set(0, "b", "nido"))).toBe("refused: nido-owned");
    expect(edited(file(" [a]"), remove(1))).toBe(file(" [a]"));
    // A page without a `nido:` block has fields too.
    expect(edited("---\ntags: [a, b]\n---\n", remove(0))).toBe("---\ntags: [b]\n---\n");
    expect(edited("---\ntags: [a, b]\n---\n", set(0, "c"))).toBe("---\ntags: [c, b]\n---\n");
    // Tags are still editable when Nido doesn't recognize the schema in `nido:`.
    const other = "---\ntags: [a, b]\nnido:\n  schema: other\n---\n";
    expect(edited(other, set(0, "c"))).toBe(other.replace("[a, b]", "[c, b]"));
  });
});
