import type { FieldType, FieldValue } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import { fieldText } from "./field-text";
import { readFieldText } from "./read-typed";

describe("readFieldText", () => {
  it.each<[FieldType | null, string, unknown]>([
    ["text", " Roses ", "Roses"],
    ["text", "1200", "1200"],
    ["number", "12.5", 12.5],
    ["number", "-3", -3],
    ["date", "2027-01-09", "2027-01-09"],
    ["date", "Jan 9, 2027", "2027-01-09"],
    ["date-time", "Jan 15, 2027, 2:30 PM", "2027-01-15T14:30"],
    ["date-range", "Jan 15, 2027 – Jan 20, 2027", "2027-01-15/2027-01-20"],
    ["date-range", "Jan 15, 2027", "2027-01-15"],
    ["url", "https://example.com/rooms", "https://example.com/rooms"],
    ["email", "sam@example.com", "sam@example.com"],
    ["phone", "+1 555 0100 ext. 12", "+1 555 0100 ext. 12"],
    [null, "x", "x"],
    ["text", "  ", null],
    ["number", "", null],
  ])("reads a %s from %j", (type, typed, value) => {
    expect(readFieldText(type, typed)).toEqual({ value });
  });

  it.each(["about 1200", "1,200", "Infinity", "0x10"])("refuses %s as a number", (typed) => {
    expect(readFieldText("number", typed)).toEqual({
      problem: "Enter a number like 1200",
    });
  });

  it.each<[unknown, string, unknown]>([
    ["next week", " soon ", "soon"],
    [5, "6", 6],
    [true, "False", false],
    [["login", "web"], '["login"]', ["login"]],
    ["2027-01-15", "2027-01-16", { date: "2027-01-16" }],
    ["2027-01-15T10:00:00Z", "2027-01-16T10:00:00Z", { date: "2027-01-16T10:00:00Z" }],
    ["2027-01-15 10:00", "2027-01-16 10:00:00.5+02:00", { date: "2027-01-16 10:00:00.5+02:00" }],
    ["2027-01-15", "Jan 16, 2027", { date: "2027-01-16" }],
    ["2027-01-15", "soon", "soon"],
    [5, "", null],
  ])("keeps the kind of %j, which has no type, for %j", (written, typed, value) => {
    expect(readFieldText(null, typed, { kind: "written", written })).toEqual({ value });
  });

  it.each<[unknown, string, string]>([
    [5, "six", "Enter a number like 1200"],
    ["2027-01-15", "2027-02-31", "Enter a date like Jan 15, 2027"],
    [true, "maybe", "Enter true or false"],
    [["login"], "login, web", 'Enter a list like `["forms", "urgent"]`'],
    [["login"], '["login", 2]', 'Enter a list like `["forms", "urgent"]`'],
  ])("refuses another kind for %j", (written, typed, problem) => {
    expect(readFieldText(null, typed, { kind: "written", written })).toEqual({ problem });
  });

  it.each<[FieldType, string, string]>([
    ["date", "next week", "Enter a date like Jan 15, 2027"],
    ["date-time", "Jan 15, 2027", "Enter a time like 2:30 PM"],
    ["date-range", "Jan 20, 2027 – Jan 15, 2027", "The end comes before the start"],
    ["date-range", "Jan 15, 2027 – Jan 20, 2027, 2:30 PM", "Add a time to both dates or neither"],
    ["url", "example.com", "Enter a link like https://example.com"],
    ["url", "javascript:alert(1)", "Enter a link like https://example.com"],
    ["email", "sam@", "Enter an email like a@b.com"],
    ["phone", "call me", "Enter a number like +1 555 0100"],
  ])("refuses a %s from %j", (type, typed, reason) => {
    expect(readFieldText(type, typed)).toMatchObject({ problem: reason });
  });

  it.each(["2027-01-15T14:30:45Z", "2027-01-15 14:30:45+05:30", "2027-01-15T14:30:45.5-08:00"])(
    "keeps the seconds and time zone of %s",
    (dateTime) => {
      const saved: FieldValue = { kind: "date-time", dateTime };
      const shown = fieldText(saved);
      expect(readFieldText("date-time", shown, saved)).toEqual({ value: dateTime });
      const later = shown.replace(/:(\d)\d/u, ":$11");
      expect(readFieldText("date-time", later, saved)).toEqual({
        value: dateTime.replace(":30:45", ":31:45"),
      });
    },
  );

  it("changes a date and time with no type as it's shown", () => {
    const saved: FieldValue = { kind: "written", written: "2027-01-15T14:30:45" };
    expect(fieldText(saved)).toMatch(/^Jan 15, 2027, 2:30\sPM$/u);
    expect(readFieldText(null, "Jan 16, 2027, 9 AM", saved)).toEqual({
      value: { date: "2027-01-16T09:00:45" },
    });
  });

  it("keeps an end of a range that wasn't changed as the file has it", () => {
    const saved: FieldValue = {
      kind: "date-range",
      start: "2027-01-15T14:30:45Z",
      end: "2027-01-16T09:00Z",
    };
    const [start = ""] = fieldText(saved).split(" – ");
    expect(readFieldText("date-range", `${start} – 2027-01-17T09:00Z`, saved)).toEqual({
      value: "2027-01-15T14:30:45Z/2027-01-17T09:00Z",
    });
  });
});
