import { describe, expect, test } from "vitest";
import { storyTimeout } from "../../.storybook/story-limits";

describe("the stories' time limits", () => {
  test("a story gets 60s on CI and 30s elsewhere", () => {
    expect(storyTimeout({ CI: "true" })).toBe(60_000);
    expect(storyTimeout({})).toBe(30_000);
  });
});
