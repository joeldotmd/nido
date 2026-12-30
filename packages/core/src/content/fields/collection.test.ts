import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection } from "./collection.js";
import { viewNameProblem, type FilterCondition } from "./collection-views.js";

// The Collection's own page from the plan's format, `Tasks/page.md`.
const TASKS = `---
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
        choices:
          - {name: Low}
          - {name: Medium}
          - {name: High, color: red}
      tags:
        type: multi-choice
        choices:
          - {name: login}
          - {name: web}
      areas:
        type: multi-choice
        choices:
          - {name: accounts}
      start: {type: date}
      due: {type: date, show: always}
    views:
      - name: This week
        layout: list
        filter:
          all:
            - {field: due, is: this-week}
            - {field: status, not-in-group: done}
        sort: [{field: due, order: ascending}]
        show: [status, priority, due]
      - name: Board
        layout: board
        group: status
        show: [priority, due]
      - name: All
        layout: table
        sort: [{field: due, order: ascending}]
        show: [status, priority, tags, areas, start, due]
---
# Tasks
`;

/** The Collection in `frontmatter`, which goes under `nido:` beside a schema and an ID. */
function collectionOf(collection: string) {
  const text = `---\nnido:\n  schema: nido.page.v1\n  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55\n  collection:\n${collection}\n---\n`;
  return readCollection(parseFrontmatter(text));
}

const messages = (read: { issues: { message: string }[] } | null) =>
  read?.issues.map((issue) => issue.message);

describe("settings that hold themselves or a value with no text", () => {
  test("a filter that holds itself is left out, and the rest of the view is read", () => {
    const read = collectionOf(
      [
        "    fields: {done: {type: checkbox}}",
        "    views:",
        "      - {name: All, layout: list, filter: &f {any: [{field: done, is: true}, *f]}}",
        "      - {name: Board, layout: board, group: &g [*g]}",
        "      - name: Twice",
        "        layout: list",
        "        filter: {any: [{all: &same [{field: done, is: true}]}, {all: *same}]}",
      ].join("\n"),
    );
    const done: FilterCondition = { field: "done", op: "is", value: true };
    expect(read?.views.map((view) => view.filter)).toEqual([
      { match: "any", parts: [done] },
      null,
      {
        match: "any",
        parts: [
          { match: "all", parts: [done] },
          { match: "all", parts: [done] },
        ],
      },
    ]);
    expect(messages(read)).toEqual([
      "The view All has a filter with a group that holds itself.",
      "The view Board groups by a list, which isn't a field's name.",
    ]);
  });

  test("a filter whose groups are used again and again by alias stops at a limit", () => {
    const groups = Array.from(
      { length: 40 },
      (_, at) =>
        `&g${at + 1} {any: [${at === 0 ? "{field: done, is: true}" : `*g${at}, *g${at}`}]}`,
    );
    const read = collectionOf(
      [
        "    fields: {done: {type: checkbox}}",
        "    views:",
        ...groups.map((group, at) => `      - {name: V${at}, layout: list, filter: ${group}}`),
      ].join("\n"),
    );
    expect(read?.views.map((view) => view.filter === null).indexOf(true)).toBe(9);
    expect(messages(read)).toHaveLength(31);
    expect(messages(read)?.[0]).toBe("The view V9 has a filter with more than 1000 conditions.");
  });

  test("a map with a `toString` key, or a list, is named in words", () => {
    const map = "{toString: 1}";
    const read = collectionOf(
      [
        "    fields:",
        `      size: {type: ${map}}`,
        "      kind: {type: [date]}",
        `      due: {type: date, show: ${map}}`,
        "      status:",
        "        type: status",
        `        choices: [{name: Open, group: to-do}, {name: Shut, group: ${map}}]`,
        "      tags: {type: multi-choice, choices: [{name: a}]}",
        "    views:",
        `      - {name: A, layout: ${map}}`,
        "      - name: B",
        "        layout: list",
        `        sort: [{field: due, order: ${map}}]`,
        "        filter:",
        "          all:",
        `            - {field: due, is: ${map}}`,
        `            - {field: status, in-group: ${map}}`,
        `            - {field: tags, has: ${map}}`,
        `        show: [${map}]`,
      ].join("\n"),
    );
    expect(messages(read)).toEqual([
      "The field `size` has a group of settings as its type, which Nido can't read yet.",
      "The field `kind` has a list as its type, which Nido can't read yet.",
      "The field `due` has a group of settings as its `show`, which isn't `always` or `never`.",
      "The status Shut in `status` has a group of settings as its group, which isn't `to-do`, `in-progress`, or `done`.",
      "The view A has a group of settings as its layout, which isn't `list`, `table`, `board`, `calendar`, `timeline`, or `gallery`.",
      "The view B looks for `due` to be a group of settings, which isn't a date, today, this-week, or overdue.",
      "The view B looks for `status` in a group of settings, which isn't `to-do`, `in-progress`, or `done`.",
      "The view B looks for `tags` to have a group of settings, which isn't one of its choices.",
      "The view B sorts `due` by a group of settings, which isn't `ascending` or `descending`.",
      "The view B shows a group of settings, which isn't a field's name.",
    ]);
  });
});

test("choices, view names and conditions keep their spelling in the file", () => {
  const read = collectionOf(
    [
      "    fields:",
      "      version: {type: single-choice, choices: [{name: 1.10}, {name: &two 2.0}, {name: True}]}",
      "      code: {type: text}",
      "      size: {type: number}",
      "    views:",
      "      - name: 1.10",
      "        layout: list",
      "        filter:",
      "          all:",
      "            - {field: version, is: 1.10}",
      "            - {field: version, is-not: *two}",
      "            - {field: code, is: 007}",
      "            - {field: size, is: 1.10}",
    ].join("\n"),
  );
  expect(messages(read)).toEqual([]);
  expect(read?.fields[0]?.choices.map((choice) => choice.name)).toEqual(["1.10", "2.0", "True"]);
  expect(read?.views[0]?.name).toBe("1.10");
  expect(read?.views[0]?.filter?.parts).toEqual([
    { field: "version", op: "is", value: "1.10" },
    { field: "version", op: "is-not", value: "2.0" },
    { field: "code", op: "is", value: "007" },
    { field: "size", op: "is", value: 1.1 },
  ]);
});

test("a view uses fields named as a number or `true`, without quotes", () => {
  const read = collectionOf(
    [
      "    fields:",
      "      2025: {type: number}",
      "      2026: {type: number}",
      "      1.10: {type: text}",
      "      true: {type: status, choices: [{name: Open, group: to-do}]}",
      "    views:",
      "      - name: Budget",
      "        layout: board",
      "        group: true",
      "        show: [2025, 2026, 1.10, 2027]",
      "        sort: [{field: 2026}]",
      "        filter: {all: [{field: 2026, is: 5}]}",
    ].join("\n"),
  );
  expect(messages(read)).toEqual([
    "The view Budget shows `2027`, which the Collection doesn't have.",
  ]);
  expect(read?.views).toEqual([
    {
      name: "Budget",
      layout: "board",
      group: "true",
      show: ["2025", "2026", "1.1"],
      sort: [{ field: "2026", order: "ascending" }],
      filter: { match: "all", parts: [{ field: "2026", op: "is", value: 5 }] },
    },
  ]);
});

describe("a Collection's fields", () => {
  test("are read in the order they're written, with their choices and status groups", () => {
    const tasks = readCollection(parseFrontmatter(TASKS));
    expect(tasks?.issues).toEqual([]);
    expect(tasks?.fields.map((field) => [field.name, field.type])).toEqual([
      ["status", "status"],
      ["priority", "single-choice"],
      ["tags", "multi-choice"],
      ["areas", "multi-choice"],
      ["start", "date"],
      ["due", "date"],
    ]);
    expect(tasks?.fields[0]?.choices).toEqual([
      { name: "Not started", group: "to-do", color: null },
      { name: "In progress", group: "in-progress", color: "blue" },
      { name: "Done", group: "done", color: "green" },
    ]);
    expect(tasks?.fields[1]?.choices[2]).toEqual({ name: "High", group: null, color: "red" });
    expect(tasks?.fields[4]?.choices).toEqual([]);
  });

  test("keep Always show or Always hide, and nothing for neither", () => {
    const read = collectionOf(
      "    fields:\n      due: {type: date, show: always}\n      notes: {type: text, show: never}\n      start: {type: date}\n      cost: {type: number, show: sometimes}",
    );
    expect(read?.fields.map((field) => [field.name, field.show])).toEqual([
      ["due", "always"],
      ["notes", "never"],
      ["start", null],
      ["cost", null],
    ]);
    expect(messages(read)).toEqual([
      "The field `cost` has `show: sometimes`, which isn't `always` or `never`.",
    ]);
  });

  test("a page with no `collection` key isn't a Collection, and an empty one is", () => {
    expect(readCollection(parseFrontmatter("---\ntitle: Notes\n---\n"))).toBeNull();
    expect(
      readCollection(parseFrontmatter("---\nnido:\n  schema: nido.page.v1\n---\n")),
    ).toBeNull();
    expect(readCollection(parseFrontmatter("---\nhello\n---\n"))).toBeNull();
    expect(collectionOf("    {}")).toEqual({ fields: [], views: [], issues: [] });
  });

  test("a field without a type Nido knows is left out, with an issue", () => {
    const read = collectionOf(
      "    fields:\n      owner: {type: person}\n      size: {}\n      cost: 12\n      title: {type: text}\n      nido: {type: text}\n      due: {type: date}",
    );
    expect(read?.fields.map((field) => field.name)).toEqual(["due"]);
    expect(messages(read)).toEqual([
      "The field `owner` has the type `person`, which Nido can't read yet.",
      "The field `size` has no type.",
      "The field `cost` isn't a list of settings, such as `{type: number}`.",
      "`title` is the page's title, so it can't be a field.",
      "`nido` is Nido's own block, so it can't be a field.",
    ]);
  });

  test("a status with no group, a choice named twice, and a status field with none left", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      status:",
        "        type: status",
        "        choices:",
        "          - {name: Waiting}",
        "          - {name: Done, group: finished}",
        "      stage:",
        "        type: status",
        "        choices:",
        "          - {name: Open, group: to-do}",
        "          - {name: Open, group: done}",
        "          - Closed",
        "          - {name: '', group: done}",
        "      priority: {type: single-choice, choices: [{name: 1}, {name: High}]}",
      ].join("\n"),
    );
    expect(read?.fields.map((field) => [field.name, field.choices.map((c) => c.name)])).toEqual([
      ["stage", ["Open"]],
      ["priority", ["1", "High"]],
    ]);
    expect(messages(read)).toEqual([
      "The status Waiting in `status` has no group: `to-do`, `in-progress`, or `done`.",
      "The status Done in `status` has the group `finished`, which isn't `to-do`, `in-progress`, or `done`.",
      "The field `status` has no statuses.",
      "The field `stage` has the choice Open twice; the first is kept.",
      "The field `stage` has a choice that isn't `{name: …}`.",
      "The field `stage` has a choice with no name.",
    ]);
  });

  test("`choices` that aren't a list, with an issue", () => {
    const read = collectionOf("    fields:\n      priority: {type: single-choice, choices: High}");
    expect(read?.fields.map((field) => [field.name, field.choices])).toEqual([["priority", []]]);
    expect(messages(read)).toEqual(["The field `priority` has `choices` that aren't a list."]);
  });

  test("a Collection under a schema Nido doesn't know is left unread, with an issue", () => {
    const read = readCollection(
      parseFrontmatter(
        "---\nnido:\n  schema: nido.page.v2\n  collection:\n    fields:\n      due: {type: date}\n---\n",
      ),
    );
    expect(read).toEqual({
      fields: [],
      views: [],
      issues: [
        {
          kind: "field",
          name: null,
          message:
            "The page's `nido:` block isn't `schema: nido.page.v1`, so its fields aren't read.",
        },
      ],
    });
  });

  test("a field named like a member every object has can be defined", () => {
    const read = collectionOf(
      "    fields:\n      constructor: {type: text}\n      toString: {type: date}",
    );
    expect(read?.issues).toEqual([]);
    expect(read?.fields.map((field) => field.name)).toEqual(["constructor", "toString"]);
  });

  test("`fields` or `views` that aren't the right shape, with an issue each", () => {
    expect(messages(collectionOf("    fields: [status]\n    views: All"))).toEqual([
      "The Collection's `fields` aren't a list of fields by name.",
      "The Collection's `views` aren't a list of views.",
    ]);
    expect(messages(collectionOf("    hello"))).toEqual([
      "The page's `collection` isn't a list of settings.",
    ]);
  });
});

describe("a Collection's views", () => {
  test("are read in order with their layout, filter, sort, grouping and shown fields", () => {
    const tasks = readCollection(parseFrontmatter(TASKS));
    expect(tasks?.views).toEqual([
      {
        name: "This week",
        layout: "list",
        filter: {
          match: "all",
          parts: [
            { field: "due", op: "is", value: "this-week" },
            { field: "status", op: "not-in-group", value: "done" },
          ],
        },
        sort: [{ field: "due", order: "ascending" }],
        group: null,
        show: ["status", "priority", "due"],
      },
      {
        name: "Board",
        layout: "board",
        filter: null,
        sort: [],
        group: "status",
        show: ["priority", "due"],
      },
      {
        name: "All",
        layout: "table",
        filter: null,
        sort: [{ field: "due", order: "ascending" }],
        group: null,
        show: ["status", "priority", "tags", "areas", "start", "due"],
      },
    ]);
  });

  test("filters nest `all` and `any` groups, and each condition fits its field", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      status: {type: status, choices: [{name: Done, group: done}, {name: Todo, group: to-do}]}",
        "      tags: {type: multi-choice, choices: [{name: web}]}",
        "      due: {type: date}",
        "      cost: {type: number}",
        "      booked: {type: checkbox}",
        "    views:",
        "      - name: Mixed",
        "        layout: table",
        "        filter:",
        "          any:",
        "            - {field: due, is: overdue}",
        "            - all:",
        "                - {field: tags, has: web}",
        "                - {field: status, in-group: to-do}",
        "                - {field: status, is-not: Done}",
        "                - {field: cost, is: 12}",
        "                - {field: booked, is: true}",
        "                - {field: due, is: 2027-01-15}",
      ].join("\n"),
    );
    expect(read?.issues).toEqual([]);
    expect(read?.views[0]?.filter).toEqual({
      match: "any",
      parts: [
        { field: "due", op: "is", value: "overdue" },
        {
          match: "all",
          parts: [
            { field: "tags", op: "has", value: "web" },
            { field: "status", op: "in-group", value: "to-do" },
            { field: "status", op: "is-not", value: "Done" },
            { field: "cost", op: "is", value: 12 },
            { field: "booked", op: "is", value: true },
            { field: "due", op: "is", value: "2027-01-15" },
          ],
        },
      ],
    });
  });

  test("a condition keeps its value as the field reads it", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      priority: {type: single-choice, choices: [{name: 1}]}",
        "      notes: {type: text}",
        "      cost: {type: number}",
        "    views:",
        "      - name: Values",
        "        layout: table",
        "        filter:",
        "          all:",
        "            - {field: priority, is: 1}",
        "            - {field: notes, is: 5}",
        "            - {field: cost, is: .nan}",
        "            - {field: cost, is-not: .inf}",
        "            - {field: priority, is: 2}",
      ].join("\n"),
    );
    expect(read?.views[0]?.filter).toEqual({
      match: "all",
      parts: [
        { field: "priority", op: "is", value: "1" },
        { field: "notes", op: "is", value: "5" },
      ],
    });
    expect(messages(read)).toEqual([
      "The view Values looks for `cost` to be .nan, which isn't a number.",
      "The view Values looks for `cost` to be .inf, which isn't a number.",
      "The view Values looks for `priority` to be 2, which isn't one of its choices.",
    ]);
  });

  test("only issues in views that still open have viewOpens set", () => {
    const read = collectionOf(
      [
        "    views:",
        "      - {name: All, layout: table, sort: [{field: due}]}",
        "      - {name: All, layout: list}",
        "      - {name: Next, layout: nope}",
      ].join("\n"),
    );
    expect(read?.views.map((view) => view.name)).toEqual(["All"]);
    expect(read?.issues.map((issue) => [issue.name, issue.viewOpens])).toEqual([
      ["All", true],
      ["All", undefined],
      ["Next", undefined],
    ]);
  });

  test("a field named twice in a sort or `show`, or not by a name, is left out", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      due: {type: date}",
        "      notes: {type: text}",
        "    views:",
        "      - name: Twice",
        "        layout: table",
        "        filter: {all: [{field: [notes], is: x}]}",
        "        sort: [{field: due}, {field: due, order: descending}]",
        "        show: [notes, notes, due]",
      ].join("\n"),
    );
    const view = read?.views[0];
    expect(view?.sort).toEqual([{ field: "due", order: "ascending" }]);
    expect(view?.show).toEqual(["notes", "due"]);
    expect(messages(read)).toEqual([
      "The view Twice filters on a list, which isn't a field's name.",
      "The view Twice sorts by `due` twice; the first is kept.",
      "The view Twice shows `notes` twice; the first is kept.",
    ]);
  });

  test("a condition, sort or shown field that doesn't fit is left out, with an issue", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      status: {type: status, choices: [{name: Done, group: done}]}",
        "      tags: {type: multi-choice, choices: [{name: web}]}",
        "      due: {type: date}",
        "      notes: {type: text}",
        "    views:",
        "      - name: Odd",
        "        layout: board",
        "        group: notes",
        "        filter:",
        "          all:",
        "            - {field: owner, is: me}",
        "            - {field: due, is: someday}",
        "            - {field: tags, is: web}",
        "            - {field: tags, has: mobile}",
        "            - {field: notes, in-group: done}",
        "            - {field: status, in-group: later}",
        "            - {field: status, is: Done, has: Done}",
        "            - {field: due, after: today}",
        "            - {field: due, is: this-week}",
        "        sort: [{field: owner}, {field: due, order: up}, {field: due}]",
        "        show: [status, owner, title]",
      ].join("\n"),
    );
    const view = read?.views[0];
    expect(view?.filter).toEqual({
      match: "all",
      parts: [{ field: "due", op: "is", value: "this-week" }],
    });
    expect(view?.sort).toEqual([{ field: "due", order: "ascending" }]);
    expect(view?.group).toBeNull();
    expect(view?.show).toEqual(["status"]);
    expect(messages(read)).toEqual([
      "The view Odd groups by `notes`, which isn't a status or single choice field.",
      "The view Odd filters on `owner`, which the Collection doesn't have.",
      "The view Odd looks for `due` to be someday, which isn't a date, today, this-week, or overdue.",
      "The view Odd looks for `tags` with `is`; a multi choice field takes `has`.",
      "The view Odd looks for `tags` to have mobile, which isn't one of its choices.",
      "The view Odd looks for `notes` with `in-group`, which only a status field takes.",
      "The view Odd looks for `status` in the group later, which isn't `to-do`, `in-progress`, or `done`.",
      "The view Odd has a condition on `status` that needs one of `is`, `is-not`, `has`, `in-group`, or `not-in-group`.",
      "The view Odd has a condition on `due` that needs one of `is`, `is-not`, `has`, `in-group`, or `not-in-group`.",
      "The view Odd sorts by `owner`, which the Collection doesn't have.",
      "The view Odd sorts `due` up, which isn't `ascending` or `descending`.",
      "The view Odd shows `owner`, which the Collection doesn't have.",
      "The view Odd shows `title`, which the Collection doesn't have.",
    ]);
  });

  test("a filter and a sort take `title`, the page's title, apart from a field named Title", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      Title: {type: number}",
        "    views:",
        "      - name: Titles",
        "        layout: table",
        "        filter:",
        "          any:",
        "            - {field: title, is: 2027}",
        "            - {field: title, is-not: Draft}",
        "            - {field: Title, is: 3}",
        "        sort: [{field: title, order: descending}, {field: Title}, {field: title}]",
      ].join("\n"),
    );
    expect(read?.views[0]).toMatchObject({
      filter: {
        match: "any",
        parts: [
          { field: "title", op: "is", value: "2027" },
          { field: "title", op: "is-not", value: "Draft" },
          { field: "Title", op: "is", value: 3 },
        ],
      },
      sort: [
        { field: "title", order: "descending" },
        { field: "Title", order: "ascending" },
      ],
    });
    expect(messages(read)).toEqual(["The view Titles sorts by `title` twice; the first is kept."]);
  });

  test("`title` takes only what a text field does, and nothing else in a view names it", () => {
    const read = collectionOf(
      [
        "    views:",
        "      - name: Odd",
        "        layout: board",
        "        group: title",
        "        filter:",
        "          all:",
        "            - {field: title, has: login}",
        "            - {field: title, in-group: done}",
        "            - {field: title, is: [a]}",
        "        date: title",
        "        dates: [title]",
      ].join("\n"),
    );
    expect(read?.views[0]).toEqual({
      name: "Odd",
      layout: "board",
      group: null,
      filter: { match: "all", parts: [] },
      sort: [],
      show: [],
    });
    expect(messages(read)).toEqual([
      "The view Odd groups by `title`, which the Collection doesn't have.",
      "The view Odd looks for `title` with `has`, which only a multi choice field takes.",
      "The view Odd looks for `title` with `in-group`, which only a status field takes.",
      expect.stringMatching(/^The view Odd looks for `title` to be .*, which isn't text\.$/),
      "The view Odd places items by `title`, which the Collection doesn't have.",
      "The view Odd places items by `title`, which the Collection doesn't have.",
    ]);
  });

  test("a checkbox for Done is on with `true`, off without it, and anything else is an issue", () => {
    const written = ["true", "false", "", "yes", '"true"', "1", "[true]"];
    const read = collectionOf(
      [
        "    views:",
        ...written.map((value, at) => `      - {name: V${at}, layout: list, checkbox: ${value}}`),
        "      - {name: None, layout: list}",
        "      - {name: Kept, layout: board, checkbox: true}",
      ].join("\n"),
    );
    expect(read?.views.map((view) => view.checkbox)).toEqual([
      true,
      ...Array.from({ length: written.length }, () => undefined),
      true,
    ]);
    expect(messages(read)).toEqual([
      "The view V3 has the checkbox `yes`, which isn't `true` or `false`.",
      "The view V4 has the checkbox `true`, which isn't `true` or `false`.",
      "The view V5 has the checkbox `1`, which isn't `true` or `false`.",
      "The view V6 has a list as its checkbox, which isn't `true` or `false`.",
    ]);
  });

  test("a gallery's pictures are off with `false`, on without it, and anything else is an issue", () => {
    const written = ["false", "true", "", "off", "[false]"];
    const read = collectionOf(
      [
        "    views:",
        ...written.map((value, at) => `      - {name: V${at}, layout: gallery, picture: ${value}}`),
        "      - {name: Kept, layout: table, picture: false}",
      ].join("\n"),
    );
    expect(read?.views.map((view) => view.picture)).toEqual([
      false,
      ...Array.from({ length: written.length - 1 }, () => undefined),
      false,
    ]);
    expect(messages(read)).toEqual([
      "The view V3 has the picture `off`, which isn't `true` or `false`.",
      "The view V4 has a list as its picture, which isn't `true` or `false`.",
    ]);
  });

  test("hidden groups are read by name, with null for the items with no value", () => {
    const read = collectionOf(
      [
        "    fields:",
        "      status: {type: status, choices: [{name: Done, group: done}, {name: 1.10, group: done}]}",
        "    views:",
        '      - {name: A, layout: board, hidden-groups: [Done, 1.10, 1.1, Gone, true, null, "null"]}',
        '      - {name: B, layout: board, hidden-groups: [~, "", Done, Done]}',
        "      - {name: C, layout: list, hidden-groups: [Done]}",
        "      - {name: D, layout: board, hidden-groups: []}",
        "      - {name: E, layout: board, hidden-groups: }",
        "      - {name: F, layout: board}",
        "      - {name: G, layout: board, hidden-groups: Done}",
        "      - {name: H, layout: board, hidden-groups: [[Done], Done, {a: 1}]}",
      ].join("\n"),
    );
    expect(read?.views.map((view) => view.hiddenGroups)).toEqual([
      ["Done", "1.10", "1.1", "Gone", "true", null, "null"],
      [null, "Done"],
      ["Done"],
      undefined,
      undefined,
      undefined,
      undefined,
      ["Done"],
    ]);
    expect(messages(read)).toEqual([
      "The view G has a `hidden-groups` that isn't a list of values.",
      "The view H hides a list, which isn't a value.",
      "The view H hides a group of settings, which isn't a value.",
    ]);
  });

  test("a calendar's `date` and a timeline's `dates` are read in any layout, or left out with an issue", () => {
    const dates = [
      "date: due, dates: [start, due]",
      "date: trip, dates: [trip]",
      "date: at, dates: [at, due]",
      "date: 2026, dates: [2026, due]",
      "date: , dates: ",
      "dates: []",
      "date: note",
      "date: gone",
      "date: [due]",
      "dates: due",
      "dates: [due]",
      "dates: [start, trip]",
      "dates: [due, due]",
      "dates: [start, due, at]",
      "dates: [start, gone]",
    ];
    const read = collectionOf(
      [
        "    fields:",
        "      start: {type: date}",
        "      due: {type: date}",
        "      at: {type: date-time}",
        "      trip: {type: date-range}",
        "      2026: {type: date}",
        "      note: {type: text}",
        "    views:",
        ...dates.map((written, at) => `      - {name: V${at}, layout: list, ${written}}`),
      ].join("\n"),
    );
    expect(read?.views.map((view) => [view.date, view.dates])).toEqual([
      ["due", ["start", "due"]],
      ["trip", ["trip"]],
      ["at", ["at", "due"]],
      ["2026", ["2026", "due"]],
      ...Array.from({ length: dates.length - 4 }, () => [undefined, undefined]),
    ]);
    const misfit =
      "has `dates` that aren't one date range field, or two date or date and time fields.";
    expect(messages(read)).toEqual([
      "The view V6 places items by `note`, which isn't a date, date and time or date range field.",
      "The view V7 places items by `gone`, which the Collection doesn't have.",
      "The view V8 places items by a list, which isn't a field's name.",
      "The view V9 has `dates` that aren't a list of fields.",
      `The view V10 ${misfit}`,
      `The view V11 ${misfit}`,
      `The view V12 ${misfit}`,
      `The view V13 ${misfit}`,
      "The view V14 places items by `gone`, which the Collection doesn't have.",
    ]);
  });

  test("names are checked as Nido checks them when typed, and a view named twice is left out", () => {
    const read = collectionOf(
      [
        "    views:",
        "      - {name: All, layout: table}",
        "      - {name: All, layout: list}",
        "      - {name: 'Mine, open', layout: list}",
        "      - {name: 'Say \"hi\"', layout: list}",
        "      - {name: 'a --> b', layout: list}",
        "      - {name: '  ', layout: list}",
        "      - {layout: list}",
        "      - {name: Later, layout: roadmap}",
        "      - Board",
        "      - {name: 2027, layout: list}",
        "      - {name: ' Board ', layout: board}",
        '      - {name: "a\\nb", layout: list}',
      ].join("\n"),
    );
    expect(read?.views.map((view) => [view.name, view.layout])).toEqual([
      ["All", "table"],
      ["2027", "list"],
      ["Board", "board"],
    ]);
    expect(messages(read)).toEqual([
      "The view All is named twice; the first is kept.",
      "The view “Mine, open” has a comma in its name.",
      'The view “Say "hi"” has a double quote in its name.',
      "The view “a --> b” has `-->` in its name.",
      "A view has no name.",
      "A view has no name.",
      "The view Later has the layout `roadmap`, which isn't `list`, `table`, `board`, `calendar`, `timeline`, or `gallery`.",
      "A view isn't a list of settings, such as `{name: All, layout: table}`.",
      "The view “a\nb” has a line break in its name.",
    ]);
  });

  test("a view name's problem, as the name is typed", () => {
    expect(viewNameProblem("This week")).toBeNull();
    expect(viewNameProblem("This, week")).toBe("A view's name can't have a comma.");
    expect(viewNameProblem('Say "hi"')).toBe("A view's name can't have a double quote.");
    expect(viewNameProblem("a-->b")).toBe("A view's name can't have `-->`.");
    expect(viewNameProblem(" ")).toBe("A view needs a name.");
    expect(viewNameProblem("a\nb")).toBe("A view's name can't have a line break.");
  });
});
