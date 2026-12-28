import { describe, expect, test } from "bun:test";
import { addDays, addMonths, monthWeeks, weekDay } from "./calendar-days";

describe("days of a calendar", () => {
  test("moves across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-28", 1)).toBe("2027-03-29");
  });

  test("keeps the day of the month where the month has it", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2027-01-15", -1)).toBe("2026-12-15");
  });

  test("covers a month in weeks from Monday to Sunday", () => {
    const weeks = monthWeeks("2027-01-06");
    expect(weeks.map((week) => week[0])).toEqual([
      "2026-12-28",
      "2027-01-04",
      "2027-01-11",
      "2027-01-18",
      "2027-01-25",
    ]);
    expect(weeks.at(-1)?.at(-1)).toBe("2027-01-31");
    expect(weekDay("2027-01-04")).toBe(0);
    // A month that starts on a Monday and fills four weeks.
    expect(monthWeeks("2027-02-10")).toHaveLength(4);
  });
});
