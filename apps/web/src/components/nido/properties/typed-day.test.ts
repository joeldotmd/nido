import { describe, expect, it } from "vitest";
import { typedDay } from "./typed-day";

const read = (typed: string) => typedDay(typed, "2027-05-01");

describe("typedDay", () => {
  it.each([
    ["2027-01-06", "2027-01-06"],
    [" 2027-1-6 ", "2027-01-06"],
    ["Jan 6, 2027", "2027-01-06"],
    ["january 6 2027", "2027-01-06"],
    ["6 Jan. 2027", "2027-01-06"],
    ["Sep 30", "2027-09-30"],
    ["Feb 29, 2028", "2028-02-29"],
  ])("reads %s", (typed, day) => {
    expect(read(typed)).toBe(day);
  });

  it.each(["", "next week", "1/6/2027", "Feb 29, 2027", "2027-13-01", "Foo 6, 2027", "2027"])(
    "doesn't guess at %j",
    (typed) => {
      expect(read(typed)).toBeNull();
    },
  );
});
