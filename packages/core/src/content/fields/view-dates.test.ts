import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection, type Collection } from "./collection.js";
import { readPageFields } from "./page-fields.js";
import { runView, type RunViewOptions } from "./view-run.js";

/** A Collection with `fields`, and one view, V, with `settings`. */
function collectionOf(fields: string[], settings: string): Collection {
  const text = [
    "---",
    "nido:",
    "  schema: nido.page.v1",
    "  collection:",
    "    fields:",
    ...fields.map((field) => `      ${field}`),
    "    views:",
    `      - {name: V, ${settings}}`,
    "---",
    "",
  ].join("\n");
  const read = readCollection(parseFrontmatter(text))!;
  expect(read.issues).toEqual([]);
  return read;
}

const STATUS =
  "status: {type: status, choices: [{name: Open, group: to-do}, {name: Done, group: done}]}";
const DATES = ["start: {type: date}", "due: {type: date}", STATUS];

/** Runs V over `items`, each a title and its frontmatter. */
function run(
  collection: Collection,
  items: Record<string, string>,
  options: Partial<RunViewOptions> = {},
) {
  const read = Object.entries(items).map(([title, frontmatter]) => {
    const page = parseFrontmatter(`---\ntitle: ${title}\n${frontmatter}\n---\n`);
    return { path: title, title, ...readPageFields(page, collection) };
  });
  return runView(collection.views[0]!, collection.fields, read, {
    today: "2027-01-14",
    ...options,
  });
}

const JANUARY = { first: "2027-01-01", last: "2027-01-31" };

describe("a calendar's date property", () => {
  const picked = (fields: string[], settings = "layout: calendar") => {
    const { dates, needsDateField } = run(collectionOf(fields, settings), {});
    return needsDateField ? "asks" : dates?.fields;
  };

  test("is the view's `date`", () => {
    expect(picked(DATES, "layout: calendar, date: start")).toEqual(["start"]);
  });

  test("without one is Due, in capitals or not, when it holds dates", () => {
    expect(picked(DATES)).toEqual(["due"]);
    expect(picked(["start: {type: date}", "DUE: {type: date-time}"])).toEqual(["DUE"]);
    expect(picked(["start: {type: date}", "Due: {type: date-range}"])).toEqual(["Due"]);
  });

  test("else is the first that holds dates, and with none it asks", () => {
    expect(picked(["due: {type: text}", "trip: {type: date-range}", "on: {type: date}"])).toEqual([
      "trip",
    ]);
    expect(picked(["due: {type: text}"])).toBe("asks");
  });
});

describe("a timeline's date properties", () => {
  const picked = (fields: string[], settings = "layout: timeline") => {
    const { dates, needsDateField } = run(collectionOf(fields, settings), {});
    return needsDateField ? "asks" : dates?.fields;
  };
  const TRIP = "trip: {type: date-range}";

  test("are the view's `dates`: two, or one range", () => {
    expect(picked([...DATES, TRIP], "layout: timeline, dates: [due, start]")).toEqual([
      "due",
      "start",
    ]);
    expect(picked([...DATES, TRIP], "layout: timeline, dates: [trip]")).toEqual(["trip"]);
  });

  test("without them are Start and Due, in capitals or not, when both hold single dates", () => {
    expect(picked([TRIP, "Due: {type: date-time}", "START: {type: date}"])).toEqual([
      "START",
      "Due",
    ]);
  });

  test("else are the first range, and with none it asks", () => {
    expect(picked(["start: {type: date}", "due: {type: date-range}", TRIP])).toEqual(["due"]);
    expect(picked(["due: {type: date}", "on: {type: date}"])).toBe("asks");
  });
});

test("only a calendar or a timeline places its items by date", () => {
  for (const layout of ["list", "table", "board"]) {
    const found = run(
      collectionOf(DATES, `layout: ${layout}, date: due, dates: [start, due]`),
      { Later: "due: 2027-03-01" },
      { days: JANUARY },
    );
    expect(found.dates).toBeNull();
    expect(found.needsDateField).toBe(false);
    expect(found.items.map((item) => item.title)).toEqual(["Later"]);
  }
});

describe("a calendar's items", () => {
  const TRIPS = collectionOf(["due: {type: date-range}", STATUS], "layout: calendar");

  test("have their first and last day, a time's day as written, and those with no date are apart", () => {
    const times = collectionOf(["due: {type: date-time}"], "layout: calendar");
    expect(run(times, { A: "due: 2027-01-14T23:30-08:00", B: "" }).dates).toEqual({
      fields: ["due"],
      placed: [{ path: "A", first: "2027-01-14", last: "2027-01-14" }],
      undated: ["B"],
    });
    expect(run(TRIPS, { A: "due: 2027-01-14/2027-01-16", B: "due: 2027-01-20" }).dates).toEqual({
      fields: ["due"],
      placed: [
        { path: "A", first: "2027-01-14", last: "2027-01-16" },
        { path: "B", first: "2027-01-20", last: "2027-01-20" },
      ],
      undated: [],
    });
  });

  const ITEMS = {
    Before: "due: 2026-12-30/2026-12-31",
    Into: "due: 2026-12-30/2027-01-01",
    Over: "due: 2026-12-01/2027-03-01",
    Within: "due: 2027-01-14",
    Out: "due: 2027-01-31/2027-02-03",
    After: "due: 2027-02-01",
    None: "",
  };

  test("between two days are those with any day between them, and all with no date", () => {
    const found = run(TRIPS, ITEMS, { days: JANUARY });
    expect(found.items.map((item) => item.title)).toEqual([
      "Into",
      "None",
      "Out",
      "Over",
      "Within",
    ]);
    expect(found.dates?.placed.map((item) => item.path)).toEqual(["Into", "Out", "Over", "Within"]);
    expect(found.dates?.undated).toEqual(["None"]);
  });

  test("are all of them without the days", () => {
    expect(run(TRIPS, ITEMS).items).toHaveLength(7);
  });

  test("with a date that can't be read are among those with no date, with the issue", () => {
    const found = run(
      TRIPS,
      { A: "due: soon", B: "due: 2027-01-20/2027-01-10" },
      { days: JANUARY },
    );
    expect(found.dates?.placed).toEqual([]);
    expect(found.dates?.undated).toEqual(["A", "B"]);
    expect(found.items.map((item) => item.issues.length)).toEqual([1, 1]);
  });

  test("follow the view's filter, sort and groups, those with no date too", () => {
    const found = run(
      collectionOf(
        DATES,
        "layout: calendar, group: status, filter: {all: [{field: status, is-not: Done}]}, sort: [{field: start, order: descending}]",
      ),
      {
        A: "start: 2027-01-01",
        B: "start: 2027-01-02\nstatus: Open",
        Finished: "status: Done",
        C: "due: 2027-01-05",
        Far: "due: 2027-05-05\nstatus: Open",
      },
      { days: JANUARY },
    );
    expect(found.items.map((item) => item.title)).toEqual(["B", "A", "C"]);
    expect(found.dates?.undated).toEqual(["B", "A"]);
    expect(found.group?.groups.map((group) => group.paths)).toEqual([["A", "C"], ["B"], []]);
  });

  test("are all kept, and none placed, when it has no date property", () => {
    const found = run(collectionOf([STATUS], "layout: calendar"), { A: "" }, { days: JANUARY });
    expect(found.items).toHaveLength(1);
    expect(found.dates).toBeNull();
    expect(found.needsDateField).toBe(true);
  });
});

describe("a timeline's items by two dates", () => {
  const placed = (frontmatter: string, fields = DATES) => {
    const { dates, items } = run(collectionOf(fields, "layout: timeline"), { A: frontmatter });
    const [item] = dates!.placed;
    return item
      ? [item.first, item.last]
      : { undated: dates!.undated, issues: items[0]!.issues.map((issue) => issue.message) };
  };

  test("run from the first to the second, and one date alone is a single day", () => {
    expect(placed("start: 2027-01-14\ndue: 2027-01-20")).toEqual(["2027-01-14", "2027-01-20"]);
    expect(placed("start: 2027-01-14")).toEqual(["2027-01-14", "2027-01-14"]);
    expect(placed("due: 2027-01-20")).toEqual(["2027-01-20", "2027-01-20"]);
    expect(placed("")).toEqual({ undated: ["A"], issues: [] });
  });

  test("that end before they start are among those with no date, with an issue", () => {
    expect(placed("start: 2027-01-20\ndue: 2027-01-14")).toEqual({
      undated: ["A"],
      issues: ["`due` is before `start`."],
    });
  });

  test("with one that can't be read are among those with no date, with its issue", () => {
    expect(placed("start: soon\ndue: 2027-01-14")).toEqual({
      undated: ["A"],
      issues: ["`start` isn't a date, such as 2027-01-15."],
    });
  });

  test("compare by the day when only one has a time, and by the time when both do", () => {
    const mixed = ["start: {type: date-time}", "due: {type: date}"];
    expect(placed("start: 2027-01-14T14:30\ndue: 2027-01-14", mixed)).toEqual([
      "2027-01-14",
      "2027-01-14",
    ]);
    const times = ["start: {type: date-time}", "due: {type: date-time}"];
    expect(placed("start: 2027-01-14T14:30\ndue: 2027-01-14T09:00", times)).toEqual({
      undated: ["A"],
      issues: ["`due` is before `start`."],
    });
    // The time zones differ, so the end falls two hours later even though the written date is a day
    // earlier.
    expect(placed("start: 2027-01-15T01:00+09:00\ndue: 2027-01-14T18:00Z", times)).toEqual([
      "2027-01-15",
      "2027-01-15",
    ]);
  });

  test("don't change the items given", () => {
    const collection = collectionOf(DATES, "layout: timeline");
    const page = parseFrontmatter("---\nstart: 2027-01-20\ndue: 2027-01-14\n---\n");
    const item = { path: "A", title: "A", ...readPageFields(page, collection) };
    const view = collection.views[0]!;
    runView(view, collection.fields, [item], { today: "2027-01-14" });
    expect(item.issues).toEqual([]);
  });
});

test("the days asked for must be dates, the first no later than the last", () => {
  const collection = collectionOf(DATES, "layout: list");
  for (const days of [
    { first: "2027-02-30", last: "2027-03-01" },
    { first: "2027-01-01", last: "soon" },
    { first: "2027-01-02", last: "2027-01-01" },
  ]) {
    expect(() => run(collection, {}, { days })).toThrow(RangeError);
  }
  expect(() =>
    run(collection, {}, { days: { first: "2027-01-01", last: "2027-01-01" } }),
  ).not.toThrow();
});
