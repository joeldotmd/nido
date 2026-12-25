import { describe, expect, test } from "bun:test";
import { compareGroupPaths, groupName, groupPathOf } from "./pages.js";

describe("Page groups", () => {
  test("groups a Page by the folders above its top Page ancestor", () => {
    const pages = new Set(["areas/health", "health", "projects/app"]);
    expect(groupPathOf("areas/notes", pages)).toBe("areas");
    expect(groupPathOf("areas/health/plans/sleep.md", pages)).toBe("areas");
    expect(groupPathOf("health/diet", pages)).toBe(".");
    expect(groupPathOf("top.md", pages)).toBe(".");
    expect(groupPathOf("a/b/c.md", pages)).toBe("a/b");
  });

  test("names a group by its folder's real path, and the Nest top by the Nest's name", () => {
    expect(groupName(".", "test")).toBe("test");
    expect(groupName("flow6/repo-inside", "test")).toBe("flow6/repo-inside");
    expect(groupName("my_code/Web App", "test")).toBe("my_code/Web App");
  });

  test("orders groups as a tree, the Nest top first", () => {
    expect(["b", "a/b", ".", "a", "file10", "file2"].sort(compareGroupPaths)).toEqual([
      ".",
      "a",
      "a/b",
      "b",
      "file2",
      "file10",
    ]);
  });
});
