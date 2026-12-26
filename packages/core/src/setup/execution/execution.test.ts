import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createNidoPageDocument, readNidoPageMetadata } from "../../content/page-metadata.js";
import { loadBuiltinTemplates } from "../../templates/loader.js";
import { readTemplatePageBody } from "../../templates/materialize.js";
import { createId } from "../../utils/id.js";
import { getSetupFileDiff } from "../diff.js";
import { normalizeHomeBasePath } from "../path.js";
import { normalizeVirtualPath, partialTargetFindingId } from "../test-helpers.js";
import { createSetupBlueprint } from "../blueprint/blueprint.js";
import type { SetupApproval } from "../types.js";
import { executeSetupBlueprint, type SetupFileSystem } from "./execution.js";

describe("executeSetupBlueprint with fake filesystem", () => {
  function createExecutionFs(initial?: {
    files?: Record<string, string>;
    directories?: string[];
    symlinks?: string[];
    unwritable?: string[];
  }): SetupFileSystem & { files: Map<string, string>; dirs: Set<string>; symlinks: Set<string> } {
    const files = new Map<string, string>(
      Object.entries(initial?.files ?? {}).map(([path, content]) => [
        normalizeVirtualPath(path),
        content,
      ]),
    );
    const dirs = new Set<string>((initial?.directories ?? ["/"]).map(normalizeVirtualPath));
    const symlinks = new Set<string>((initial?.symlinks ?? []).map(normalizeVirtualPath));
    const unwritable = new Set<string>((initial?.unwritable ?? []).map(normalizeVirtualPath));

    return {
      files,
      dirs,
      symlinks,
      async stat(path: string) {
        const p = normalizeVirtualPath(path);
        if (symlinks.has(p)) return { kind: "symlink" };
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
      async rename(from: string, to: string) {
        const f = normalizeVirtualPath(from);
        const t = normalizeVirtualPath(to);
        const val = files.get(f);
        if (val !== undefined) {
          files.delete(f);
          files.set(t, val);
        }
      },
      async remove(path: string) {
        const p = normalizeVirtualPath(path);
        files.delete(p);
        dirs.delete(p);
      },
      async isWritable(path: string) {
        return !unwritable.has(normalizeVirtualPath(path));
      },
      async mkdirExclusive(path: string) {
        const p = normalizeVirtualPath(path);
        if (files.has(p) || dirs.has(p)) {
          throw Object.assign(new Error(`EEXIST: ${p}`), { code: "EEXIST" });
        }
        dirs.add(p);
      },
      async writeTextExclusive(path: string, content: string) {
        const p = normalizeVirtualPath(path);
        if (files.has(p) || dirs.has(p)) {
          throw Object.assign(new Error(`EEXIST: ${p}`), { code: "EEXIST" });
        }
        files.set(p, content);
      },
      async removeFile(path: string) {
        files.delete(normalizeVirtualPath(path));
      },
      async removeDirectory(path: string) {
        const p = normalizeVirtualPath(path);
        if ([...files.keys(), ...dirs].some((entry) => entry.startsWith(`${p}/`))) {
          throw Object.assign(new Error(`ENOTEMPTY: ${p}`), { code: "ENOTEMPTY" });
        }
        dirs.delete(p);
      },
      // No symlinks resolve in this file system: a path is its own real path.
      async realpath(path: string) {
        return normalizeVirtualPath(path);
      },
    };
  }

  test("blocks if confirmation or warning acknowledgment is missing", async () => {
    const fs = createExecutionFs({ directories: ["/repo", "/repo/.git", "/repo/sub"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/repo/sub",
        nest: { displayName: "nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    if (bpResult.status !== "success") throw new Error("blueprint creation failed");
    const bp = bpResult.blueprint;

    // Warning not acknowledged
    const approvalMissingAck: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const r1 = await executeSetupBlueprint(bp, approvalMissingAck, { fs });
    expect(r1.status).toBe("blocked");
    if (r1.status === "blocked") {
      expect(r1.findings.some((f) => f.code === "parent-git-repository")).toBe(true);
    }
  });

  test("executes fresh blueprint successfully, materializing structure and metadata", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    if (bpResult.status !== "success") throw new Error("blueprint creation failed");
    const bp = bpResult.blueprint;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };

    const execResult = await executeSetupBlueprint(bp, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      expect(execResult.result.homePath).toBe(normalizeHomeBasePath("/base").homePath);
      expect(execResult.result.nest.state).toBe("created");
      expect(execResult.result.nest.id).toBeDefined();

      // Verify files materialized
      expect(fs.files.has("/base/nido/AGENTS.md")).toBe(true);
      expect(fs.files.has("/base/nido/.nido/home.json")).toBe(true);
      expect(fs.files.has("/base/nido/nests/my-nest/.nido/nest.json")).toBe(true);

      // Verify transaction removed on completion
      expect(fs.files.has("/base/nido/.nido/setup-transaction.json")).toBe(false);
    }
  });

  test("re-inspects target before mutation and blocks on wrong type or non-nido target", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    if (bpResult.status !== "success") throw new Error("blueprint creation failed");
    const bp = bpResult.blueprint;

    // Before execution, /base/nido appears as a file (wrong type conflict)
    fs.files.set("/base/nido", "blocking file");

    const approval: SetupApproval = { confirmed: true, acknowledgedFindings: [] };
    const r1 = await executeSetupBlueprint(bp, approval, { fs });
    expect(r1.status).toBe("blocked");
    if (r1.status === "blocked") {
      expect(r1.findings.some((f) => f.code === "path-type-conflict")).toBe(true);
    }
  });

  test("ignores unrelated sibling files outside home during execution", async () => {
    const fs = createExecutionFs({
      directories: ["/base"],
      files: { "/base/unrelated-sibling.txt": "hello" },
    });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );

    if (bpResult.status !== "success") throw new Error("blueprint creation failed");
    const approval: SetupApproval = { confirmed: true, acknowledgedFindings: [] };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    expect(fs.files.get("/base/unrelated-sibling.txt")).toBe("hello");
  });

  test("handles file content mismatch with keep, replace, and rename resolutions", async () => {
    async function setupMismatch() {
      const fs = createExecutionFs({ directories: ["/base"] });
      const bpResult = await createSetupBlueprint(
        {
          homeBasePath: "/base",
          nest: { displayName: "my-nest", purpose: "personal" },
          mode: "minimal",
        },
        { fs },
      );
      if (bpResult.status !== "success") throw new Error("blueprint creation failed");
      fs.dirs.add("/base/nido");
      fs.dirs.add("/base/nido/.nido");
      fs.files.set("/base/nido/AGENTS.md", "custom agent rules");
      return { fs, bp: bpResult.blueprint };
    }

    // 1. Unresolved mismatch blocks
    const { fs: fs1, bp: bp1 } = await setupMismatch();
    const approvalNoRes: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const r1 = await executeSetupBlueprint(bp1, approvalNoRes, { fs: fs1 });
    expect(r1.status).toBe("blocked");
    if (r1.status === "blocked") {
      expect(r1.findings.some((f) => f.code === "file-content-mismatch")).toBe(true);
    }

    // 2. keep-existing leaves file untouched
    const { fs: fs2, bp: bp2 } = await setupMismatch();
    const approvalKeep: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId(), "file-content-mismatch:AGENTS.md"],
      resolutions: { "file-content-mismatch:AGENTS.md": "keep-existing" },
    };
    const r2 = await executeSetupBlueprint(bp2, approvalKeep, { fs: fs2 });
    expect(r2.status).toBe("complete");
    expect(fs2.files.get("/base/nido/AGENTS.md")).toBe("custom agent rules");

    // 3. rename-existing creates .bak and writes nido content
    const { fs: fs3, bp: bp3 } = await setupMismatch();
    const approvalRename: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId(), "file-content-mismatch:AGENTS.md"],
      resolutions: { "file-content-mismatch:AGENTS.md": "rename-existing" },
    };
    const r3 = await executeSetupBlueprint(bp3, approvalRename, { fs: fs3 });
    expect(r3.status).toBe("complete");
    if (r3.status === "complete") {
      expect(r3.result.backups).toEqual([
        {
          originalPath: join(normalizeHomeBasePath("/base").homePath, "AGENTS.md"),
          backupPath: join(normalizeHomeBasePath("/base").homePath, "AGENTS.md.bak"),
        },
      ]);
    }
    expect(fs3.files.get("/base/nido/AGENTS.md.bak")).toBe("custom agent rules");
    expect(fs3.files.get("/base/nido/AGENTS.md")).toContain("User-owned context layer");

    // 4. replace-with-nido overwrites directly
    const { fs: fs4, bp: bp4 } = await setupMismatch();
    const approvalReplace: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId(), "file-content-mismatch:AGENTS.md"],
      resolutions: { "file-content-mismatch:AGENTS.md": "replace-with-nido" },
    };
    const r4 = await executeSetupBlueprint(bp4, approvalReplace, { fs: fs4 });
    expect(r4.status).toBe("complete");
    expect(fs4.files.get("/base/nido/AGENTS.md")).toContain("User-owned context layer");
  });

  test("reuses allocated UUIDs across interrupted execution retry", async () => {
    const persistedNestId = createId();
    const fs = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "my-nest",
          nestId: persistedNestId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      expect(execResult.result.nest.id).toBe(persistedNestId);
    }
  });

  test("returns interrupted result on caught native ENOSPC error", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    // Override writeText to simulate native ENOSPC failure after transaction save
    const originalWrite = fs.writeText;
    fs.writeText = async (path: string, content: string) => {
      if (path.endsWith("AGENTS.md")) {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      return originalWrite(path, content);
    };

    const approval: SetupApproval = { confirmed: true, acknowledgedFindings: [] };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("interrupted");
    if (execResult.status === "interrupted") {
      expect(execResult.findings.some((f) => f.message.includes("disk full"))).toBe(true);
    }
    // Transaction file was preserved
    expect(fs.files.has("/base/nido/.nido/setup-transaction.json")).toBe(true);
  });

  test("regression: tampered blueprint ../ entry cannot stat/read/write outside Home", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    // Tamper blueprint with escaping entry
    bpResult.blueprint.entries.push({
      kind: "file",
      path: "../escaped.txt",
      content: "escaped",
    });

    let touchedOutside = false;
    const origStat = fs.stat;
    fs.stat = async (p: string) => {
      if (!p.startsWith("/base/nido")) touchedOutside = true;
      return origStat(p);
    };

    const approval: SetupApproval = { confirmed: true, acknowledgedFindings: [] };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-blueprint");
    }
    expect(touchedOutside).toBe(false);
  });

  test("regression: tampered Nest slug cannot escape Home", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    // Tamper nest slug
    bpResult.blueprint.nest.slug = "../../evil";

    const approval: SetupApproval = { confirmed: true, acknowledgedFindings: [] };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-blueprint");
    }
  });

  test("regression: invalid Nest UUID metadata blocks without overwrite", async () => {
    const invalidNestContent = JSON.stringify({ version: 1, id: "bad-uuid" });
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/my-nest",
        "/base/nido/nests/my-nest/.nido",
      ],
      files: {
        "/base/nido/nests/my-nest/.nido/nest.json": invalidNestContent,
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-identity-metadata");
    }
    // Verify file on disk was NOT overwritten
    expect(fs.files.get("/base/nido/nests/my-nest/.nido/nest.json")).toBe(invalidNestContent);
  });

  test("regression: invalid Project UUID metadata blocks without overwrite", async () => {
    const invalidProjContent = `---\nnido:\n  schema: nido.page.v1\n  id: not-a-uuid\n  role: project\n---\n# Project\n`;
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/my-nest",
        "/base/nido/nests/my-nest/projects",
        "/base/nido/nests/my-nest/projects/software",
      ],
      files: {
        "/base/nido/nests/my-nest/projects/software/page.md": invalidProjContent,
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "full",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-identity-metadata");
    }
    // Verify file on disk was NOT overwritten
    expect(fs.files.get("/base/nido/nests/my-nest/projects/software/page.md")).toBe(
      invalidProjContent,
    );
  });

  test("regression: transaction/on-disk ID mismatch blocks", async () => {
    const onDiskId = createId();
    const txId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/my-nest",
        "/base/nido/nests/my-nest/.nido",
      ],
      files: {
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "my-nest",
          nestId: txId,
          projectIds: {},
        }),
        "/base/nido/nests/my-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: onDiskId,
          displayName: "my-nest",
          purpose: "personal",
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint creation failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-transaction");
      expect(execResult.findings[0]?.message).toContain("does not match");
    }
  });

  test("regression: mismatch is present in SetupBlueprint.findings before execution & Core diff works", async () => {
    const fs = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/AGENTS.md": "# Custom modified AGENTS.md\nExtra content here.\n",
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") throw new Error("blueprint failed");

    // Mismatch present in blueprint findings
    const mismatchFinding = bpResult.blueprint.findings.find(
      (f) => f.id === "file-content-mismatch:AGENTS.md",
    );
    expect(mismatchFinding).toBeDefined();
    expect(mismatchFinding?.code).toBe("file-content-mismatch");
    expect(mismatchFinding?.severity).toBe("warning");

    // Core diff retrieval works for that finding
    const diff = await getSetupFileDiff(fs, bpResult.blueprint, "file-content-mismatch:AGENTS.md");
    expect(diff).not.toBeNull();
    expect(diff?.some((d) => d.added)).toBe(true);
    expect(diff?.some((d) => d.removed)).toBe(true);

    // Non-existent or non-mismatch finding returns null
    const invalidDiff = await getSetupFileDiff(fs, bpResult.blueprint, "random-finding");
    expect(invalidDiff).toBeNull();

    // Traversal / tampered entry throws containment error
    const tamperedBp = {
      ...bpResult.blueprint,
      entries: [
        ...bpResult.blueprint.entries,
        { kind: "file" as const, path: "../outside.txt", content: "outside" },
      ],
    };
    await expect(
      getSetupFileDiff(fs, tamperedBp, "file-content-mismatch:../outside.txt"),
    ).rejects.toThrow("escapes home directory");
  });

  test("regression: selected missing template fails instead of silently omitting it", async () => {
    const fs = createExecutionFs({ directories: ["/base"] });
    // Remove the personal nest template from injected templates
    const templates = (await import("../../templates/loader.js"))
      .loadBuiltinTemplates()
      .filter((t) => !(t.frontmatter.type === "nest" && t.frontmatter.subtype === "personal"));

    await expect(
      createSetupBlueprint(
        {
          homeBasePath: "/base",
          nest: { displayName: "my-nest", purpose: "personal" },
          mode: "minimal",
        },
        { fs, templates },
      ),
    ).rejects.toThrow("Missing built-in Nest template: personal");
  });

  test("regression: transaction for Nest alpha cannot be reused for Nest beta", async () => {
    const alphaId = createId();
    const fs = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "alpha-nest",
          nestId: alphaId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "beta-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings[0]?.code).toBe("invalid-transaction");
      expect(execResult.findings[0]?.message).toContain("alpha-nest");
      expect(execResult.findings[0]?.message).toContain("beta-nest");
    }
  });

  test("regression: Project UUID cannot move across grouped Project paths", async () => {
    const softwareId = createId();
    const nestId = createId();
    const fs = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "my-nest",
          nestId,
          projectIds: {
            "personal/projects/software": softwareId,
          },
        }),
      },
    });

    // Blueprint moves example projects from personal to work:
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "my-nest", purpose: "personal-work", layout: "grouped" },
        mode: "customize",
        customization: {
          branchModules: {
            personal: { projects: false, areas: false, resources: false },
            work: { projects: true, areas: false, resources: false },
          },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      const workSoftwareProj = execResult.result.projects.find((p) =>
        normalizeVirtualPath(p.path).includes("work/projects/software"),
      );
      expect(workSoftwareProj).toBeDefined();
      // Must NOT reuse the old personal/projects/software UUID:
      expect(workSoftwareProj?.id).not.toBe(softwareId);
    }
  });

  // A stopped run whose Nest isn't on the list yet finishes on the next run (the integration tests
  // cover that). A list that has the run's slug or ID for another Nest is refused.
  test.each([
    ["its slug under another ID", "legit-nest", "other-id"],
    ["its ID under another slug", "other-nest", "legit-id"],
  ])(
    "regression: valid existing Home that has a transaction's Nest as %s blocks and preserves Home metadata",
    async (_name, txSlug, idChoice) => {
      const legitNestId = createId();
      const txNestId = idChoice === "legit-id" ? legitNestId : createId();
      const legitHomeMarker = {
        version: 1,
        nests: [{ id: legitNestId, slug: "legit-nest", path: "nests/legit-nest" }],
      };
      const fs = createExecutionFs({
        directories: ["/base", "/base/nido", "/base/nido/.nido"],
        files: {
          "/base/nido/.nido/home.json": JSON.stringify(legitHomeMarker),
          "/base/nido/.nido/setup-transaction.json": JSON.stringify({
            version: 1,
            status: "executing",
            startedAt: "2026-09-05T00:00:00.000Z",
            nestSlug: txSlug,
            nestId: txNestId,
            projectIds: {},
          }),
        },
      });

      const bpResult = await createSetupBlueprint(
        {
          homeBasePath: "/base",
          nest: { displayName: txSlug, purpose: "personal" },
          mode: "minimal",
        },
        { fs },
      );
      if (bpResult.status !== "success") throw new Error("blueprint failed");

      const approval: SetupApproval = {
        confirmed: true,
        acknowledgedFindings: [],
      };

      const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
      expect(execResult.status).toBe("blocked");
      if (execResult.status === "blocked") {
        expect(execResult.findings.map((f) => f.code)).toEqual(["invalid-transaction"]);
      }
      // Home metadata remains untouched
      expect(JSON.parse(fs.files.get("/base/nido/.nido/home.json")!)).toEqual(legitHomeMarker);
    },
  );

  test("regression: legitimate recovery after Home metadata was written but transaction removal failed", async () => {
    const matchedNestId = createId();
    const matchedHomeMarker = {
      version: 1,
      nests: [{ id: matchedNestId, slug: "matched-nest", path: "nests/matched-nest" }],
    };
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/matched-nest",
        "/base/nido/nests/matched-nest/.nido",
      ],
      files: {
        "/base/nido/.nido/home.json": JSON.stringify(matchedHomeMarker),
        "/base/nido/nests/matched-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: matchedNestId,
          displayName: "matched-nest",
          purpose: "personal",
        }),
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "matched-nest",
          nestId: matchedNestId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "matched-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    if (bpResult.status !== "success") throw new Error("blueprint failed");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      expect(execResult.result.nest.id).toBe(matchedNestId);
    }
    // Transaction cleaned up
    expect(fs.files.has("/base/nido/.nido/setup-transaction.json")).toBe(false);
  });

  test("regression: malformed/invalid existing home.json blocks and is never overwritten", async () => {
    // 1. Malformed JSON
    const malformedContent = '{\n  "version": 1,\n  "nests": [ broken json';
    const fsMalformed = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/.nido/home.json": malformedContent,
      },
    });

    const bpMalformed = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "malformed-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: fsMalformed },
    );
    expect(bpMalformed.status).toBe("success");
    if (bpMalformed.status !== "success") return;

    // Blueprint contains blocking invalid-identity-metadata finding
    const invalidFinding = bpMalformed.blueprint.findings.find(
      (f) => f.code === "invalid-identity-metadata" && f.severity === "conflict",
    );
    expect(invalidFinding).toBeDefined();

    // Execution is blocked and preserves exact bytes
    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const rMalformed = await executeSetupBlueprint(bpMalformed.blueprint, approval, {
      fs: fsMalformed,
    });
    expect(rMalformed.status).toBe("blocked");
    if (rMalformed.status === "blocked") {
      expect(rMalformed.findings.some((f) => f.code === "invalid-identity-metadata")).toBe(true);
    }
    expect(fsMalformed.files.get("/base/nido/.nido/home.json")).toBe(malformedContent);

    // 2. Schema-invalid / wrong version
    const invalidSchemaContent = JSON.stringify({ version: 99, nests: "not-an-array" }, null, 2);
    const fsInvalidSchema = createExecutionFs({
      directories: ["/base", "/base/nido", "/base/nido/.nido"],
      files: {
        "/base/nido/.nido/home.json": invalidSchemaContent,
      },
    });

    const bpInvalidSchema = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "invalid-schema-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: fsInvalidSchema },
    );
    expect(bpInvalidSchema.status).toBe("success");
    if (bpInvalidSchema.status !== "success") return;

    expect(
      bpInvalidSchema.blueprint.findings.some(
        (f) => f.code === "invalid-identity-metadata" && f.severity === "conflict",
      ),
    ).toBe(true);

    const rInvalidSchema = await executeSetupBlueprint(bpInvalidSchema.blueprint, approval, {
      fs: fsInvalidSchema,
    });
    expect(rInvalidSchema.status).toBe("blocked");
    expect(fsInvalidSchema.files.get("/base/nido/.nido/home.json")).toBe(invalidSchemaContent);
  });

  test("regression: valid matching recovery preserves all existing Home Nest entries", async () => {
    const txNestId = createId();
    const otherNestId = createId();
    const originalHomeMarker = {
      version: 1,
      nests: [
        { id: txNestId, slug: "recovering-nest", path: "nests/recovering-nest" },
        { id: otherNestId, slug: "other-nest", path: "nests/other-nest" },
      ],
    };
    const originalHomeJson = JSON.stringify(originalHomeMarker, null, 2);

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/recovering-nest",
        "/base/nido/nests/recovering-nest/.nido",
        "/base/nido/nests/other-nest",
      ],
      files: {
        "/base/nido/.nido/home.json": originalHomeJson,
        "/base/nido/nests/recovering-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: txNestId,
          displayName: "recovering-nest",
          purpose: "personal",
        }),
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "recovering-nest",
          nestId: txNestId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "recovering-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // No conflicting existing-nido-home finding
    expect(bpResult.blueprint.findings.some((f) => f.code === "existing-nido-home")).toBe(false);

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");

    // Home marker was NOT overwritten and preserves other-nest intact
    expect(fs.files.get("/base/nido/.nido/home.json")).toBe(originalHomeJson);
    const parsedHome = JSON.parse(fs.files.get("/base/nido/.nido/home.json")!);
    expect(parsedHome.nests.length).toBe(2);
    expect(parsedHome.nests.some((n: { slug: string }) => n.slug === "other-nest")).toBe(true);

    // Transaction removed
    expect(fs.files.has("/base/nido/.nido/setup-transaction.json")).toBe(false);
  });

  test("regression: same Nest UUID with different displayName blocks without overwrite", async () => {
    const nestId = createId();
    const originalNestJson = JSON.stringify(
      {
        version: 1,
        id: nestId,
        displayName: "original-name",
        purpose: "personal",
      },
      null,
      2,
    );

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/nest-slug",
        "/base/nido/nests/nest-slug/.nido",
      ],
      files: {
        "/base/nido/nests/nest-slug/.nido/nest.json": originalNestJson,
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "nest-slug",
          nestId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "nest-slug", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Blueprint has displayName "nest-slug", but on-disk nest has "original-name"
    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings.some((f) => f.code === "invalid-identity-metadata")).toBe(true);
    }
    expect(fs.files.get("/base/nido/nests/nest-slug/.nido/nest.json")).toBe(originalNestJson);
  });

  test("regression: same Nest UUID with different purpose blocks without overwrite", async () => {
    const nestId = createId();
    const originalNestJson = JSON.stringify(
      {
        version: 1,
        id: nestId,
        displayName: "purpose-nest",
        purpose: "community",
      },
      null,
      2,
    );

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/purpose-nest",
        "/base/nido/nests/purpose-nest/.nido",
      ],
      files: {
        "/base/nido/nests/purpose-nest/.nido/nest.json": originalNestJson,
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "purpose-nest",
          nestId,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "purpose-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings.some((f) => f.code === "invalid-identity-metadata")).toBe(true);
    }
    expect(fs.files.get("/base/nido/nests/purpose-nest/.nido/nest.json")).toBe(originalNestJson);
  });

  test("regression: same Nest UUID with different layout blocks without overwrite", async () => {
    const nestId = createId();
    const originalNestJson = JSON.stringify(
      {
        version: 1,
        id: nestId,
        displayName: "layout-nest",
        purpose: "personal-work",
        layout: "shared",
      },
      null,
      2,
    );

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/layout-nest",
        "/base/nido/nests/layout-nest/.nido",
      ],
      files: {
        "/base/nido/nests/layout-nest/.nido/nest.json": originalNestJson,
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "layout-nest",
          nestId,
          projectIds: {},
        }),
      },
    });

    // Blueprint requests grouped layout
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "layout-nest", purpose: "personal-work", layout: "grouped" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings.some((f) => f.code === "invalid-identity-metadata")).toBe(true);
    }
    expect(fs.files.get("/base/nido/nests/layout-nest/.nido/nest.json")).toBe(originalNestJson);
  });

  test("regression: exact Nest metadata reuses without rewrite", async () => {
    const nestId = createId();
    const exactNestJson = JSON.stringify(
      {
        version: 1,
        id: nestId,
        displayName: "exact-nest",
        purpose: "personal",
      },
      null,
      2,
    );

    let writeCount = 0;
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/exact-nest",
        "/base/nido/nests/exact-nest/.nido",
      ],
      files: {
        "/base/nido/nests/exact-nest/.nido/nest.json": exactNestJson,
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "exact-nest",
          nestId,
          projectIds: {},
        }),
      },
    });

    const originalWriteText = fs.writeText.bind(fs);
    fs.writeText = async (path: string, content: string) => {
      if (path.includes("nest.json")) {
        writeCount++;
      }
      return originalWriteText(path, content);
    };

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "exact-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      expect(execResult.result.nest.state).toBe("reused");
      expect(execResult.result.nest.id).toBe(nestId);
    }
    // nest.json was NOT rewritten
    expect(writeCount).toBe(0);
    expect(fs.files.get("/base/nido/nests/exact-nest/.nido/nest.json")).toBe(exactNestJson);
  });

  test("regression: valid Home + same slug but wrong transaction UUID is already blocked in the blueprint", async () => {
    const uuidA = createId();
    const uuidB = createId();

    const homeMarker = {
      version: 1,
      nests: [{ id: uuidA, slug: "same-slug", path: "nests/same-slug" }],
    };

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/same-slug",
      ],
      files: {
        "/base/nido/.nido/home.json": JSON.stringify(homeMarker),
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "same-slug",
          nestId: uuidB,
          projectIds: {},
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "same-slug", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Already blocked before user confirms
    expect(
      bpResult.blueprint.findings.some(
        (f) =>
          (f.code === "invalid-transaction" || f.code === "existing-nido-home") &&
          f.severity === "conflict",
      ),
    ).toBe(true);

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
  });

  test("regression: transaction path is safety-checked immediately before final removal", async () => {
    let removeCalled = false;
    let checkedTxBeforeRemove = false;

    const fs = createExecutionFs({
      directories: ["/base"],
    });

    const originalStat = fs.stat.bind(fs);
    fs.stat = async (path: string) => {
      const res = await originalStat(path);
      if (
        normalizeVirtualPath(path) === "/base/nido/.nido/setup-transaction.json" &&
        !removeCalled
      ) {
        checkedTxBeforeRemove = true;
      }
      return res;
    };

    const originalRemove = fs.remove.bind(fs);
    fs.remove = async (path: string) => {
      if (normalizeVirtualPath(path) === "/base/nido/.nido/setup-transaction.json") {
        removeCalled = true;
        // Verify safety check ran prior to removal invocation
        expect(checkedTxBeforeRemove).toBe(true);
      }
      return originalRemove(path);
    };

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "tx-check-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    expect(removeCalled).toBe(true);
    expect(checkedTxBeforeRemove).toBe(true);

    // Also test: if transaction file becomes a symlink before removal, assertSafeHomePath blocks removal
    let phase = 0;
    const fsSymlinkTx = createExecutionFs({
      directories: ["/base"],
    });
    const origStat2 = fsSymlinkTx.stat.bind(fsSymlinkTx);
    fsSymlinkTx.stat = async (path: string) => {
      if (
        normalizeVirtualPath(path) === "/base/nido/.nido/setup-transaction.json" &&
        fsSymlinkTx.files.has("/base/nido/.nido/setup-transaction.json")
      ) {
        return { kind: "symlink" };
      }
      return origStat2(path);
    };
    let removalAttempted = false;
    const origRemove2 = fsSymlinkTx.remove.bind(fsSymlinkTx);
    fsSymlinkTx.remove = async (path: string): Promise<void> => {
      // Adding the Nest removes its own lock file; only the transaction's removal counts here.
      if (normalizeVirtualPath(path) !== "/base/nido/.nido/setup-transaction.json") {
        return origRemove2(path);
      }
      removalAttempted = true;
      await origStat2(path);
    };

    const bpResult2 = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "symlink-tx-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: fsSymlinkTx },
    );
    if (bpResult2.status !== "success") return;

    const execResult2 = await executeSetupBlueprint(bpResult2.blueprint, approval, {
      fs: fsSymlinkTx,
    });
    expect(execResult2.status).toBe("blocked");
    if (execResult2.status === "blocked") {
      expect(execResult2.findings.some((f) => f.code === "unsafe-symlink")).toBe(true);
    }
    expect(removalAttempted).toBe(false);
  });

  test("regression: existing valid project metadata is reused without rewrite", async () => {
    const nestId = createId();
    const projId = createId();
    const softwareTemplate = loadBuiltinTemplates().find(
      (template) =>
        template.frontmatter.type === "project" && template.frontmatter.subtype === "software",
    );
    if (!softwareTemplate) throw new Error("Missing Software Project template");
    const starter = readTemplatePageBody(softwareTemplate, "page.md") ?? "";
    const exactProjectPage = createNidoPageDocument(projId, starter, {
      role: "project",
      capabilities: softwareTemplate.frontmatter.capabilities,
      tags: softwareTemplate.frontmatter.tags,
      properties: softwareTemplate.frontmatter.properties,
    });

    let projectPageWriteCount = 0;
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/proj-nest",
        "/base/nido/nests/proj-nest/.nido",
        "/base/nido/nests/proj-nest/projects",
        "/base/nido/nests/proj-nest/projects/software",
      ],
      files: {
        "/base/nido/nests/proj-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "proj-nest",
          purpose: "personal",
        }),
        "/base/nido/nests/proj-nest/projects/software/page.md": exactProjectPage,
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "proj-nest",
          nestId,
          projectIds: {
            "projects/software": projId,
          },
        }),
      },
    });

    const originalWriteText = fs.writeText.bind(fs);
    fs.writeText = async (path: string, content: string) => {
      if (normalizeVirtualPath(path).endsWith("projects/software/page.md")) {
        projectPageWriteCount++;
      }
      return originalWriteText(path, content);
    };

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "proj-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");
    if (execResult.status === "complete") {
      const proj = execResult.result.projects.find((p) =>
        normalizeVirtualPath(p.path).endsWith("projects/software"),
      );
      expect(proj).toBeDefined();
      expect(proj?.state).toBe("reused");
      expect(proj?.id).toBe(projId);
    }

    // Canonical page.md was reused without rewrite.
    expect(projectPageWriteCount).toBe(0);
    expect(fs.files.get("/base/nido/nests/proj-nest/projects/software/page.md")).toBe(
      exactProjectPage,
    );
  });

  test("regression: partial target + same Nest UUID + different display name -> createSetupBlueprint contains blocking invalid-identity-metadata", async () => {
    const nestId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/test-nest",
        "/base/nido/nests/test-nest/.nido",
      ],
      files: {
        "/base/nido/nests/test-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "Old Nest Name",
          purpose: "personal",
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "test-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const metadataFinding = bpResult.blueprint.findings.find(
      (f) => f.code === "invalid-identity-metadata" && f.path?.includes("nest.json"),
    );
    expect(metadataFinding).toBeDefined();
    expect(metadataFinding?.severity).toBe("conflict");
  });

  test("regression: partial target + exact Nest metadata -> no false metadata conflict in blueprint", async () => {
    const nestId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/test-nest",
        "/base/nido/nests/test-nest/.nido",
      ],
      files: {
        "/base/nido/nests/test-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "test-nest",
          purpose: "personal",
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "test-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const metadataFinding = bpResult.blueprint.findings.find(
      (f) => f.code === "invalid-identity-metadata" || f.code === "invalid-transaction",
    );
    expect(metadataFinding).toBeUndefined();
  });

  test("regression: partial target + malformed selected Project page.md -> blueprint contains blocking invalid-identity-metadata", async () => {
    const nestId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/proj-nest",
        "/base/nido/nests/proj-nest/.nido",
        "/base/nido/nests/proj-nest/projects",
        "/base/nido/nests/proj-nest/projects/software",
      ],
      files: {
        "/base/nido/nests/proj-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "proj-nest",
          purpose: "personal",
        }),
        "/base/nido/nests/proj-nest/projects/software/page.md":
          "# Not canonical Project metadata\n",
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "proj-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const projFinding = bpResult.blueprint.findings.find(
      (f) => f.code === "invalid-identity-metadata" && f.path?.includes("page.md"),
    );
    expect(projFinding).toBeDefined();
    expect(projFinding?.severity).toBe("conflict");
  });

  test("regression: transaction Project ID mismatch -> blueprint contains blocking invalid-transaction", async () => {
    const nestId = createId();
    const diskProjId = createId();
    const txProjId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/proj-nest",
        "/base/nido/nests/proj-nest/.nido",
        "/base/nido/nests/proj-nest/projects",
        "/base/nido/nests/proj-nest/projects/software",
      ],
      files: {
        "/base/nido/nests/proj-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "proj-nest",
          purpose: "personal",
        }),
        "/base/nido/nests/proj-nest/projects/software/page.md": createNidoPageDocument(
          diskProjId,
          "# Existing Project\n",
          { role: "project" },
        ),
        "/base/nido/.nido/setup-transaction.json": JSON.stringify({
          version: 1,
          status: "executing",
          startedAt: "2026-09-05T00:00:00.000Z",
          nestSlug: "proj-nest",
          nestId,
          projectIds: {
            "projects/software": txProjId,
          },
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "proj-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const txFinding = bpResult.blueprint.findings.find(
      (f) => f.code === "invalid-transaction" && f.path?.includes("page.md"),
    );
    expect(txFinding).toBeDefined();
    expect(txFinding?.severity).toBe("conflict");
  });

  test("regression: execution re-check still catches a metadata change that happens after blueprint creation", async () => {
    const nestId = createId();
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/test-nest",
        "/base/nido/nests/test-nest/.nido",
      ],
      files: {
        "/base/nido/nests/test-nest/.nido/nest.json": JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "test-nest",
          purpose: "personal",
        }),
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "test-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Blueprint was clean of metadata conflicts
    expect(bpResult.blueprint.findings.some((f) => f.code === "invalid-identity-metadata")).toBe(
      false,
    );

    // Now, after blueprint creation, someone tampers with nest.json to change its displayName
    await fs.writeText(
      "/base/nido/nests/test-nest/.nido/nest.json",
      JSON.stringify({
        version: 1,
        id: nestId,
        displayName: "tampered-name",
        purpose: "personal",
      }),
    );

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [partialTargetFindingId()],
    };

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      const conflictFinding = execResult.findings.find(
        (f) => f.code === "invalid-identity-metadata" && f.path?.includes("nest.json"),
      );
      expect(conflictFinding).toBeDefined();
      expect(conflictFinding?.severity).toBe("conflict");
    }
  });

  test("regression: Project page.md symlink during createSetupBlueprint returns typed unsafe-symlink conflict finding", async () => {
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/proj-nest",
        "/base/nido/nests/proj-nest/projects",
        "/base/nido/nests/proj-nest/projects/software",
      ],
      symlinks: ["/base/nido/nests/proj-nest/projects/software/page.md"],
      files: {},
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "proj-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const symlinkFinding = bpResult.blueprint.findings.find((f) => f.code === "unsafe-symlink");
    expect(symlinkFinding).toBeDefined();
    expect(symlinkFinding?.severity).toBe("conflict");
  });

  test("regression: nest .nido symlink during createSetupBlueprint returns typed unsafe-symlink conflict finding", async () => {
    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/nest-symlink",
      ],
      symlinks: ["/base/nido/nests/nest-symlink/.nido"],
      files: {},
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "nest-symlink", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const symlinkFinding = bpResult.blueprint.findings.find((f) => f.code === "unsafe-symlink");
    expect(symlinkFinding).toBeDefined();
    expect(symlinkFinding?.severity).toBe("conflict");
  });

  test("multi-nest: creates a new Nest in an existing valid Nido Home and appends to home.json without conflict", async () => {
    const existingNestId = createId();
    const initialHomeMarker = {
      version: 1,
      nests: [{ id: existingNestId, slug: "existing-nest", path: "nests/existing-nest" }],
    };

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/existing-nest",
      ],
      files: {
        "/base/nido/.nido/home.json": JSON.stringify(initialHomeMarker, null, 2),
        "/base/nido/AGENTS.md":
          "# Nido Home\n\nUser-owned context layer connecting humans, AI agents, applications, and services.\n",
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "second-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // No existing-nido-home conflict
    expect(bpResult.blueprint.findings.some((f) => f.code === "existing-nido-home")).toBe(false);
    expect(bpResult.blueprint.findings.some((f) => f.severity === "conflict")).toBe(false);
    expect(bpResult.blueprint.nest.slug).toBe("second-nest");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");

    // Check home.json now contains both nests
    const homeJson = JSON.parse(fs.files.get("/base/nido/.nido/home.json")!);
    expect(homeJson.version).toBe(1);
    expect(homeJson.nests.length).toBe(2);
    expect(homeJson.nests[0].slug).toBe("existing-nest");
    expect(homeJson.nests[1].slug).toBe("second-nest");
    expect(homeJson.nests[1].path).toBe("nests/second-nest");

    // Second nest was created
    expect(fs.dirs.has("/base/nido/nests/second-nest")).toBe(true);
    expect(fs.files.has("/base/nido/nests/second-nest/.nido/nest.json")).toBe(true);
  });

  test("multi-nest: auto-disambiguates nest slug with numeric suffix when name collides with existing Nest", async () => {
    const existingNestId = createId();
    const initialHomeMarker = {
      version: 1,
      nests: [{ id: existingNestId, slug: "sample-nest", path: "nests/sample-nest" }],
    };

    const fs = createExecutionFs({
      directories: [
        "/base",
        "/base/nido",
        "/base/nido/.nido",
        "/base/nido/nests",
        "/base/nido/nests/sample-nest",
      ],
      files: {
        "/base/nido/.nido/home.json": JSON.stringify(initialHomeMarker, null, 2),
        "/base/nido/AGENTS.md":
          "# Nido Home\n\nUser-owned context layer connecting humans, AI agents, applications, and services.\n",
      },
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "sample-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Disambiguated to sample-nest-2
    expect(bpResult.blueprint.nest.slug).toBe("sample-nest-2");
    expect(bpResult.blueprint.nest.displayName).toBe("sample-nest 2");
    expect(bpResult.blueprint.findings.some((f) => f.code === "existing-nido-home")).toBe(false);
    expect(bpResult.blueprint.findings.some((f) => f.severity === "conflict")).toBe(false);

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");

    // Check home.json has both nests
    const homeJson = JSON.parse(fs.files.get("/base/nido/.nido/home.json")!);
    expect(homeJson.nests.length).toBe(2);
    expect(homeJson.nests[0].slug).toBe("sample-nest");
    expect(homeJson.nests[1].slug).toBe("sample-nest-2");
    expect(homeJson.nests[1].path).toBe("nests/sample-nest-2");

    // Second nest created on disk
    expect(fs.dirs.has("/base/nido/nests/sample-nest-2")).toBe(true);
    expect(fs.files.has("/base/nido/nests/sample-nest-2/.nido/nest.json")).toBe(true);
  });

  test("grouped layout: generates starter projects in both personal/projects and work/projects with unique identities", async () => {
    const fs = createExecutionFs({
      directories: ["/base"],
      files: {},
    });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: "/base",
        nest: { displayName: "grouped-nest", purpose: "personal-work", layout: "grouped" },
        mode: "customize",
        customization: {
          branchModules: {
            personal: { projects: true, areas: true, resources: true },
            work: { projects: true, areas: true, resources: true },
          },
          journal: true,
          planningTemplates: [],
          exampleProjects: ["software", "general"],
        },
      },
      { fs },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Both branches have software and general project directories in blueprint entries
    const paths = bpResult.blueprint.entries.map((e) => e.path);
    expect(paths).toContain("nests/grouped-nest/personal/projects/software");
    expect(paths).toContain("nests/grouped-nest/personal/projects/general");
    expect(paths).toContain("nests/grouped-nest/work/projects/software");
    expect(paths).toContain("nests/grouped-nest/work/projects/general");

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, { fs });
    expect(execResult.status).toBe("complete");

    // Both branches have canonical Project page metadata created on disk.
    expect(fs.files.has("/base/nido/nests/grouped-nest/personal/projects/software/page.md")).toBe(
      true,
    );
    expect(fs.files.has("/base/nido/nests/grouped-nest/personal/projects/general/page.md")).toBe(
      true,
    );
    expect(fs.files.has("/base/nido/nests/grouped-nest/work/projects/software/page.md")).toBe(true);
    expect(fs.files.has("/base/nido/nests/grouped-nest/work/projects/general/page.md")).toBe(true);

    // Ensure distinct IDs for personal vs work projects
    const personalSoftwareMeta = readNidoPageMetadata(
      fs.files.get("/base/nido/nests/grouped-nest/personal/projects/software/page.md")!,
    );
    const workSoftwareMeta = readNidoPageMetadata(
      fs.files.get("/base/nido/nests/grouped-nest/work/projects/software/page.md")!,
    );
    expect(personalSoftwareMeta?.id).toBeDefined();
    expect(workSoftwareMeta?.id).toBeDefined();
    expect(personalSoftwareMeta?.id).not.toBe(workSoftwareMeta?.id);
  });
});
