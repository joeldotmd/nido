import { expect, test } from "bun:test";
import { lineRangeValue } from "./line-range.js";

test("parses a single line number or an inclusive range", () => {
  expect(lineRangeValue("10")).toEqual({ startLine: 10, endLine: 10 });
  expect(lineRangeValue("10-20")).toEqual({ startLine: 10, endLine: 20 });
  expect(lineRangeValue("7-7")).toEqual({ startLine: 7, endLine: 7 });
});

test.each([
  ["ten", "enter a line number or range, such as 10 or 10-20"],
  ["10-", "enter a line number or range, such as 10 or 10-20"],
  ["1.5", "enter a line number or range, such as 10 or 10-20"],
  ["99999999999999999999", "enter a line number or range, such as 10 or 10-20"],
  ["20-10", "put the smaller number first"],
  ["0", "enter 1 or higher"],
  ["0-5", "enter 1 or higher"],
])("explains why --lines %s is invalid", (value, reason) => {
  expect(lineRangeValue(value)).toEqual({
    problem: `Unable to use \`--lines ${value}\`: ${reason}.`,
  });
});
