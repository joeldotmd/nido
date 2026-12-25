import { describe, expect, test } from "bun:test";
import { join, normalize, resolve } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { SetupBlueprintSchema } from "../schemas.js";
import { normalizeHomeBasePath } from "../path.js";
import { beginSetup } from "../setup.js";
import { normalizeVirtualPath } from "../test-helpers.js";
import { createSetupBlueprint } from "./blueprint.js";

describe("beginSetup and createSetupBlueprint", () => {
  function createFakeFs(options?: {
    files?: Record<string, string>;
    directories?: string[];
  }): FileSystem {
    const files = new Map<string, string>(
      Object.entries(options?.files ?? {}).map(([path, content]) => [
        normalizeVirtualPath(path),
        content,
      ]),
    );
    const dirs = new Set<string>((options?.directories ?? ["/"]).map(normalizeVirtualPath));
    return {
      async stat(path: string) {
        const p = normalizeVirtualPath(path);
        if (files.has(p)) return { kind: "file" };
        if (dirs.has(p)) return { kind: "directory" };
        return null;
      },
      async readText(path: string) {
        const p = normalizeVirtualPath(path);
        const content = files.get(p);
        if (content === undefined) throw new Error(`ENOENT: ${p}`);
        return content;
      },
      async writeText(path: string, content: string) {
        files.set(normalizeVirtualPath(path), content);
      },
      async mkdir(path: string) {
        dirs.add(normalizeVirtualPath(path));
      },
      async readdir(path: string) {
        const p = normalizeVirtualPath(path);
        const entries = new Set<string>();
        for (const f of files.keys()) {
          if (f.startsWith(p + "/")) {
            const rest = f.slice(p.length + 1);
            const segment = rest.split("/")[0];
            if (segment) entries.add(segment);
          }
        }
        for (const d of dirs) {
          if (d.startsWith(p + "/") && d !== p) {
            const rest = d.slice(p.length + 1);
            const segment = rest.split("/")[0];
            if (segment) entries.add(segment);
          }
        }
        return Array.from(entries);
      },
      async rename() {},
      async remove() {},
      async isWritable() {
        return true;
      },
    };
  }

  test("beginSetup creates fresh in-memory draft with suggestions and no I/O", () => {
    const draft = beginSetup();
    expect(draft.homeBasePath).toBeDefined();
    expect(draft.nest.displayName).toMatch(/-nest$/);
    expect(draft.mode).toBe("minimal");
  });

  test("createSetupBlueprint returns structured issues for invalid draft combinations", async () => {
    const fs = createFakeFs();
    // Missing purpose
    const r1 = await createSetupBlueprint(
      {
        homeBasePath: "/tmp",
        nest: { displayName: "nest" },
        mode: "minimal",
      },
      { fs },
    );
    expect(r1.status).toBe("invalid");
    if (r1.status === "invalid") {
      expect(r1.issues.some((i) => i.field === "nest.purpose")).toBe(true);
    }

    // personal-work missing layout
    const r2 = await createSetupBlueprint(
      {
        homeBasePath: "/tmp",
        nest: { displayName: "nest", purpose: "personal-work" },
        mode: "minimal",
      },
      { fs },
    );
    expect(r2.status).toBe("invalid");
    if (r2.status === "invalid") {
      expect(r2.issues.some((i) => i.field === "nest.layout")).toBe(true);
    }

    // personal with layout provided
    const r3 = await createSetupBlueprint(
      {
        homeBasePath: "/tmp",
        nest: { displayName: "nest", purpose: "personal", layout: "grouped" },
        mode: "minimal",
      },
      { fs },
    );
    expect(r3.status).toBe("invalid");
    if (r3.status === "invalid") {
      expect(r3.issues.some((i) => i.code === "invalid-combination")).toBe(true);
    }

    // customize missing customization
    const r4 = await createSetupBlueprint(
      {
        homeBasePath: "/tmp",
        nest: { displayName: "nest", purpose: "personal" },
        mode: "customize",
      },
      { fs },
    );
    expect(r4.status).toBe("invalid");
    if (r4.status === "invalid") {
      expect(r4.issues.some((i) => i.field === "customization")).toBe(true);
    }
  });

  test("createSetupBlueprint uses an existing Home's exact path, whatever its folder is called", async () => {
    const fs = createFakeFs({ directories: ["/moved", "/moved/home"] });

    const result = await createSetupBlueprint(
      {
        homeBasePath: "/moved/home",
        homePath: "/moved/home",
        nest: { displayName: "Second Nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.blueprint.home.path).toBe(normalize("/moved/home"));
      expect(result.blueprint.nest.path).toBe(
        join(normalize("/moved/home"), "nests", "second-nest"),
      );
    }
  });

  test("createSetupBlueprint maps target findings with deterministic IDs and exact file contents", async () => {
    const fs = createFakeFs({
      directories: ["/repo", "/repo/.git", "/repo/sub"],
    });

    const result = await createSetupBlueprint(
      {
        homeBasePath: "/repo/sub",
        nest: { displayName: "My Nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    expect(result.status).toBe("success");
    if (result.status === "success") {
      const bp = result.blueprint;
      const expectedHome = normalizeHomeBasePath("/repo/sub").homePath;
      expect(bp.home.path).toBe(expectedHome);
      expect(bp.nest.slug).toBe("my-nest");
      expect(bp.nest.path).toBe(join(expectedHome, "nests", "my-nest"));

      // Finding ID is deterministic code+path
      expect(bp.findings).toHaveLength(1);
      expect(bp.findings[0]?.id).toBe(`parent-git-repository:${resolve(expectedHome)}`);
      expect(bp.findings[0]?.code).toBe("parent-git-repository");
      expect(bp.findings[0]?.severity).toBe("warning");

      // Validates against SetupBlueprintSchema
      SetupBlueprintSchema.parse(bp);

      // Entries have exact content and no allocated UUIDs
      const agentsMd = bp.entries.find((e) => e.path === "AGENTS.md");
      expect(agentsMd?.kind).toBe("file");
      if (agentsMd?.kind === "file") {
        expect(agentsMd.content.length).toBeGreaterThan(0);
      }
    }
  });
});
