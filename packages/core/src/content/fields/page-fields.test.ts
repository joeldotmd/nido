import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection } from "./collection.js";
import { readPageFields } from "./page-fields.js";

const page = (text: string) => parseFrontmatter(text);

// The Collection's fields from the plan's format, `Tasks/page.md`.
const TASKS = readCollection(
  page(`---
nido:
  schema: nido.page.v1
  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: In progress, group: in-progress, color: blue}
          - {name: Done, group: done, color: green}
      priority:
        type: single-choice
        choices: [{name: Low}, {name: Medium}, {name: High, color: red}]
      tags:
        type: multi-choice
        choices: [{name: login}, {name: web}]
      areas:
        type: multi-choice
        choices: [{name: accounts}]
      start: {type: date}
      due: {type: date, show: always}
---
`),
);

// An item in it, `Tasks/fix-login.md`.
const FIX_LOGIN = `---
title: Fix login
status: In progress
priority: High
tags: [login, web]
areas: [accounts]
due: 2027-01-15
nido:
  schema: nido.page.v1
  id: 0194f1a2-7c3e-7d40-9b1a-5e2c8f6a1d03
---
# Fix login
`;

// A page in no Collection, with its own fields.
const LISBON = `---
title: Trip to Lisbon
budget: 1200
booked: true
nido:
  schema: nido.page.v1
  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18
  fields:
    budget: {type: number}
    booked: {type: checkbox}
---
# Trip to Lisbon
`;

const shown = (read: ReturnType<typeof readPageFields>) =>
  read.fields.map((field) => [field.name, field.value]);

describe("an item's fields", () => {
  test("take their types from the Collection, in its order, with empty ones listed", () => {
    const read = readPageFields(page(FIX_LOGIN), TASKS);
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["status", { kind: "choice", choice: "In progress" }],
      ["priority", { kind: "choice", choice: "High" }],
      ["tags", { kind: "choices", choices: ["login", "web"] }],
      ["areas", { kind: "choices", choices: ["accounts"] }],
      ["start", { kind: "empty" }],
      ["due", { kind: "date", date: "2027-01-15" }],
    ]);
    expect(read.fields[5]?.definition?.show).toBe("always");
  });

  test("a value that doesn't fit its type is kept as written, with an issue", () => {
    const read = readPageFields(
      page(
        "---\nstatus: Blocked\npriority: [High]\ntags: login\nareas: [accounts, billing]\nstart: 2027-02-30\ndue: next week\n---\n",
      ),
      TASKS,
    );
    expect(shown(read)).toEqual([
      ["status", { kind: "choice", choice: "Blocked" }],
      ["priority", { kind: "written", written: ["High"] }],
      ["tags", { kind: "choices", choices: ["login"] }],
      ["areas", { kind: "choices", choices: ["accounts", "billing"] }],
      ["start", { kind: "written", written: "2027-02-30" }],
      ["due", { kind: "written", written: "next week" }],
    ]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`status` has Blocked, which isn't one of its statuses yet.",
      "`priority` isn't one choice, such as Low.",
      "`areas` has billing, which isn't one of its choices yet.",
      "`start` isn't a date, such as 2027-01-15.",
      "`due` isn't a date, such as 2027-01-15.",
    ]);
  });

  test("a value that isn't listed yet reads as a choice, and one alone reads as a list of one", () => {
    const read = readPageFields(
      page("---\nstatus: Waiting\ntags: web, login\nareas: [accounts, accounts]\n---\n"),
      TASKS,
    );
    expect(shown(read).slice(0, 4)).toEqual([
      ["status", { kind: "choice", choice: "Waiting" }],
      ["priority", { kind: "empty" }],
      ["tags", { kind: "choices", choices: ["web, login"] }],
      ["areas", { kind: "choices", choices: ["accounts"] }],
    ]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`status` has Waiting, which isn't one of its statuses yet.",
      "`tags` has web, login, which isn't one of its choices yet.",
    ]);
    const two = readPageFields(page("---\ntags: [mobile, login, ios]\n---\n"), TASKS);
    expect(two.issues.map((issue) => issue.message)).toEqual([
      "`tags` has mobile and ios, which aren't among its choices yet.",
    ]);
  });

  test("a list item that isn't a word is kept as written, with an issue", () => {
    const read = readPageFields(
      page("---\ntags: [login, {a: 1}]\nareas: [accounts, '']\n---\n"),
      TASKS,
    );
    expect(shown(read).slice(2, 4)).toEqual([
      ["tags", { kind: "written", written: ["login", { a: 1 }] }],
      ["areas", { kind: "written", written: ["accounts", ""] }],
    ]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`tags` has an item that isn't a word.",
      "`areas` has an item that isn't a word.",
    ]);
  });

  test("a map alone in a multi choice field is kept as written, with an issue", () => {
    const read = readPageFields(page("---\ntags: {a: 1}\n---\n"), TASKS);
    expect(shown(read)[2]).toEqual(["tags", { kind: "written", written: { a: 1 } }]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`tags` has an item that isn't a word.",
    ]);
  });

  test("a field the Collection doesn't define takes the item's own type, else shows as written", () => {
    const read = readPageFields(
      page(
        "---\ntitle: Fix login\nstatus: Done\nestimate: 3\nowner: Sam\nnido:\n  schema: nido.page.v1\n  fields:\n    estimate: {type: number}\n    status: {type: text}\n---\n",
      ),
      TASKS,
    );
    expect(read.issues).toEqual([]);
    expect(read.fields.map((field) => [field.name, field.definition?.type ?? null])).toEqual([
      ["status", "status"],
      ["priority", "single-choice"],
      ["tags", "multi-choice"],
      ["areas", "multi-choice"],
      ["start", "date"],
      ["due", "date"],
      ["estimate", "number"],
      ["owner", null],
    ]);
    expect(read.fields[0]?.value).toEqual({ kind: "choice", choice: "Done" });
    expect(read.fields[6]?.value).toEqual({ kind: "number", number: 3 });
    expect(read.fields[7]?.value).toEqual({ kind: "written", written: "Sam" });
  });
});

describe("a page in no Collection", () => {
  test("defines its own fields, and its values are at the top level", () => {
    const read = readPageFields(page(LISBON), null);
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["budget", { kind: "number", number: 1200 }],
      ["booked", { kind: "checkbox", checked: true }],
    ]);
  });

  test("a field with no type shows as written; the title and `nido` aren't fields", () => {
    const read = readPageFields(
      page("---\ntitle: Notes\nstatus: draft\ntags: [a, b]\ncount: 2\nwhen:\n---\n"),
      null,
    );
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["status", { kind: "written", written: "draft" }],
      ["tags", { kind: "written", written: ["a", "b"] }],
      ["count", { kind: "written", written: 2 }],
      ["when", { kind: "empty" }],
    ]);
  });

  test("each type reads its own values, and an empty one is empty", () => {
    const read = readPageFields(
      page(
        [
          "---",
          "note: Pack light",
          "code: 42",
          "cost: 12.5",
          "done: false",
          "day: 2027-01-15",
          "site: https://example.com/trip",
          "mood: calm",
          "labels: []",
          "blank: ''",
          "nido:",
          "  schema: nido.page.v1",
          "  fields:",
          "    note: {type: text}",
          "    code: {type: text}",
          "    cost: {type: number}",
          "    done: {type: checkbox}",
          "    day: {type: date}",
          "    site: {type: url}",
          "    mood: {type: single-choice, choices: [{name: calm}]}",
          "    labels: {type: multi-choice, choices: [{name: x}]}",
          "    blank: {type: number}",
          "---",
        ].join("\n"),
      ),
      null,
    );
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["note", { kind: "text", text: "Pack light" }],
      ["code", { kind: "text", text: "42" }],
      ["cost", { kind: "number", number: 12.5 }],
      ["done", { kind: "checkbox", checked: false }],
      ["day", { kind: "date", date: "2027-01-15" }],
      ["site", { kind: "url", url: "https://example.com/trip" }],
      ["mood", { kind: "choice", choice: "calm" }],
      ["labels", { kind: "empty" }],
      ["blank", { kind: "empty" }],
    ]);
  });

  test("values that don't fit a number, checkbox, URL or text field", () => {
    const read = readPageFields(
      page(
        "---\ncost: twelve\ndone: yes\nsite: not a link\nnote: [a]\nlink: javascript:alert(1)\ndrive: C:\\Users\\x\nnido:\n  schema: nido.page.v1\n  fields:\n    cost: {type: number}\n    done: {type: checkbox}\n    site: {type: url}\n    note: {type: text}\n    link: {type: url}\n    drive: {type: url}\n---\n",
      ),
      null,
    );
    expect(read.fields.every((field) => field.value.kind === "written")).toBe(true);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`cost` isn't a number.",
      "`done` isn't `true` or `false`.",
      "`site` isn't a web address or another link.",
      "`note` isn't text.",
      "`link` isn't a web address or another link.",
      "`drive` isn't a web address or another link.",
    ]);
  });

  test("a value keeps its spelling in the file, as text or a choice", () => {
    const read = readPageFields(
      page(
        [
          "---",
          "code: 007",
          "version: 1.10 # the second release",
          "quoted: '1.10'",
          "flag: True",
          "level: 1.0",
          "nido:",
          "  schema: nido.page.v1",
          "  fields:",
          "    code: {type: text}",
          "    version: {type: text}",
          "    quoted: {type: text}",
          "    flag: {type: text}",
          "    level: {type: single-choice, choices: [{name: '1.0'}]}",
          "---",
        ].join("\n"),
      ),
      null,
    );
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["code", { kind: "text", text: "007" }],
      ["version", { kind: "text", text: "1.10" }],
      ["quoted", { kind: "text", text: "1.10" }],
      ["flag", { kind: "text", text: "True" }],
      ["level", { kind: "choice", choice: "1.0" }],
    ]);
  });

  test("a value keeps its spelling with an anchor, an alias, a quoted key or in a list", () => {
    const read = readPageFields(
      page(
        [
          "---",
          "a: &x 1.10",
          "b: *x",
          '"code": 007',
          "version: 1.10",
          "tags: [1.10, 007, -0.50, 'is 1.0', *x]",
          "size: 0x1F # 31",
          "nido:",
          "  schema: nido.page.v1",
          "  fields:",
          "    a: {type: text}",
          "    b: {type: text}",
          "    code: {type: text}",
          "    version: {type: single-choice, choices: [{name: 1.10}, {name: 2.0}]}",
          "    tags: {type: multi-choice, choices: [{name: '1.10'}, {name: 007}, {name: -0.50}, {name: is 1.0}]}",
          "    size: {type: number}",
          "---",
        ].join("\n"),
      ),
      null,
    );
    expect(read.issues).toEqual([]);
    expect(shown(read)).toEqual([
      ["a", { kind: "text", text: "1.10" }],
      ["b", { kind: "text", text: "1.10" }],
      ["code", { kind: "text", text: "007" }],
      ["version", { kind: "choice", choice: "1.10" }],
      ["tags", { kind: "choices", choices: ["1.10", "007", "-0.50", "is 1.0"] }],
      ["size", { kind: "number", number: 31 }],
    ]);
  });

  test("a map with a `toString` key is kept as written, with an issue", () => {
    const read = readPageFields(
      page(
        "---\ndue: {toString: 1}\nnido:\n  schema: nido.page.v1\n  fields:\n    due: {type: date}\n---\n",
      ),
      null,
    );
    expect(shown(read)).toEqual([["due", { kind: "written", written: { toString: 1 } }]]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "`due` isn't a date, such as 2027-01-15.",
    ]);
  });

  test("a page's `fields` that aren't fields by name have an issue", () => {
    const read = readPageFields(
      page("---\nnido:\n  schema: nido.page.v1\n  fields: 3\n---\n"),
      null,
    );
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "The page's `fields` aren't a list of fields by name.",
    ]);
  });

  test("a field named like a member every object has is a field like any other", () => {
    const fields = "nido:\n  schema: nido.page.v1\n  fields:\n    constructor: {type: text}\n";
    const set = readPageFields(page(`---\nconstructor: Sam\n${fields}---\n`), null);
    expect(set.issues).toEqual([]);
    expect(shown(set)).toEqual([["constructor", { kind: "text", text: "Sam" }]]);
    const unset = readPageFields(page(`---\n${fields}---\n`), null);
    expect(unset.issues).toEqual([]);
    expect(shown(unset)).toEqual([["constructor", { kind: "empty" }]]);
  });

  test("a `nido:` block with a schema Nido doesn't know has its fields left unread", () => {
    const read = readPageFields(
      page(
        "---\nsize: 3\nnido:\n  schema: nido.page.v2\n  fields:\n    size: {type: number}\n---\n",
      ),
      null,
    );
    expect(shown(read)).toEqual([["size", { kind: "written", written: 3 }]]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "The page's `nido:` block isn't `schema: nido.page.v1`, so its fields aren't read.",
    ]);
  });

  test("its own definitions' issues are listed with its values'", () => {
    const read = readPageFields(
      page("---\nsize: 3\nnido:\n  schema: nido.page.v1\n  fields:\n    size: {type: big}\n---\n"),
      null,
    );
    expect(shown(read)).toEqual([["size", { kind: "written", written: 3 }]]);
    expect(read.issues.map((issue) => issue.message)).toEqual([
      "The field `size` has the type `big`, which Nido can't read yet.",
    ]);
  });

  test("frontmatter that isn't fields has none", () => {
    expect(readPageFields(page("---\nhello\n---\n"), null)).toEqual({ fields: [], issues: [] });
    expect(readPageFields(page("# No frontmatter\n"), null)).toEqual({ fields: [], issues: [] });
  });
});
