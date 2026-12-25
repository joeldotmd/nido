/// <reference types="@types/bun" />
import { describe, expect, it } from "bun:test";
import { minimalPreset, fullPreset, customizePreset, getSetupPreset } from "./index.js";

describe("setup presets", () => {
  it("verifies minimalPreset configuration", () => {
    expect(minimalPreset.mode).toBe("minimal");
    expect(minimalPreset.nestModules.projects).toBe(true);
    expect(minimalPreset.nestModules.areas).toBe(true);
    expect(minimalPreset.nestModules.resources).toBe(true);
    expect(minimalPreset.nestModules.journal).toBe(false);
    expect(minimalPreset.planningTemplates).toEqual([]);
    expect(minimalPreset.exampleProjects).toEqual([]);
    expect(minimalPreset.editable).toBe(false);
  });

  it("verifies fullPreset configuration", () => {
    expect(fullPreset.mode).toBe("full");
    expect(fullPreset.nestModules.projects).toBe(true);
    expect(fullPreset.nestModules.areas).toBe(true);
    expect(fullPreset.nestModules.resources).toBe(true);
    expect(fullPreset.nestModules.journal).toBe(true);

    expect(fullPreset.planningTemplates).toEqual([
      "todo",
      "agenda",
      "roadmap",
      "kanban",
      "milestones",
      "timeline",
    ]);

    expect(fullPreset.exampleProjects).toEqual(["software", "general", "research", "lightweight"]);

    expect(fullPreset.editable).toBe(false);
  });

  it("verifies customizePreset configuration and immutability of fullPreset", () => {
    expect(customizePreset.mode).toBe("customize");
    expect(customizePreset.nestModules).toEqual(fullPreset.nestModules);
    expect(customizePreset.planningTemplates).toEqual(fullPreset.planningTemplates);
    expect(customizePreset.exampleProjects).toEqual(fullPreset.exampleProjects);
    expect(customizePreset.editable).toBe(true);

    // Verify modifying a cloned customize draft does not mutate fullPreset
    const planningTemplates = [...customizePreset.planningTemplates];
    planningTemplates.pop();
    const draft = {
      ...customizePreset,
      nestModules: { ...customizePreset.nestModules, journal: false },
      planningTemplates,
      exampleProjects: [],
    };

    expect(draft.nestModules.journal).toBe(false);
    expect(fullPreset.nestModules.journal).toBe(true);
    expect(draft.planningTemplates).toHaveLength(5);
    expect(fullPreset.planningTemplates).toHaveLength(6);
    expect(fullPreset.exampleProjects).toHaveLength(4);
  });

  it("verifies getSetupPreset lookup returns correct presets", () => {
    expect(getSetupPreset("minimal")).toBe(minimalPreset);
    expect(getSetupPreset("full")).toBe(fullPreset);
    expect(getSetupPreset("customize")).toBe(customizePreset);

    // Rejects invalid mode without falling back
    expect(() => Reflect.apply(getSetupPreset, undefined, ["invalid"])).toThrow(
      'Unknown setup preset mode: "invalid"',
    );
  });
});
