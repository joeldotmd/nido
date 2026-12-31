import type { FieldValue } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import { canBeEdited, fieldText, rangeProblem, typedText } from "./field-text";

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
  it("has the value as the file has it", () => {
    expect(typedText({ kind: "date", date: "2027-01-09" })).toBe("2027-01-09");
    expect(typedText({ kind: "date-range", start: "2027-01-09", end: "2027-01-12" })).toBe(
      "2027-01-09/2027-01-12",
    );
    expect(typedText({ kind: "empty" })).toBe("");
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

describe("rangeProblem", () => {
  it.each<[string, ReturnType<typeof rangeProblem>]>([
    ["2027-01-15/2027-01-20", null],
    ["2027-01-20/2027-01-15", "ends-first"],
    ["2027-01-15/2027-01-20T14:30", "mixed"],
    ["2027-01-15T14:30:00/2027-01-15 14:30", null],
    ["2027-01-15T14:30/2027-01-15T09:00", "ends-first"],
    // Moments with a zone on both ends, and what's written when only one has it.
    ["2027-01-15T14:30Z/2027-01-15T15:00+02:00", "ends-first"],
    ["2027-01-15T14:30Z/2027-01-15T15:00", null],
    ["next week", null],
  ])("finds what's wrong with %s", (written, problem) => {
    expect(rangeProblem(written)).toBe(problem);
  });
});
