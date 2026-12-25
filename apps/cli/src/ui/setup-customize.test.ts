import { describe, expect, it } from "bun:test";
import {
  parseCustomizeSelections,
  renderCustomizeTable,
  type CustomizeTableItem,
} from "./setup-customize.js";

describe("CLI UI: renderCustomizeTable", () => {
  it("renders 2-column table with Module and Status, checkmarks and dashes properly aligned", () => {
    const items: readonly CustomizeTableItem[] = [
      { value: "__all__", label: "Select / deselect all" },
      { value: "projects", label: "Projects (active initiatives)" },
      { value: "areas", label: "Areas (responsibilities)" },
      { value: "resources", label: "Resources (knowledge & docs)" },
      { value: "journal", label: "Daily journal log" },
      { value: "__h_planning__", label: "Planning boards:", disabled: true, isHeader: true },
      { value: "planning:kanban", label: "Kanban (task board)", treePrefix: "  ├─ " },
      { value: "planning:roadmap", label: "Roadmap (high-level)", treePrefix: "  └─ " },
      { value: "__core__", label: "Core (Inbox, Archive, .nido)", disabled: true, isCore: true },
    ];

    const rendered = renderCustomizeTable({
      items,
      selectedKeys: ["projects", "areas", "journal", "planning:kanban"],
      cursor: 1,
    });

    expect(rendered).toContain("Module");
    expect(rendered).toContain("Status");
    expect(rendered).toContain("[ ] Select / deselect all");
    expect(rendered).toContain("[◼] Projects (active initiatives)");
    expect(rendered).toContain("✓ Yes");
    expect(rendered).toContain("— No");
    expect(rendered).toContain("Planning boards:");
    expect(rendered).toContain("  ├─ [◼] Kanban (task board)");
    expect(rendered).toContain("  └─ [ ] Roadmap (high-level)");
    expect(rendered).toContain("[✓] Core (Inbox, Archive, .nido)");
  });

  it("reflects Select All checked when all selectable items are selected", () => {
    const items: readonly CustomizeTableItem[] = [
      { value: "__all__", label: "Select / deselect all" },
      { value: "projects", label: "Projects (active initiatives)" },
      { value: "areas", label: "Areas (responsibilities)" },
    ];

    const rendered = renderCustomizeTable({
      items,
      selectedKeys: ["projects", "areas"],
      cursor: 0,
    });

    expect(rendered).toContain("[◼] Select / deselect all");
  });
});

describe("CLI UI: parseCustomizeSelections", () => {
  it("parses single nest selections correctly", () => {
    const res = parseCustomizeSelections(
      ["projects", "areas", "journal", "planning:kanban", "starter:software"],
      false,
    );
    expect(res.nestModules).toEqual({
      projects: true,
      areas: true,
      resources: false,
    });
    expect(res.journal).toBe(true);
    expect(res.planningTemplates).toEqual(["kanban"]);
    expect(res.exampleProjects).toEqual(["software"]);
  });

  it("parses grouped branch selections correctly", () => {
    const res = parseCustomizeSelections(
      ["personal:projects", "work:resources", "planning:todo"],
      true,
    );
    expect(res.branchModules).toEqual({
      personal: { projects: true, areas: false, resources: false },
      work: { projects: false, areas: false, resources: true },
    });
    expect(res.journal).toBe(false);
    expect(res.planningTemplates).toEqual(["todo"]);
  });
});
