import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection } from "./collection.js";
import type { CollectionView, FilterGroup, ViewSort } from "./collection-views.js";
import { readPageFields } from "./page-fields.js";
import { runView, type ViewItem } from "./view-run.js";

// This Collection defines date and time, date range, email and phone fields.
const EVENTS = `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      starts: {type: date-time}
      trip: {type: date-range}
      contact: {type: email}
      phone: {type: phone}
    views:
      - name: Today
        layout: list
        filter:
          all:
            - {field: starts, is: today}
            - {field: trip, is-not: overdue}
            - {field: contact, is: ana@example.com}
            - {field: phone, is-not: "+1 555 0100"}
        sort: [{field: starts, order: ascending}, {field: trip, order: descending}]
---
`;

const events = readCollection(parseFrontmatter(EVENTS))!;

/** Read the item fields from the supplied frontmatter. */
function fieldsOf(frontmatter: string) {
  const { data, matter } = parseFrontmatter(`---\n${frontmatter}\n---\n`);
  return readPageFields({ data, matter }, events);
}

const values = (frontmatter: string) =>
  fieldsOf(frontmatter).fields.map((field) => [field.name, field.value]);

const issues = (frontmatter: string) => fieldsOf(frontmatter).issues.map((issue) => issue.message);

function item(title: string, frontmatter: string): ViewItem {
  return { path: `Events/${title}.md`, title, fields: fieldsOf(frontmatter).fields };
}

const table = (filter: FilterGroup | null, sort: ViewSort[] = []): CollectionView => ({
  name: "Test",
  layout: "table",
  filter,
  sort,
  group: null,
  show: [],
});

/** A view with one condition. */
const where = (field: string, op: "is" | "is-not", value: string) =>
  table({ match: "all", parts: [{ field, op, value }] });

/** Run the view with today fixed at 2027-01-14 and return matching titles in view order. */
const run = (view: CollectionView, items: ViewItem[]) =>
  runView(view, events.fields, items, { today: "2027-01-14" }).items.map((found) => found.title);

describe("a Collection's next kinds of field", () => {
  test("are read with the others, and its view's conditions on them too", () => {
    expect(events.issues).toEqual([]);
    expect(events.fields.map((field) => [field.name, field.type])).toEqual([
      ["starts", "date-time"],
      ["trip", "date-range"],
      ["contact", "email"],
      ["phone", "phone"],
    ]);
    expect(events.views[0]?.filter?.parts).toHaveLength(4);
    expect(events.views[0]?.sort).toHaveLength(2);
  });

  test("a phone number in a condition keeps its spelling without quotes", () => {
    const spelled = readCollection(parseFrontmatter(EVENTS.replace('"+1 555 0100"', "+15550100")))!;
    expect(spelled.issues).toEqual([]);
    expect(spelled.views[0]?.filter?.parts[3]).toEqual({
      field: "phone",
      op: "is-not",
      value: "+15550100",
    });
  });

  test("a condition that doesn't fit its field is left out, with an issue", () => {
    const view = readCollection(
      parseFrontmatter(
        EVENTS.replace("{field: starts, is: today}", "{field: starts, is: 2027-01-14T09:00}")
          .replace("{field: trip, is-not: overdue}", "{field: trip, has: x}")
          .replace("{field: contact, is: ana@example.com}", "{field: contact, in-group: done}"),
      ),
    )!;
    expect(view.issues.map((issue) => issue.message)).toEqual([
      "The view Today looks for `starts` to be 2027-01-14T09:00, which isn't a date, today, this-week, or overdue.",
      "The view Today looks for `trip` with `has`, which only a multi choice field takes.",
      "The view Today looks for `contact` with `in-group`, which only a status field takes.",
    ]);
  });
});

describe("a date and time", () => {
  test("reads as written: to the minute, the second or a fraction, with a time zone or not", () => {
    for (const written of [
      "2027-01-15T14:30",
      "2027-01-15T14:30:05",
      "2027-01-15T14:30:05.250",
      "2027-01-15T14:30Z",
      "2027-01-15T14:30:05+05:30",
      "2027-01-15 14:30",
    ]) {
      expect(values(`starts: ${written}`)[0]).toEqual([
        "starts",
        { kind: "date-time", dateTime: written },
      ]);
    }
  });

  test("that isn't one, or isn't on the calendar or the clock, is kept as written", () => {
    for (const written of ["2027-01-15", "2027-02-30T10:00", "2027-01-15T24:00", "14:30", "soon"]) {
      expect(values(`starts: ${written}`)[0]).toEqual(["starts", { kind: "written", written }]);
      expect(issues(`starts: ${written}`)).toEqual([
        "`starts` isn't a date and time, such as 2027-01-15T14:30.",
      ]);
    }
  });
});

describe("a date range", () => {
  test("is its start and end, dates or dates and times, or a start alone", () => {
    expect(values("trip: 2027-01-15/2027-01-20")[1]).toEqual([
      "trip",
      { kind: "date-range", start: "2027-01-15", end: "2027-01-20" },
    ]);
    expect(values("trip: 2027-01-15T09:00/2027-01-15T17:30")[1]).toEqual([
      "trip",
      { kind: "date-range", start: "2027-01-15T09:00", end: "2027-01-15T17:30" },
    ]);
    expect(values("trip: 2027-01-15/2027-01-15")[1]).toEqual([
      "trip",
      { kind: "date-range", start: "2027-01-15", end: "2027-01-15" },
    ]);
    expect(values("trip: 2027-01-15")[1]).toEqual([
      "trip",
      { kind: "date-range", start: "2027-01-15", end: null },
    ]);
  });

  test("whose ends both give a time zone is in order by the moments they name", () => {
    for (const { start, end } of [
      { start: "2027-01-15T10:00+09:00", end: "2027-01-15T09:00Z" },
      { start: "2027-11-07T01:30-04:00", end: "2027-11-07T01:10-05:00" },
    ]) {
      expect(values(`trip: ${start}/${end}`)[1]).toEqual([
        "trip",
        { kind: "date-range", start, end },
      ]);
    }
    expect(issues("trip: 2027-01-15T23:00-08:00/2027-01-16T01:00+09:00")).toEqual([
      "`trip` ends before it starts.",
    ]);
    expect(issues("trip: 2027-01-15 23:00:30.5Z/2027-01-15T23:00:30.25Z")).toEqual([
      "`trip` ends before it starts.",
    ]);
  });

  test("with a time zone on one end only is in order as written", () => {
    expect(issues("trip: 2027-01-15T10:00+09:00/2027-01-15T09:00")).toEqual([
      "`trip` ends before it starts.",
    ]);
    expect(issues("trip: 2027-01-15T09:00/2027-01-15T10:00+09:00")).toEqual([]);
  });

  test("whose ends are the same moment, written with other zeros, is in order", () => {
    for (const [start, end] of [
      ["2027-01-15T10:00:00.000", "2027-01-15T10:00:00"],
      ["2027-01-15T10:00:00.50", "2027-01-15T10:00:00.5"],
      ["2027-01-15 10:00:00.0", "2027-01-15T10:00"],
    ]) {
      expect(issues(`trip: ${start}/${end}`)).toEqual([]);
      expect(issues(`trip: ${end}/${start}`)).toEqual([]);
    }
    // Only zeros at the end of a fraction leave its value as it is.
    expect(issues("trip: 2027-01-15T10:00:00.5/2027-01-15T10:00:00.05")).toEqual([
      "`trip` ends before it starts.",
    ]);
    expect(issues("trip: 2027-01-15T10:00:10/2027-01-15T10:00:01")).toEqual([
      "`trip` ends before it starts.",
    ]);
  });

  test("that ends before it starts, mixes a date with a time, or isn't one is kept as written", () => {
    expect(issues("trip: 2027-01-20/2027-01-15")).toEqual(["`trip` ends before it starts."]);
    for (const written of [
      "2027-01-15/2027-01-20T10:00",
      "2027-01-15 / 2027-01-20",
      "2027-01-15/",
      "next week",
    ]) {
      expect(values(`trip: ${written}`)[1]).toEqual(["trip", { kind: "written", written }]);
      expect(issues(`trip: ${written}`)).toEqual([
        "`trip` isn't a date range, such as 2027-01-15/2027-01-20.",
      ]);
    }
  });
});

describe("an email address and a phone number", () => {
  test("read as written", () => {
    expect(values("contact: ana@example.com\nphone: +1 (555) 010-0100 ext. 12").slice(2)).toEqual([
      ["contact", { kind: "email", email: "ana@example.com" }],
      ["phone", { kind: "phone", phone: "+1 (555) 010-0100 ext. 12" }],
    ]);
  });

  test("a phone number is on one line, with plain spaces", () => {
    for (const phone of ["555\\n0100", "555\\t0100", "555\\_0100", "555\\n ext. 12"]) {
      expect(issues(`phone: "${phone}"`)).toEqual([
        "`phone` isn't a phone number, such as +1 555 0100.",
      ]);
    }
  });

  test("a number keeps its spelling as a phone number", () => {
    expect(values("phone: +15550100")[3]).toEqual(["phone", { kind: "phone", phone: "+15550100" }]);
    expect(values("phone: 0555010")[3]).toEqual(["phone", { kind: "phone", phone: "0555010" }]);
  });

  test("that aren't one are kept as written", () => {
    expect(issues("contact: ana at example\nphone: call me")).toEqual([
      "`contact` isn't an email address, such as name@example.com.",
      "`phone` isn't a phone number, such as +1 555 0100.",
    ]);
  });

  test("that are too long to be one are kept as written, and checked quickly", () => {
    const phone = `${"5".repeat(64_000)}!`;
    const contact = `a@${"x.".repeat(32_000)}@`;
    const started = performance.now();
    expect(issues(`contact: "${contact}"\nphone: "${phone}"`)).toEqual([
      "`contact` isn't an email address, such as name@example.com.",
      "`phone` isn't a phone number, such as +1 555 0100.",
    ]);
    expect(performance.now() - started).toBeLessThan(200);
    expect(issues(`contact: ${"a".repeat(250)}@b.co\nphone: "${"5".repeat(65)}"`)).toHaveLength(2);
    expect(issues(`contact: ${"a".repeat(249)}@b.co\nphone: "${"5".repeat(64)}"`)).toEqual([]);
  });
});

describe("a view on them", () => {
  test("takes a date and time by its day, and a date range by each of its days", () => {
    const items = [
      item("Morning", "starts: 2027-01-14T08:00\ntrip: 2027-01-14/2027-01-20"),
      item("Yesterday", "starts: 2027-01-13T23:59\ntrip: 2027-01-10/2027-01-16"),
      item("Monday", "starts: 2027-01-11 09:00\ntrip: 2027-01-11"),
      item("Next week", "starts: 2027-01-18T09:00\ntrip: 2027-01-18T09:00/2027-01-18T10:00"),
    ];
    expect(run(where("starts", "is", "today"), items)).toEqual(["Morning"]);
    expect(run(where("starts", "is", "this-week"), items)).toEqual([
      "Monday",
      "Morning",
      "Yesterday",
    ]);
    expect(run(where("starts", "is", "2027-01-13"), items)).toEqual(["Yesterday"]);
    // Yesterday's trip is still under way.
    expect(run(where("trip", "is", "overdue"), items)).toEqual(["Monday"]);
    expect(run(where("trip", "is", "today"), items)).toEqual(["Morning", "Yesterday"]);
    expect(run(where("trip", "is", "2027-01-18"), items)).toEqual(["Morning", "Next week"]);
    expect(run(where("trip", "is-not", "this-week"), items)).toEqual(["Next week"]);
  });

  // Today is Thursday, 2027-01-14, in the week from 2027-01-11 to 2027-01-17.
  test.each([
    ["ended yesterday", "2027-01-12/2027-01-13", ["this-week", "overdue"]],
    ["ends today", "2027-01-12/2027-01-14", ["today", "this-week"]],
    ["ended earlier today", "2027-01-13T09:00/2027-01-14T00:00", ["today", "this-week"]],
    ["starts today", "2027-01-14/2027-01-15", ["today", "this-week"]],
    ["starts tomorrow", "2027-01-15/2027-01-16", ["this-week"]],
    ["covers the whole week", "2027-01-01/2027-01-31", ["today", "this-week"]],
    ["ended the day before this week", "2027-01-04/2027-01-10", ["overdue"]],
    ["ended on the week's first day", "2027-01-04/2027-01-11", ["this-week", "overdue"]],
    ["starts on the week's last day", "2027-01-17/2027-01-20", ["this-week"]],
    ["starts the day after this week", "2027-01-18/2027-01-20", []],
    ["has only a start, yesterday", "2027-01-13", ["this-week", "overdue"]],
    ["has only a start, today", "2027-01-14T08:00", ["today", "this-week"]],
    // Its written end day is the day before its written start day, as the time zones differ.
    ["crosses time zones", "2027-01-14T01:00+09:00/2027-01-13T20:00Z", ["today", "this-week"]],
    ["ends before it starts, so it can't be read", "2027-01-15/2027-01-13", []],
  ])("a date range that %s", (_, trip, expected) => {
    const items = [item("Trip", `trip: ${trip}`)];
    const relative = ["today", "this-week", "overdue"];
    const matching = (op: "is" | "is-not") =>
      relative.filter((value) => run(where("trip", op, value), items).length === 1);
    expect(matching("is")).toEqual(expected);
    expect(matching("is-not")).toEqual(relative.filter((value) => !expected.includes(value)));
    // Filtering by today's date should return the same items as filtering by `today`.
    expect(run(where("trip", "is", "2027-01-14"), items)).toEqual(
      run(where("trip", "is", "today"), items),
    );
  });

  test("an email address and a phone number match as written", () => {
    const items = [
      item("Ana", "contact: ana@example.com\nphone: +1 555 0100"),
      item("Bo", "contact: bo@example.com\nphone: +1 555 0199"),
    ];
    expect(run(events.views[0]!, items)).toEqual([]);
    const ana = table({
      match: "all",
      parts: [{ field: "contact", op: "is", value: "ana@example.com" }],
    });
    expect(run(ana, items)).toEqual(["Ana"]);
    const notAna = table({
      match: "all",
      parts: [{ field: "phone", op: "is-not", value: "+1 555 0100" }],
    });
    expect(run(notAna, items)).toEqual(["Bo"]);
    // Neither letter case nor spaces are left aside.
    for (const [field, value] of [
      ["contact", "Ana@example.com"],
      ["phone", "+15550100"],
    ] satisfies [string, string][]) {
      const view = table({ match: "all", parts: [{ field, op: "is", value }] });
      expect(run(view, items)).toEqual([]);
    }
  });

  test("sorts date ranges with the same start by their end", () => {
    const items = [
      item("Long", "trip: 2027-01-12/2027-01-20"),
      item("Short", "trip: 2027-01-12/2027-01-13"),
      item("Middle", "trip: 2027-01-12/2027-01-15"),
    ];
    expect(run(table(null, [{ field: "trip", order: "ascending" }]), items)).toEqual([
      "Short",
      "Middle",
      "Long",
    ]);
  });

  test("sorts a date and time by its moment as written, and a date range by its start", () => {
    const items = [
      item("Noon", "starts: 2027-01-14T12:00\ntrip: 2027-01-12/2027-01-13"),
      item("Seconds", "starts: 2027-01-14T08:00:30\ntrip: 2027-01-12T09:00/2027-01-12T10:00"),
      item("Early", "starts: 2027-01-14 08:00\ntrip: 2027-01-12"),
      item("Day before", "starts: 2027-01-13T23:00\ntrip: 2027-01-14/2027-01-15"),
      item("None", ""),
    ];
    expect(run(table(null, [{ field: "starts", order: "ascending" }]), items)).toEqual([
      "Day before",
      "Early",
      "Seconds",
      "Noon",
      "None",
    ]);
    // For equal starts, an open range comes first. Dates sort before times on the same day.
    // Empty values come last in both directions.
    expect(run(table(null, [{ field: "trip", order: "ascending" }]), items)).toEqual([
      "Early",
      "Noon",
      "Seconds",
      "Day before",
      "None",
    ]);
    expect(run(table(null, [{ field: "trip", order: "descending" }]), items)).toEqual([
      "Day before",
      "Seconds",
      "Noon",
      "Early",
      "None",
    ]);
  });
});
