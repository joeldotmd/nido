import { describe, expect, it } from "bun:test";
import { renderStructureTree } from "./setup-structure.js";

describe("CLI UI: renderStructureTree", () => {
  it("renders POSIX shared layout tree with Directory structure, / separators, and lowercase names", () => {
    const tree = renderStructureTree("shared", "~/nido/nests/main", "linux");
    expect(tree).toContain("Directory structure:");
    expect(tree).toContain("~/nido/nests/main");
    expect(tree).toContain("projects/");
    expect(tree).toContain("(active initiatives)");
    expect(tree).toContain("areas/");
    expect(tree).toContain("(responsibilities)");
    expect(tree).toContain("resources/");
    expect(tree).toContain("(knowledge & docs)");
    expect(tree).toContain("inbox/");
    expect(tree).toContain("(Auto-added: temporary intake buffer to be organized)");
    expect(tree).toContain("archive/");
    expect(tree).toContain("(Auto-added: inactive & completed items)");
    expect(tree).toContain(".nido/");
    expect(tree).toContain("(System: workspace config & metadata)");
  });

  it("renders Windows shared layout tree with Folder structure, \\ separators, and lowercase names", () => {
    const tree = renderStructureTree("shared", "C:/Users/user/nido/nests/main", "win32");
    expect(tree).toContain("Folder structure:");
    expect(tree).toContain("C:\\Users\\user\\nido\\nests\\main");
    expect(tree).toContain("projects\\");
    expect(tree).toContain("areas\\");
    expect(tree).toContain("resources\\");
    expect(tree).toContain("inbox\\");
    expect(tree).toContain("archive\\");
    expect(tree).toContain(".nido\\");
  });

  it("renders grouped layout tree with personal and work branches on POSIX", () => {
    const tree = renderStructureTree("grouped", "~/nido/nests/main", "linux");
    expect(tree).toContain("Directory structure:");
    expect(tree).toContain("~/nido/nests/main");
    expect(tree).toContain("personal/");
    expect(tree).toContain("work/");
    expect(tree).toContain("projects/");
    expect(tree).toContain("(active initiatives)");
    expect(tree).toContain("areas/");
    expect(tree).toContain("(responsibilities)");
    expect(tree).toContain("resources/");
    expect(tree).toContain("(knowledge & docs)");
    expect(tree).toContain("inbox/");
    expect(tree).toContain("(Auto-added: temporary intake buffer to be organized)");
    expect(tree).toContain("archive/");
    expect(tree).toContain("(Auto-added: completed personal items)");
    expect(tree).toContain("(Auto-added: completed work items)");
    expect(tree).toContain(".nido/");
    expect(tree).toContain("(System: workspace config & metadata)");
  });

  it("renders grouped layout tree with personal and work branches on Windows", () => {
    const tree = renderStructureTree("grouped", "C:/Users/user/nido/nests/main", "win32");
    expect(tree).toContain("Folder structure:");
    expect(tree).toContain("C:\\Users\\user\\nido\\nests\\main");
    expect(tree).toContain("personal\\");
    expect(tree).toContain("work\\");
    expect(tree).toContain("projects\\");
    expect(tree).toContain("areas\\");
    expect(tree).toContain("resources\\");
    expect(tree).toContain("archive\\");
  });
});
