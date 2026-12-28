import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection, type Collection } from "./collection.js";
import type { CollectionView, FilterGroup } from "./collection-views.js";
import { readPageFields } from "./page-fields.js";
import { runView, weekOf, type RunViewOptions, type ViewItem } from "./view-run.js";

// The Collection from the plan's format, `Tasks/page.md`.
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
      points: {type: number}
      urgent: {type: checkbox}
      note: {type: text}
      start: {type: date}
      due: {type: date}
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
        show: [status, priority, tags, due]
---
`;

const tasks = readCollection(parseFrontmatter(TASKS))!;

/** An item of `collection` with `frontmatter` as its fields, at `path`. */
function item(title: string, frontmatter: string, collection: Collection = tasks): ViewItem {
  const text = `---\ntitle: ${title}\n${frontmatter}\n---\n`;
  const { data, matter } = parseFrontmatter(text);
  return {
    path: `Tasks/${title}.md`,
    title,
    fields: readPageFields({ data, matter }, collection).fields,
  };
}

/** The titles of the items at `paths`, which `item` puts at `Tasks/<title>.md`. */
const titlesAt = (paths: readonly string[] | undefined) =>
  paths?.map((path) => path.slice("Tasks/".length, -".md".length));

const view = (name: string) => tasks.views.find((known) => known.name === name)!;

/** A table view with `filter`, and no sort. */
const filtered = (filter: FilterGroup): CollectionView => ({
  name: "Test",
  layout: "table",
  filter,
  sort: [],
  group: null,
  show: [],
});

/** The titles that `filter` keeps of `items`, on Thursday 2027-01-14. */
function kept(filter: FilterGroup, items: ViewItem[]) {
  return runView(filtered(filter), tasks.fields, items, { today: "2027-01-14" }).items.map(
    (found) => found.title,
  );
}

const all = (...parts: FilterGroup["parts"]): FilterGroup => ({ match: "all", parts });
const any = (...parts: FilterGroup["parts"]): FilterGroup => ({ match: "any", parts });

describe("the week a date is in", () => {
  test("starts on Monday", () => {
    // 2027-01-14 is a Thursday.
    expect(weekOf("2027-01-14")).toEqual({ first: "2027-01-11", last: "2027-01-17" });
    expect(weekOf("2027-01-11")).toEqual({ first: "2027-01-11", last: "2027-01-17" });
    expect(weekOf("2027-01-17")).toEqual({ first: "2027-01-11", last: "2027-01-17" });
  });

  test("can start on another day, and runs across a month and a year", () => {
    expect(weekOf("2027-01-14", 0)).toEqual({ first: "2027-01-10", last: "2027-01-16" });
    expect(weekOf("2027-01-01")).toEqual({ first: "2026-12-28", last: "2027-01-03" });
  });
});

describe("a view's filter", () => {
  const items = [
    item("Monday", "due: 2027-01-11\nstatus: Not started"),
    item("Today", "due: 2027-01-14\nstatus: In progress"),
    item("Sunday", "due: 2027-01-17\nstatus: Done"),
    item("Next week", "due: 2027-01-18\nstatus: Not started"),
    item("Last week", "due: 2027-01-10\nstatus: Not started"),
    item("No date", "status: Not started"),
  ];

  test("runs the plan's This week view: due this week, and not done", () => {
    const run = runView(view("This week"), tasks.fields, items, { today: "2027-01-14" });
    expect(run.items.map((found) => found.title)).toEqual(["Monday", "Today"]);
  });

  test("today, this week and overdue are dates relative to the day it runs", () => {
    const due = (value: string) => all({ field: "due", op: "is", value });
    expect(kept(due("today"), items)).toEqual(["Today"]);
    expect(kept(due("this-week"), items)).toEqual(["Monday", "Sunday", "Today"]);
    // Overdue is before today, whatever the status.
    expect(kept(due("overdue"), items)).toEqual(["Last week", "Monday"]);
  });

  test("`is-not` keeps every item `is` leaves out, empty ones included", () => {
    expect(kept(all({ field: "due", op: "is-not", value: "this-week" }), items)).toEqual([
      "Last week",
      "Next week",
      "No date",
    ]);
    expect(kept(all({ field: "due", op: "is", value: "2027-01-18" }), items)).toEqual([
      "Next week",
    ]);
  });

  test("a status's group: an unlisted status has none, so it's never done", () => {
    const more = [...items, item("Typed elsewhere", "status: Shipped")];
    expect(kept(all({ field: "status", op: "in-group", value: "done" }), more)).toEqual(["Sunday"]);
    expect(kept(all({ field: "status", op: "not-in-group", value: "done" }), more)).toEqual([
      "Last week",
      "Monday",
      "Next week",
      "No date",
      "Today",
      "Typed elsewhere",
    ]);
  });

  test("choices, a multi choice field's `has`, numbers, checkboxes and text", () => {
    const some = [
      item("A", "priority: High\ntags: [login, web]\npoints: 3\nurgent: true\nnote: soon"),
      item("B", "priority: Low\ntags: login\npoints: 5\nnote: later"),
      item("C", "priority: Urgent\ntags: [api]"),
    ];
    expect(kept(all({ field: "priority", op: "is", value: "High" }), some)).toEqual(["A"]);
    expect(kept(all({ field: "priority", op: "is-not", value: "High" }), some)).toEqual(["B", "C"]);
    // One value alone is a list of one.
    expect(kept(all({ field: "tags", op: "has", value: "login" }), some)).toEqual(["A", "B"]);
    expect(kept(all({ field: "points", op: "is", value: 5 }), some)).toEqual(["B"]);
    expect(kept(all({ field: "urgent", op: "is", value: true }), some)).toEqual(["A"]);
    // An empty checkbox is unchecked.
    expect(kept(all({ field: "urgent", op: "is", value: false }), some)).toEqual(["B", "C"]);
    expect(kept(all({ field: "note", op: "is", value: "later" }), some)).toEqual(["B"]);
  });

  test("a value that doesn't fit its type matches no `is`, and every `is-not`", () => {
    const some = [item("Fits", "points: 3"), item("Doesn't fit", "points: three")];
    expect(kept(all({ field: "points", op: "is", value: 3 }), some)).toEqual(["Fits"]);
    expect(kept(all({ field: "points", op: "is-not", value: 3 }), some)).toEqual(["Doesn't fit"]);
  });

  test("nested `all` and `any` groups", () => {
    const filter = any(
      all(
        { field: "status", op: "is", value: "Not started" },
        { field: "due", op: "is", value: "this-week" },
      ),
      { field: "status", op: "in-group", value: "done" },
    );
    expect(kept(filter, items)).toEqual(["Monday", "Sunday"]);
  });

  test("an empty group keeps every item, so a filter whose conditions couldn't be read hides nothing", () => {
    expect(kept(all(), items)).toHaveLength(items.length);
    expect(kept(any(), items)).toHaveLength(items.length);
    expect(kept(all(any(), { field: "due", op: "is", value: "today" }), items)).toEqual(["Today"]);
  });
});

describe("a view's page titles", () => {
  // Override the default title from `item` so each test can set the displayed title.
  const titled = (title: string, frontmatter = "", collection?: Collection): ViewItem => ({
    ...item("Page", frontmatter, collection),
    path: `Tasks/${title}.md`,
    title,
  });

  test("`title` filters by the title an item shows, as text does", () => {
    // Match the title supplied by the item, not the one in its frontmatter, which is “Page” here.
    const items = [titled("Fix login"), titled("fix login"), titled("notes.md")];
    const is = (value: string) => kept(all({ field: "title", op: "is", value }), items);
    expect(is("Fix login")).toEqual(["Fix login"]);
    expect(is("notes.md")).toEqual(["notes.md"]);
    expect(is("Page")).toEqual([]);
    expect(kept(all({ field: "title", op: "is-not", value: "Fix login" }), items)).toEqual([
      "fix login",
      "notes.md",
    ]);
  });

  test("an accent saved as one character or two is the same letter in titles and text", () => {
    // Some macOS apps save `é` in a file name as `e` and a separate accent.
    const [one, two] = ["Caf\u00e9", "Cafe\u0301"];
    const items = [
      { ...titled(one, `note: ${one}`), path: "Tasks/one.md" },
      { ...titled(two, `note: ${two}`), path: "Tasks/two.md" },
      { ...titled("Cafe", "note: Cafe"), path: "Tasks/plain.md" },
    ];
    for (const field of ["title", "note"]) {
      for (const value of [one, two]) {
        const paths = (op: "is" | "is-not") =>
          runView(filtered(all({ field, op, value })), tasks.fields, items, {
            today: "2027-01-14",
          })
            .items.map((found) => found.path)
            .sort();
        expect(paths("is")).toEqual(["Tasks/one.md", "Tasks/two.md"]);
        expect(paths("is-not")).toEqual(["Tasks/plain.md"]);
      }
    }
    // The view still shows the title exactly as saved.
    const run = runView(filtered(all()), tasks.fields, items, { today: "2027-01-14" });
    expect(run.items.map((found) => found.title)).toContain(two);
  });

  test("`title` sorts both ways, numbers read as numbers, and works under another sort", () => {
    const items = [
      titled("Task 10", "priority: High"),
      titled("alpha", "priority: Low"),
      titled("Task 2", "priority: High"),
      titled("Beta", "priority: Low"),
    ];
    const sorted = (...sort: CollectionView["sort"]) =>
      runView({ ...filtered(all()), sort }, tasks.fields, items, { today: "2027-01-14" }).items.map(
        (found) => found.title,
      );
    expect(sorted({ field: "title", order: "ascending" })).toEqual([
      "alpha",
      "Beta",
      "Task 2",
      "Task 10",
    ]);
    expect(sorted({ field: "title", order: "descending" })).toEqual([
      "Task 10",
      "Task 2",
      "Beta",
      "alpha",
    ]);
    expect(
      sorted({ field: "priority", order: "ascending" }, { field: "title", order: "descending" }),
    ).toEqual(["Beta", "alpha", "Task 10", "Task 2"]);
  });

  test("a field named Title keeps its own values", () => {
    const collection = readCollection(
      parseFrontmatter(
        "---\nnido:\n  schema: nido.page.v1\n  collection:\n    fields:\n      Title: {type: text}\n---\n",
      ),
    )!;
    const items = [titled("A", "Title: Mr", collection), titled("B", "Title: Dr", collection)];
    const run = (field: string) =>
      runView(
        {
          ...filtered(all({ field, op: "is-not", value: "A" })),
          sort: [{ field, order: "ascending" }],
        },
        collection.fields,
        items,
        { today: "2027-01-14" },
      ).items.map((found) => found.title);
    expect(run("title")).toEqual(["B"]);
    expect(run("Title")).toEqual(["B", "A"]);
  });
});

describe("a view's sort", () => {
  const sorted = (sort: CollectionView["sort"], items: ViewItem[]) =>
    runView({ ...filtered(all()), sort }, tasks.fields, items, { today: "2027-01-14" }).items.map(
      (found) => found.title,
    );

  test("with none, items are in title order, numbers in a title as numbers", () => {
    const items = [item("Task 10", ""), item("task 2", ""), item("Alpha", "")];
    expect(sorted([], items)).toEqual(["Alpha", "task 2", "Task 10"]);
  });

  test("dates and numbers, ascending and descending, empty values last both ways", () => {
    const items = [
      item("Late", "due: 2027-02-01\npoints: 1"),
      item("None", ""),
      item("Early", "due: 2027-01-01\npoints: 8"),
    ];
    expect(sorted([{ field: "due", order: "ascending" }], items)).toEqual([
      "Early",
      "Late",
      "None",
    ]);
    expect(sorted([{ field: "due", order: "descending" }], items)).toEqual([
      "Late",
      "Early",
      "None",
    ]);
    expect(sorted([{ field: "points", order: "descending" }], items)).toEqual([
      "Early",
      "Late",
      "None",
    ]);
  });

  test("choices and statuses in their field's order, unlisted ones after the listed", () => {
    const items = [
      item("Low", "priority: Low"),
      item("Typed", "priority: Someday"),
      item("High", "priority: High"),
      item("Medium", "priority: Medium"),
    ];
    expect(sorted([{ field: "priority", order: "ascending" }], items)).toEqual([
      "Low",
      "Medium",
      "High",
      "Typed",
    ]);
    expect(sorted([{ field: "priority", order: "descending" }], items)).toEqual([
      "High",
      "Medium",
      "Low",
      "Typed",
    ]);
  });

  test("a multi choice field choice by choice, in its order, then the shorter list", () => {
    const items = [
      item("Web", "tags: [web]"),
      item("Login and other", "tags: [login, other]"),
      item("Login", "tags: [login]"),
      item("Login and web", "tags: [login, web]"),
    ];
    expect(sorted([{ field: "tags", order: "ascending" }], items)).toEqual([
      "Login",
      "Login and web",
      "Login and other",
      "Web",
    ]);
  });

  test("a second sort breaks ties, then the title", () => {
    const items = [
      item("B", "status: Done\ndue: 2027-01-02"),
      item("A", "status: Done\ndue: 2027-01-02"),
      item("C", "status: Done\ndue: 2027-01-01"),
      item("D", "status: Not started\ndue: 2027-01-09"),
    ];
    expect(
      sorted(
        [
          { field: "status", order: "ascending" },
          { field: "due", order: "ascending" },
        ],
        items,
      ),
    ).toEqual(["D", "C", "A", "B"]);
  });

  test("an empty checkbox sorts as unchecked, as it filters", () => {
    const items = [item("On", "urgent: true"), item("Unset", ""), item("Off", "urgent: false")];
    expect(sorted([{ field: "urgent", order: "ascending" }], items)).toEqual([
      "Off",
      "Unset",
      "On",
    ]);
    expect(sorted([{ field: "urgent", order: "descending" }], items)).toEqual([
      "On",
      "Off",
      "Unset",
    ]);
  });

  test("an empty checkbox an item defines for itself sorts as unchecked too", () => {
    const own = (title: string, value: string) =>
      item(title, `${value}nido:\n  schema: nido.page.v1\n  fields:\n    flag: {type: checkbox}`);
    const items = [own("On", "flag: true\n"), own("Unset", ""), own("Off", "flag: false\n")];
    expect(sorted([{ field: "flag", order: "ascending" }], items)).toEqual(["Off", "Unset", "On"]);
  });

  test("checkboxes, unchecked first, and text", () => {
    const items = [item("On", "urgent: true\nnote: b"), item("Off", "urgent: false\nnote: a")];
    expect(sorted([{ field: "urgent", order: "ascending" }], items)).toEqual(["Off", "On"]);
    expect(sorted([{ field: "note", order: "descending" }], items)).toEqual(["On", "Off"]);
  });
});

describe("sorting values that don't fit their field", () => {
  const byTags: CollectionView = {
    ...filtered(all()),
    sort: [{ field: "tags", order: "ascending" }],
  };
  const sorted = (...items: ViewItem[]) =>
    runView(byTags, tasks.fields, items, { today: "2027-01-14" }).items.map((found) => found.title);

  test("a value that holds itself sorts with the others, by title", () => {
    expect(sorted(item("b", "tags: &a [*a]"), item("a", "tags: {x: 1}"))).toEqual(["a", "b"]);
  });

  test("a short value whose aliases repeat it millions of times sorts at once", () => {
    const levels = ["x0: &x0 [y, y, y, y, y, y, y, y, y, y]"];
    for (let level = 1; level <= 7; level += 1) {
      levels.push(
        `x${level}: &x${level} [${Array(10)
          .fill(`*x${level - 1}`)
          .join(", ")}]`,
      );
    }
    const many = item("b", [...levels, "tags: *x7"].join("\n"));
    const start = performance.now();
    expect(sorted(many, item("a", "tags: {x: 1}"))).toEqual(["a", "b"]);
    // Written out in full, it takes seconds; this leaves room for a busy machine.
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("plain ones sort by their text, after lists and groups of values", () => {
    const byDue: CollectionView = { ...byTags, sort: [{ field: "due", order: "ascending" }] };
    const items = [
      item("text", "due: soon"),
      item("number", "due: 7"),
      item("later", "due: 12"),
      item("list", "due: [soon]"),
      item("fits", "due: 2027-01-15"),
      item("none", "points: 1"),
    ];
    expect(
      runView(byDue, tasks.fields, items, { today: "2027-01-14" }).items.map((one) => one.title),
    ).toEqual(["fits", "list", "number", "later", "text", "none"]);
  });
});

describe("a board's groups", () => {
  const items = [
    item("Started", "status: In progress\ndue: 2027-01-03"),
    item("Shipped", "status: Shipped"),
    item("Blank", ""),
    item("Finished", "status: Done"),
    item("Also started", "status: In progress\ndue: 2027-01-01"),
    item("Archived", "status: Archived"),
  ];

  test("on a status field: No status, each unlisted value, then the statuses in order", () => {
    const run = runView(view("Board"), tasks.fields, items, { today: "2027-01-14" });
    expect(run.group?.field).toBe("status");
    expect(
      run.group?.groups.map((group) => [group.value, group.listed, titlesAt(group.paths)]),
    ).toEqual([
      [null, false, ["Blank"]],
      ["Archived", false, ["Archived"]],
      ["Shipped", false, ["Shipped"]],
      ["Not started", true, []],
      ["In progress", true, ["Also started", "Started"]],
      ["Done", true, ["Finished"]],
    ]);
    expect(run.group?.groups[4]?.choice).toEqual({
      name: "In progress",
      group: "in-progress",
      color: "blue",
    });
    // Every item that passes the filter is in one group, and the view's own order is kept.
    expect(run.items.map((found) => found.title)).toEqual([
      "Also started",
      "Archived",
      "Blank",
      "Finished",
      "Shipped",
      "Started",
    ]);
  });

  test("cards in a column follow the view's sort", () => {
    const board: CollectionView = {
      ...view("Board"),
      sort: [{ field: "due", order: "ascending" }],
    };
    const run = runView(board, tasks.fields, items, { today: "2027-01-14" });
    expect(titlesAt(run.group?.groups[4]?.paths)).toEqual(["Also started", "Started"]);
  });

  test("with no `group`, the first status field, else the first single choice field", () => {
    const board: CollectionView = { ...view("Board"), group: null };
    expect(runView(board, tasks.fields, items, { today: "2027-01-14" }).group?.field).toBe(
      "status",
    );
    const noStatus = tasks.fields.filter((field) => field.type !== "status");
    const run = runView(
      board,
      noStatus,
      [item("High", "priority: High", { ...tasks, fields: noStatus })],
      {
        today: "2027-01-14",
      },
    );
    expect(run.group?.field).toBe("priority");
    expect(run.group?.groups.map((group) => group.value)).toEqual(["Low", "Medium", "High", null]);
  });

  test("with neither field, it asks which field to use", () => {
    const plain = tasks.fields.filter(
      (field) => field.type !== "status" && field.type !== "single-choice",
    );
    const run = runView({ ...view("Board"), group: null }, plain, items, { today: "2027-01-14" });
    expect(run.group).toBeNull();
    expect(run.needsGroupField).toBe(true);
    expect(run.items).toHaveLength(items.length);
  });

  test("a value that isn't one choice goes with the empty ones", () => {
    const run = runView(view("Board"), tasks.fields, [item("List", "status: [Done, Shipped]")], {
      today: "2027-01-14",
    });
    const empty = run.group?.groups.find((group) => group.value === null);
    expect(titlesAt(empty?.paths)).toEqual(["List"]);
  });

  test("a list or table groups only when its view says so", () => {
    expect(runView(view("All"), tasks.fields, items, { today: "2027-01-14" }).group).toBeNull();
    const grouped = runView({ ...view("All"), group: "priority" }, tasks.fields, items, {
      today: "2027-01-14",
    });
    expect(grouped.group?.field).toBe("priority");
    expect(grouped.needsGroupField).toBe(false);
  });
});

// A status field whose choices aren't written in their groups' order.
const MIXED = readCollection(
  parseFrontmatter(`---
nido:
  schema: nido.page.v1
  collection:
    fields:
      stage:
        type: status
        choices:
          - {name: Shipped, group: done}
          - {name: Idea, group: to-do}
          - {name: Doing, group: in-progress}
          - {name: Dropped, group: done}
          - {name: Next, group: to-do}
    views:
      - {name: Board, layout: board}
---
`),
)!;

describe("a status field written out of its groups' order", () => {
  const items = ["Shipped", "Idea", "Doing", "Dropped", "Next", "Parked"].map((stage) =>
    item(stage, `stage: ${stage}`, MIXED),
  );
  const withBlank = [...items, item("Blank", "", MIXED)];

  test("sorts by group, To do to Done, then by place in the group", () => {
    const run = (order: "ascending" | "descending") =>
      runView(
        { ...MIXED.views[0]!, layout: "table", sort: [{ field: "stage", order }] },
        MIXED.fields,
        withBlank,
        {
          today: "2027-01-14",
        },
      ).items.map((found) => found.title);
    expect(run("ascending")).toEqual([
      "Idea",
      "Next",
      "Doing",
      "Shipped",
      "Dropped",
      "Parked",
      "Blank",
    ]);
    expect(run("descending")).toEqual([
      "Dropped",
      "Shipped",
      "Doing",
      "Next",
      "Idea",
      "Parked",
      "Blank",
    ]);
  });

  test("a board's columns: No status, unlisted, then To do, In progress and Done", () => {
    const run = runView(MIXED.views[0]!, MIXED.fields, withBlank, { today: "2027-01-14" });
    expect(run.group?.groups.map((group) => group.value)).toEqual([
      null,
      "Parked",
      "Idea",
      "Next",
      "Doing",
      "Shipped",
      "Dropped",
    ]);
  });
});

describe("the day and the week's start a view runs with", () => {
  const run = (options: RunViewOptions) => () =>
    runView(filtered(all()), tasks.fields, [], options);

  test("today must be a calendar date, even when no filter needs it", () => {
    for (const today of [
      "garbage",
      "2027-13-45",
      "2027-02-30",
      "2027-1-4",
      "",
      "2027-01-14T10:00:00Z",
    ]) {
      expect(run({ today })).toThrow(RangeError);
    }
    expect(run({ today: "2027-01-14" })).not.toThrow();
  });

  test("the week starts on a whole day from 0, Sunday, to 6, Saturday", () => {
    for (const weekStartsOn of [-1, 7, 9, 1.5, Number.NaN]) {
      expect(run({ today: "2027-01-14", weekStartsOn })).toThrow(RangeError);
      expect(() => weekOf("2027-01-14", weekStartsOn)).toThrow(RangeError);
    }
    // A caller outside TypeScript can send null, which isn't "no day given".
    const fromJson: RunViewOptions = JSON.parse('{"today": "2027-01-14", "weekStartsOn": null}');
    expect(run(fromJson)).toThrow(RangeError);
    expect(run({ today: "2027-01-14", weekStartsOn: 0 })).not.toThrow();
    expect(run({ today: "2027-01-14", weekStartsOn: 6 })).not.toThrow();
  });
});
