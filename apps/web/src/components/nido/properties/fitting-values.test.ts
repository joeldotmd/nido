import { describe, expect, it } from "vitest";
import { fittingValues } from "./fitting-values";

describe("fittingValues", () => {
  it("fits them all when they need no more than the room", () => {
    expect(fittingValues([80, 80, 80], 252, 6)).toBe(3);
    expect(fittingValues([], 0, 6)).toBe(0);
  });

  it("leaves room for the count of those that don't fit", () => {
    expect(fittingValues([80, 80, 80], 251, 6)).toBe(2);
    expect(fittingValues([80, 80, 80], 215, 6)).toBe(1);
  });

  it("always shows the first", () => {
    expect(fittingValues([300, 80], 200, 6)).toBe(1);
  });
});
