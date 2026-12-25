import { describe, expect, test } from "bun:test";
import {
  markdownDestinationPath,
  movedWrittenPath,
  relativeLinkPath,
  wikiTargetParts,
} from "./link-rewrite.js";

describe("rewriting a link's path", () => {
  test("a written path follows the move, with or without `.md`, keeping a trailing `/`", () => {
    const folder = { source: "projects/nido", target: "personal/nido" };
    expect(movedWrittenPath(folder, "projects/nido/plan")).toBe("personal/nido/plan");
    expect(movedWrittenPath(folder, "projects/nido/")).toBe("personal/nido/");
    expect(movedWrittenPath(folder, "projects/nido-old/plan")).toBeNull();
    const file = { source: "notes/plan.md", target: "notes/goals.md" };
    expect(movedWrittenPath(file, "notes/plan")).toBe("notes/goals");
    expect(movedWrittenPath(file, "notes/plan.md")).toBe("notes/goals.md");
  });

  test("a relative path keeps its `./` and trailing `/`", () => {
    expect(relativeLinkPath("a/b", "c/d.md", "../../c/x.md")).toBe("../../c/d.md");
    expect(relativeLinkPath(".", "c/", "./old/")).toBe("./c/");
    expect(relativeLinkPath("c", "c/d.md", "d.md")).toBe("d.md");
  });

  test("a wiki target's spaces and heading stay around its path", () => {
    expect(wikiTargetParts(" a b #Part ")).toEqual({
      lead: " ",
      path: "a b",
      trail: " ",
      heading: "#Part ",
    });
    expect(wikiTargetParts("#Part")).toEqual({ lead: "", path: "", trail: "", heading: "#Part" });
  });

  test("a Markdown destination keeps the segments it had as written, and escapes new ones", () => {
    expect(markdownDestinationPath("new/my plan.md", "old/my%20plan.md", false)).toBe(
      "new/my%20plan.md",
    );
    expect(markdownDestinationPath("a b/x (1)%.md", "x.md", false)).toBe("a%20b/x%20%281%29%25.md");
    expect(markdownDestinationPath("a b/x (1).md", "x.md", true)).toBe("a b/x (1).md");
    expect(markdownDestinationPath("y/x(1).md", "x\\(1\\).md", false)).toBe("y/x\\(1\\).md");
  });
});
