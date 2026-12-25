import { describe, expect, test } from "bun:test";
import { countTests, formatTestSplit, testLevel } from "./test-split.js";

describe("test levels by file name", () => {
  test("reads the level from the file name", () => {
    expect(testLevel("packages/core/src/content/read.test.ts")).toBe("unit");
    expect(testLevel("apps/web/src/app.test.tsx")).toBe("unit");
    expect(testLevel("apps/api/src/index.integration.test.ts")).toBe("integration");
    expect(testLevel("e2e/journeys/browse.e2e.ts")).toBe("end-to-end");
    expect(testLevel("apps/web/src/button.stories.tsx")).toBeUndefined();
    expect(testLevel("apps/web/src/browse.e2e.ts")).toBeUndefined();
  });

  test("counts each test call and each table once, but not a regex test", () => {
    const source = [
      'test("a", () => expect(/x/.test("x")).toBe(true));',
      'it("b", () => {});',
      'test.each([1, 2])("c %i", () => {});',
      'test.skipIf(isRoot)("d", () => {});',
    ].join("\n");
    expect(
      countTests([
        { path: "a.test.ts", source },
        { path: "b.integration.test.ts", source: 'test("e", () => {});' },
        { path: "README.md", source: 'test("f", () => {});' },
      ]),
    ).toEqual({ unit: 4, integration: 1, "end-to-end": 0 });
  });
});

describe("the printed split", () => {
  test("prints only the split when every level is within its band", () => {
    expect(formatTestSplit({ unit: 412, integration: 122, "end-to-end": 46 })).toEqual([
      "Tests by level: unit 71% (412) · integration 21% (122) · end-to-end 8% (46). Target band: unit 60–80%, integration 15–30%, end-to-end 5–15%.",
    ]);
  });

  test("warns for each level outside its band", () => {
    expect(formatTestSplit({ unit: 80, integration: 12, "end-to-end": 8 }).slice(1)).toEqual([
      "Warning: integration is 12%, below the 15–30% band. Explain why in your report and what you'll do.",
    ]);
    expect(formatTestSplit({ unit: 90, integration: 10, "end-to-end": 0 }).slice(1)).toEqual([
      "Warning: unit is 90%, above the 60–80% band. Explain why in your report and what you'll do.",
      "Warning: integration is 10%, below the 15–30% band. Explain why in your report and what you'll do.",
      "Warning: end-to-end is 0%, below the 5–15% band. Explain why in your report and what you'll do.",
    ]);
  });
});
