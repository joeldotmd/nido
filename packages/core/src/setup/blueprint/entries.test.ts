import { describe, expect, test } from "bun:test";
import { readNidoPageMetadata } from "../../content/page-metadata.js";
import { createId } from "../../utils/id.js";
import { resolveBlueprintEntries, assertEntryWithinHome } from "./entries.js";
import { resolveSetupSelection } from "./selection.js";

describe("resolveBlueprintEntries and assertEntryWithinHome", () => {
  test("assertEntryWithinHome rejects escaping and absolute paths", () => {
    expect(() => assertEntryWithinHome("/home/user/nido", "/home/user/other")).toThrow("absolute");
    expect(() => assertEntryWithinHome("/home/user/nido", "../outside")).toThrow("escapes");
    expect(() => assertEntryWithinHome("/home/user/nido", "nests/my-nest/inbox")).not.toThrow();
  });

  test("personal minimal produces mandatory + PAR entries without planning, journal, or examples", () => {
    const selection = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "my-nest", purpose: "personal" },
      mode: "minimal",
    });
    const entries = resolveBlueprintEntries({
      homePath: "/tmp/nido",
      nest: { slug: "my-nest", displayName: "my-nest", purpose: "personal" },
      selection,
    });
    const paths = entries.map((e) => e.path);

    // Home level
    expect(paths).toContain(".nido");
    expect(paths).toContain("AGENTS.md");
    expect(paths).toContain("nests");
    expect(paths).toContain("nests/my-nest");

    // Nest mandatory
    expect(paths).toContain("nests/my-nest/inbox");
    expect(paths).toContain("nests/my-nest/archive");
    expect(paths).toContain("nests/my-nest/.nido");
    expect(paths).toContain("nests/my-nest/.nido/brain");

    // Minimal PAR
    expect(paths).toContain("nests/my-nest/projects");
    expect(paths).toContain("nests/my-nest/areas");
    expect(paths).toContain("nests/my-nest/resources");

    // No journal, planning, or examples
    expect(paths).not.toContain("nests/my-nest/journal");
    expect(paths).not.toContain("nests/my-nest/planning");
    expect(paths).not.toContain("nests/my-nest/projects/software");
  });

  test("an existing Archive/ in the Nest's folder is its archive, so no archive/ is added beside it", () => {
    const selection = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "my-nest", purpose: "personal" },
      mode: "minimal",
    });
    const paths = resolveBlueprintEntries({
      homePath: "/tmp/nido",
      nest: { slug: "my-nest", displayName: "my-nest", purpose: "personal" },
      selection,
      topFolders: { inbox: null, archive: "Archive" },
    }).map((e) => e.path);

    expect(paths).toContain("nests/my-nest/Archive");
    expect(paths).not.toContain("nests/my-nest/archive");
    expect(paths).toContain("nests/my-nest/inbox");
  });

  test("personal full produces all modules, planning templates, and example projects with internal planning preserved", () => {
    const selection = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "my-nest", purpose: "personal" },
      mode: "full",
    });
    const entries = resolveBlueprintEntries({
      homePath: "/tmp/nido",
      nest: { slug: "my-nest", displayName: "my-nest", purpose: "personal" },
      selection,
      projectIds: {
        "projects/software": createId(),
        "projects/general": createId(),
        "projects/research": createId(),
        "projects/lightweight": createId(),
      },
    });
    const paths = entries.map((e) => e.path);

    // Journal
    expect(paths).toContain("nests/my-nest/journal");

    // Nest planning
    expect(paths).toContain("nests/my-nest/planning");
    expect(paths).toContain("nests/my-nest/planning/items");
    expect(paths).toContain("nests/my-nest/planning/kanban.md");
    expect(paths).toContain("nests/my-nest/planning/todo.md");

    // Example projects
    expect(paths).toContain("nests/my-nest/projects/software");
    expect(paths).toContain("nests/my-nest/projects/software/page.md");
    expect(paths).toContain("nests/my-nest/projects/software/planning/kanban.md");
    expect(paths).toContain("nests/my-nest/projects/general");
    expect(paths).toContain("nests/my-nest/projects/research");
    expect(paths).toContain("nests/my-nest/projects/lightweight");

    // Verify resolved file content exists
    const softwarePage = entries.find((e) => e.path === "nests/my-nest/projects/software/page.md");
    expect(softwarePage?.kind).toBe("file");
    if (softwarePage?.kind === "file") {
      expect(softwarePage.content).toContain("software project");
      // An example Project's title is made from its name: neither the template's nor a heading.
      expect(softwarePage.content).not.toContain("title:");
      expect(softwarePage.content).not.toContain("# Project Name");
      expect(readNidoPageMetadata(softwarePage.content)).toMatchObject({
        role: "project",
        capabilities: ["planning", "repositories"],
      });
    }
  });

  test("grouped customize produces independent branches and preserves project internal planning without nest planning", () => {
    const selection = resolveSetupSelection({
      homeBasePath: "/tmp",
      nest: { displayName: "pw-nest", purpose: "personal-work", layout: "grouped" },
      mode: "customize",
      customization: {
        branchModules: {
          personal: { projects: true, areas: false, resources: true },
          work: { projects: false, areas: true, resources: false },
        },
        journal: true,
        planningTemplates: [], // No nest planning
        exampleProjects: ["software"], // software project has internal planning
      },
    });
    const entries = resolveBlueprintEntries({
      homePath: "/tmp/nido",
      nest: {
        slug: "pw-nest",
        displayName: "pw-nest",
        purpose: "personal-work",
        layout: "grouped",
      },
      selection,
      projectIds: { "personal/projects/software": createId() },
    });
    const paths = entries.map((e) => e.path);

    // Mandatory grouped branches
    expect(paths).toContain("nests/pw-nest/personal");
    expect(paths).toContain("nests/pw-nest/personal/archive");
    expect(paths).toContain("nests/pw-nest/work");
    expect(paths).toContain("nests/pw-nest/work/archive");

    // Asymmetric branch modules
    expect(paths).toContain("nests/pw-nest/personal/projects");
    expect(paths).not.toContain("nests/pw-nest/personal/areas");
    expect(paths).toContain("nests/pw-nest/personal/resources");

    expect(paths).not.toContain("nests/pw-nest/work/projects");
    expect(paths).toContain("nests/pw-nest/work/areas");
    expect(paths).not.toContain("nests/pw-nest/work/resources");

    // No nest-level planning
    expect(paths).not.toContain("nests/pw-nest/planning");

    // Software example project placed under personal/projects/software with its internal planning
    expect(paths).toContain("nests/pw-nest/personal/projects/software");
    expect(paths).toContain("nests/pw-nest/personal/projects/software/planning/kanban.md");
  });
});
