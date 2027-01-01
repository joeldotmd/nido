import type { FieldValue } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import {
  dateFields,
  dateTexts,
  readDateFields,
  readDates,
  type DateTexts,
  type DateType,
} from "./date-fields";

const EMPTY: FieldValue = { kind: "empty" };
const written = (text: string): FieldValue => ({ kind: "written", written: text });
const DATE = "Enter a date like Jan 15, 2027";
const TIME = "Enter a time like 2:30 PM";

describe("dateTexts", () => {
  it.each<[DateType, FieldValue, DateTexts]>([
    ["date", EMPTY, ["", ""]],
    ["date", { kind: "date", date: "2027-01-15" }, ["Jan 15, 2027", ""]],
    ["date", written("next week"), ["next week", ""]],
    ["date-time", written("2027-01-15"), ["Jan 15, 2027", ""]],
    ["date-range", { kind: "date-range", start: "2027-01-15", end: null }, ["Jan 15, 2027", ""]],
    ["date-range", written("2027-01-20/2027-01-15"), ["Jan 20, 2027", "Jan 15, 2027"]],
    ["date-range", written("in May/June"), ["in May/June", ""]],
  ])("splits a %s for its fields: %j", (type, value, texts) => {
    expect(dateTexts(type, value)).toEqual(texts);
  });

  it("splits a date and time", () => {
    const [day, time] = dateTexts("date-time", {
      kind: "date-time",
      dateTime: "2027-01-15 14:30:45",
    });
    expect(day).toBe("Jan 15, 2027");
    expect(time).toMatch(/^2:30\sPM$/u);
  });
});

describe("readDates", () => {
  it.each<[DateType, DateTexts, string | null]>([
    ["date-time", ["", " "], null],
    ["date-time", ["Jan 15, 2027", "2:30 PM"], "2027-01-15T14:30"],
    ["date-time", ["Jan 15, 2027, 2:30 PM", ""], "2027-01-15T14:30"],
    ["date-range", ["Jan 15, 2027", ""], "2027-01-15"],
    ["date-range", ["Dec 30, 2027", "Jan 2, 2028"], "2027-12-30/2028-01-02"],
    ["date-range", ["Jan 15", "Jan 20, 2028"], "2028-01-15/2028-01-20"],
    ["date-range", ["Jan 15, 2027, 2 PM", "4 PM"], "2027-01-15T14:00/2027-01-15T16:00"],
    ["date-range", ["Jan 15, 2027 – Jan 20, 2027", ""], "2027-01-15/2027-01-20"],
  ])("reads a %s from %j", (type, texts, value) => {
    expect(readDates(type, texts, EMPTY)).toEqual({ value });
  });

  it.each<[DateType, DateTexts, string, 0 | 1]>([
    ["date-time", ["soon", "2:30 PM"], DATE, 0],
    ["date-time", ["", "2:30 PM"], DATE, 0],
    ["date-time", ["Jan 15, 2027", ""], TIME, 1],
    ["date-time", ["Jan 15, 2027", "26:00"], TIME, 1],
    ["date-range", ["", "Jan 20, 2027"], DATE, 0],
    ["date-range", ["Jan 15, 2027", "soon"], DATE, 1],
    ["date-range", ["Jan 20, 2027", "Jan 15, 2027"], "The end comes before the start", 1],
    [
      "date-range",
      ["Jan 15, 2027", "Jan 20, 2027, 9 AM"],
      "Add a time to both dates or neither",
      1,
    ],
  ])("says which field of a %s is wrong in %j", (type, texts, problem, at) => {
    expect(readDates(type, texts, EMPTY)).toEqual({ problem, at });
  });

  it("gives a new end the start's time zone, but not its seconds", () => {
    const start = "2027-01-15T14:30:45Z";
    const saved: FieldValue = { kind: "date-range", start, end: null };
    const read = readDates(
      "date-range",
      [dateTexts("date-range", saved)[0], "Jan 20, 2027, 9 AM"],
      saved,
    );
    const [kept, end] = ("value" in read && read.value?.split("/")) || [];
    expect(kept).toBe(start);
    expect(end).toMatch(/^2027-01-\d\dT\d\d:\d\dZ$/u);
  });
});

describe("readDateFields for a range that holds times", () => {
  const saved: FieldValue = {
    kind: "date-range",
    start: "2027-01-15T14:30:45",
    end: "2027-01-20T11:00",
  };
  const { fields, texts } = dateFields("date-range", saved);
  const [start = "", startTime = "", end = "", endTime = ""] = texts;

  it("has a date and a time for each end", () => {
    expect(fields.map(({ name }) => name)).toEqual(["Start", "Start time", "End", "End time"]);
    expect([start, end]).toEqual(["Jan 15, 2027", "Jan 20, 2027"]);
  });

  it.each<[string[], string | null]>([
    [[start, startTime, end, endTime], "2027-01-15T14:30:45/2027-01-20T11:00"],
    [[start, startTime, end, "4"], "2027-01-15T14:30:45/2027-01-20T16:00"],
    [["1/16", startTime, end, endTime], "2027-01-16T14:30:45/2027-01-20T11:00"],
    [[start, "", end, ""], "2027-01-15/2027-01-20"],
    [["Jan 1 – Jan 2, 2027", startTime, end, endTime], "2027-01-01/2027-01-02"],
    [["", "", "", ""], null],
  ])("reads %j", (typed, value) => {
    expect(readDateFields("date-range", typed, saved)).toEqual({ value });
  });

  it.each<[string[], number]>([
    [["soon", startTime, end, endTime], 0],
    [[start, "26:00", end, endTime], 1],
    [[start, startTime, "", endTime], 2],
    [[start, startTime, "Jan 10, 2027", endTime], 2],
    [[start, startTime, end, "soon"], 3],
    [[start, startTime, end, ""], 3],
    [[start, "", end, endTime], 1],
  ])("says which field is wrong in %j", (typed, at) => {
    expect(readDateFields("date-range", typed, saved)).toMatchObject({ at });
  });
});
