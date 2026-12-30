import type { FieldType, FieldValue } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import { canBeEdited, fieldText, readFieldText, typedText } from "./field-text";

describe("fieldText", () => {
  it.each<[FieldValue, string]>([
    [{ kind: "empty" }, ""],
    [{ kind: "text", text: "Photo booth first" }, "Photo booth first"],
    [{ kind: "number", number: 1200 }, "1200"],
    [{ kind: "date", date: "2027-01-09" }, "Jan 9, 2027"],
    [{ kind: "date-range", start: "2027-01-09", end: "2027-01-12" }, "Jan 9, 2027 – Jan 12, 2027"],
    [{ kind: "date-range", start: "2027-01-09", end: null }, "Jan 9, 2027"],
    [{ kind: "url", url: "https://example.com/rooms" }, "https://example.com/rooms"],
    [{ kind: "written", written: "next week" }, "next week"],
    [{ kind: "written", written: ["a", 1] }, '["a",1]'],
  ])("shows %j", (value, text) => {
    expect(fieldText(value)).toBe(text);
  });

  it("shows a date and time as written on the reader's clock", () => {
    const text = fieldText({ kind: "date-time", dateTime: "2027-01-15T14:30" });
    expect(text).toContain("Jan 15, 2027");
    expect(text).toContain("2:30");
  });
});

describe("typedText", () => {
  it("starts an edit from the value as the file has it", () => {
    expect(typedText({ kind: "date", date: "2027-01-09" })).toBe("2027-01-09");
    expect(typedText({ kind: "date-range", start: "2027-01-09", end: "2027-01-12" })).toBe(
      "2027-01-09/2027-01-12",
    );
    expect(typedText({ kind: "empty" })).toBe("");
  });
});

describe("readFieldText", () => {
  it.each<[FieldType | null, string, unknown]>([
    ["text", " Roses ", "Roses"],
    ["text", "1200", "1200"],
    ["number", "12.5", 12.5],
    ["number", "-3", -3],
    ["date", "2027-01-09", "2027-01-09"],
    [null, "x", "x"],
    ["text", "  ", null],
    ["number", "", null],
  ])("reads a %s from %j", (type, typed, value) => {
    expect(readFieldText(type, typed)).toEqual({ value });
  });

  it.each(["about 1200", "1,200", "Infinity", "0x10"])("refuses %s as a number", (typed) => {
    expect(readFieldText("number", typed)).toEqual({ problem: "Enter a number, such as 1200." });
  });

  it.each<[unknown, string, unknown]>([
    ["next week", " soon ", "soon"],
    [5, "6", 6],
    [true, "False", false],
    [["login", "web"], '["login"]', ["login"]],
    ["2027-01-15", "2027-01-16", { date: "2027-01-16" }],
    ["2027-01-15T10:00:00Z", "2027-01-16T10:00:00Z", { date: "2027-01-16T10:00:00Z" }],
    ["2027-01-15 10:00", "2027-01-16 10:00:00.5+02:00", { date: "2027-01-16 10:00:00.5+02:00" }],
    ["2027-01-15", "soon", "soon"],
    [5, "", null],
  ])("keeps the kind of %j, which has no type, for %j", (written, typed, value) => {
    expect(readFieldText(null, typed, { kind: "written", written })).toEqual({ value });
  });

  it.each<[unknown, string, string]>([
    [5, "six", "Enter a number, such as 1200."],
    ["2027-01-15", "2027-02-31", "Enter a date, such as 2027-01-15."],
    [true, "maybe", "Enter true or false."],
    [["login"], "login, web", 'Enter a list of text values, such as ["forms", "urgent"].'],
    [["login"], '["login", 2]', 'Enter a list of text values, such as ["forms", "urgent"].'],
  ])("refuses another kind for %j", (written, typed, problem) => {
    expect(readFieldText(null, typed, { kind: "written", written })).toEqual({ problem });
  });
});

describe("canBeEdited", () => {
  it("is false for a value without a type that can't be saved back as it is", () => {
    const of = (written: unknown) => canBeEdited(null, { kind: "written", written });
    expect(["soon", 5, false, ["a"]].map(of)).toEqual([true, true, true, true]);
    expect([[1, 2], { city: "Rome" }].map(of)).toEqual([false, false]);
    // One with a type is changed to fit it.
    expect(canBeEdited("text", { kind: "written", written: { city: "Rome" } })).toBe(true);
    expect(canBeEdited("multi-choice", { kind: "written", written: "  " })).toBe(true);
  });
});
