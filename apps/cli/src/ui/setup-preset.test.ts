import { describe, expect, it } from "bun:test";
import { renderPresetComparisonTable } from "./setup-preset.js";

describe("CLI UI: renderPresetComparisonTable", () => {
  it("renders comparison table containing key features and unified language", () => {
    const table = renderPresetComparisonTable(0);
    expect(table).toContain("Module");
    expect(table).toContain("Full");
    expect(table).toContain("Minimal");
    expect(table).toContain("Customize");
    expect(table).toContain("Projects (active initiatives)");
    expect(table).toContain("Daily journal log");
    expect(table).toContain("Planning modules");
    expect(table).toContain("Kanban, Roadmap, Agenda");
    expect(table).toContain("Starter Projects");
    expect(table).toContain("Software, Research, General");
    expect(table).toContain("Core (Inbox, Archive, .nido)");
    expect(table).toContain("All");
    expect(table).toContain("None");
    expect(table).toContain("Configure");
    expect(table).toContain("Required");
    expect(table).toContain("Edit");
    expect(table).toContain("No");
    expect(table).toContain("Yes");
  });
});
