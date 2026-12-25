import { describe, expect, it } from "vitest";
import { withIndex } from "./SidebarTree";

describe("withIndex", () => {
  const range = { startIndex: 10, endIndex: 12, overscan: 1, count: 40 };

  it("adds a row out of the range, in order", () => {
    expect(withIndex(range, 30)).toEqual([9, 10, 11, 12, 13, 30]);
    expect(withIndex(range, 2)).toEqual([2, 9, 10, 11, 12, 13]);
  });

  it("keeps the range as it is for a row in it, or none", () => {
    expect(withIndex(range, 11)).toEqual([9, 10, 11, 12, 13]);
    expect(withIndex(range, -1)).toEqual([9, 10, 11, 12, 13]);
  });
});
