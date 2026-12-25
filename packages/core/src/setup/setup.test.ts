import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join, normalize as normalizePath, resolve } from "node:path";
import { getSetupPreset } from "./presets/index.js";
import { SetupApprovalSchema, SetupDraftSchema } from "./schemas.js";
import { normalizeHomeBasePath, normalizeHomePath, slugifyNestName } from "./path.js";
import { buildApproval } from "./setup.js";

describe("setup presets", () => {
  test("full enables all built-in optional choices", () => {
    const preset = getSetupPreset("full");
    expect(preset.mode).toBe("full");
    expect(preset.nestModules).toEqual({
      projects: true,
      areas: true,
      resources: true,
      journal: true,
    });
    expect(preset.planningTemplates).toEqual([
      "todo",
      "agenda",
      "roadmap",
      "kanban",
      "milestones",
      "timeline",
    ]);
    expect(preset.exampleProjects).toEqual(["software", "general", "research", "lightweight"]);
  });
});

describe("setup schemas", () => {
  test("draft may be temporarily incomplete", () => {
    const draft = SetupDraftSchema.parse({
      homeBasePath: "/tmp",
      nest: { displayName: "sample-nest", purpose: "personal-work" },
    });
    expect(draft.nest.layout).toBeUndefined();
  });

  test("approval records finding ids", () => {
    expect(
      SetupApprovalSchema.parse({
        confirmed: true,
        acknowledgedFindings: ["parent-git-repository:/tmp/nido"],
      }),
    ).toEqual({
      confirmed: true,
      acknowledgedFindings: ["parent-git-repository:/tmp/nido"],
    });
  });

  test("buildApproval helper creates valid SetupApproval conforming to schema", () => {
    const approval = buildApproval(["finding-1"], { "finding-1": "replace-with-nido" });
    expect(approval).toEqual({
      confirmed: true,
      acknowledgedFindings: ["finding-1"],
      resolutions: { "finding-1": "replace-with-nido" },
    });
    expect(SetupApprovalSchema.safeParse(approval).success).toBe(true);
  });
});

describe("setup path and slug helpers", () => {
  test("derives branded Home and avoids nido/nido", () => {
    const base = normalizePath("/home/user/data");
    const home = join(base, "nido");
    expect(normalizeHomeBasePath("/home/user/data")).toEqual({
      basePath: base,
      homePath: home,
    });
    expect(normalizeHomeBasePath("/home/user/data/nido")).toEqual({
      basePath: base,
      homePath: home,
    });
  });

  test("normalizes an existing Home's exact path the same way, however it's written", () => {
    const expected = {
      basePath: normalizePath("/x/nido"),
      homePath: normalizePath("/x/nido/home"),
    };
    expect(normalizeHomePath("/x/nido/home")).toEqual(expected);
    expect(normalizeHomePath("/x/nido/home/")).toEqual(expected);
    const cwd = resolve("/x/nido");
    expect(normalizeHomePath("home", cwd)).toEqual({ basePath: cwd, homePath: join(cwd, "home") });
    expect(normalizeHomePath("~/home").homePath).toBe(join(homedir(), "home"));
    // The same text as normalizeHomeBasePath gives for the same folder.
    expect(normalizeHomePath("/home/user/data/nido").homePath).toBe(
      normalizeHomeBasePath("/home/user/data").homePath,
    );
  });

  test("derives deterministic slug", () => {
    expect(slugifyNestName(" My Personal Stuff ")).toBe("my-personal-stuff");
  });
});
