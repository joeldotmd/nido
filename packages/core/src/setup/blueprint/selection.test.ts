import { describe, expect, test } from "bun:test";
import { resolveSetupSelection } from "./selection.js";

describe("resolveSetupSelection", () => {
  test("minimal mode resolves PAR with no journal, planning, or examples", () => {
    const res = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "personal", purpose: "personal" },
      mode: "minimal",
    });
    expect(res.modules).toEqual({
      kind: "nest",
      projects: true,
      areas: true,
      resources: true,
      journal: false,
    });
    expect(res.planningTemplates).toEqual([]);
    expect(res.exampleProjects).toEqual([]);
  });

  test("full mode resolves all modules, planning, and examples", () => {
    const res = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "work", purpose: "work" },
      mode: "full",
    });
    expect(res.modules).toEqual({
      kind: "nest",
      projects: true,
      areas: true,
      resources: true,
      journal: true,
    });
    expect(res.planningTemplates).toHaveLength(6);
    expect(res.exampleProjects).toHaveLength(4);
  });

  test("grouped customize mode resolves asymmetric branch modules", () => {
    const res = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "pw", purpose: "personal-work", layout: "grouped" },
      mode: "customize",
      customization: {
        branchModules: {
          personal: { projects: true, areas: false, resources: true },
          work: { projects: false, areas: true, resources: false },
        },
        journal: true,
        planningTemplates: ["todo", "kanban"],
        exampleProjects: ["software"],
      },
    });
    expect(res.modules).toEqual({
      kind: "grouped",
      personal: { projects: true, areas: false, resources: true },
      work: { projects: false, areas: true, resources: false },
      journal: true,
    });
    expect(res.planningTemplates).toEqual(["todo", "kanban"]);
    expect(res.exampleProjects).toEqual(["software"]);
  });

  test("standard customize mode resolves nest modules", () => {
    const res = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "p", purpose: "personal" },
      mode: "customize",
      customization: {
        nestModules: { projects: true, areas: true, resources: false },
        journal: false,
        planningTemplates: ["roadmap"],
        exampleProjects: [],
      },
    });
    expect(res.modules).toEqual({
      kind: "nest",
      projects: true,
      areas: true,
      resources: false,
      journal: false,
    });
    expect(res.planningTemplates).toEqual(["roadmap"]);
    expect(res.exampleProjects).toEqual([]);
  });
});
