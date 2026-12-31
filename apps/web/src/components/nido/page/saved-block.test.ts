import { describe, expect, it } from "vitest";
import { runOf } from "./saved-block";

describe("block positions", () => {
  it("derives the parent and range from a top-level or nested block key", () => {
    expect(runOf("b0")).toEqual({ parent: null, from: 0, to: 1 });
    expect(runOf("b12")).toEqual({ parent: null, from: 12, to: 13 });
    expect(runOf("b3.1")).toEqual({ parent: "b3", from: 1, to: 2 });
    expect(runOf("b3.1.10")).toEqual({ parent: "b3.1", from: 10, to: 11 });
  });
});
