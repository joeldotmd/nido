import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { createNidoPageDocument, readNidoPageMetadata } from "../content/page-metadata.js";
import { createSetupBlueprint } from "./blueprint/blueprint.js";
import { executeSetupBlueprint, type SetupFileSystem } from "./execution/execution.js";
import { NestMetadataSchema } from "./execution/metadata.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { NOT_HOME_OWNER_MESSAGE } from "../nests/home-nests.js";
import { getSetupFileDiff } from "./diff.js";
import { createId } from "../utils/id.js";
import type { SetupApproval, SetupBlueprint, SetupDraft } from "./types.js";

describe("setup engine filesystem integration tests", () => {
  let tempBase: string;

  beforeEach(async () => {
    tempBase = await mkdtemp(join(tmpdir(), "nido-integration-test-"));
  });

  afterEach(async () => {
    await rm(tempBase, { recursive: true, force: true });
  });

  function createApprovalForBlueprint(
    bp: SetupBlueprint,
    resolutions?: Record<string, "keep-existing" | "replace-with-nido" | "rename-existing">,
  ): SetupApproval {
    const acknowledged = bp.findings.filter((f) => f.severity === "warning").map((f) => f.id);
    return {
      confirmed: true,
      acknowledgedFindings: acknowledged,
      resolutions: resolutions ?? {},
    };
  }

  test("a Home under a file is found not writable before anything is confirmed", async () => {
    const file = join(tempBase, "notes.md");
    writeFileSync(file, "# Notes\n");
    symlinkSync(file, join(tempBase, "link.md"), "file");
    symlinkSync(join(tempBase, "nowhere"), join(tempBase, "broken"), "dir");
    for (const homeBasePath of [
      file,
      join(file, "a"),
      join(tempBase, "link.md", "a"),
      join(tempBase, "broken", "a"),
    ]) {
      const result = await createSetupBlueprint(
        {
          homeBasePath,
          nest: { displayName: "personal-nest", purpose: "personal" },
          mode: "minimal",
        },
        { fs: nodeFileSystem },
      );
      expect(result.status).toBe("success");
      if (result.status !== "success") return;
      expect(result.blueprint.findings.map((finding) => finding.code)).toContain(
        "target-not-writable",
      );
      const run = await executeSetupBlueprint(
        result.blueprint,
        createApprovalForBlueprint(result.blueprint),
        { fs: nodeFileSystem },
      );
      expect(run.status).toBe("blocked");
    }
    expect(readdirSync(tempBase).sort()).toEqual(["broken", "link.md", "notes.md"]);
    expect(readFileSync(file, "utf8")).toBe("# Notes\n");
  });

  test("a Home under a link to a folder can be made", async () => {
    await mkdir(join(tempBase, "real"));
    symlinkSync(join(tempBase, "real"), join(tempBase, "linked"), "dir");
    const result = await createSetupBlueprint(
      {
        homeBasePath: join(tempBase, "linked", "a"),
        nest: { displayName: "personal-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.blueprint.findings.map((finding) => finding.code)).not.toContain(
      "target-not-writable",
    );
  });

  test("1. Personal Minimal on real filesystem", async () => {
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "personal-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });

    expect(execResult.status).toBe("complete");
    if (execResult.status !== "complete") return;

    const home = join(tempBase, "nido");
    const nest = join(home, "nests", "personal-nest");

    expect(existsSync(join(home, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(home, ".nido", "home.json"))).toBe(true);
    expect(existsSync(join(nest, "inbox"))).toBe(true);
    expect(existsSync(join(nest, "archive"))).toBe(true);
    expect(existsSync(join(nest, "projects"))).toBe(true);
    expect(existsSync(join(nest, "areas"))).toBe(true);
    expect(existsSync(join(nest, "resources"))).toBe(true);
    expect(existsSync(join(nest, ".nido", "nest.json"))).toBe(true);

    expect(existsSync(join(nest, "journal"))).toBe(false);
    expect(existsSync(join(nest, "planning"))).toBe(false);

    expect(existsSync(join(home, ".nido", "setup-transaction.json"))).toBe(false);
  });

  test("1b. An existing Home inside a folder called nido passes the Home check, however its base path is written", async () => {
    const parent = join(tempBase, "nido");
    for (const [index, basePath] of [
      `${parent}${sep}`,
      relative(process.cwd(), parent),
    ].entries()) {
      const homePath = join(parent, `home-${index}`);
      const bpResult = await createSetupBlueprint(
        {
          homeBasePath: homePath,
          homePath,
          nest: { displayName: "personal-nest", purpose: "personal" },
          mode: "minimal",
        },
        { fs: nodeFileSystem },
      );
      expect(bpResult.status).toBe("success");
      if (bpResult.status !== "success") return;

      // A base path written with a trailing separator, or relative to the current folder.
      const blueprint = { ...bpResult.blueprint, home: { ...bpResult.blueprint.home, basePath } };
      const execResult = await executeSetupBlueprint(
        blueprint,
        createApprovalForBlueprint(blueprint),
        {
          fs: nodeFileSystem,
        },
      );

      expect(execResult.status).toBe("complete");
      expect(existsSync(join(homePath, "nests", "personal-nest"))).toBe(true);
    }
  });

  test("2. Personal Full on real filesystem", async () => {
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "full-nest", purpose: "personal" },
        mode: "full",
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });

    expect(execResult.status).toBe("complete");
    if (execResult.status !== "complete") return;

    const home = join(tempBase, "nido");
    const nest = join(home, "nests", "full-nest");

    expect(existsSync(join(nest, "journal"))).toBe(true);
    expect(existsSync(join(nest, "planning"))).toBe(true);
    expect(existsSync(join(nest, "planning", "todo.md"))).toBe(true);

    expect(existsSync(join(nest, "projects", "software"))).toBe(true);
    const softwarePage = join(nest, "projects", "software", "page.md");
    expect(existsSync(softwarePage)).toBe(true);
    expect(readNidoPageMetadata(readFileSync(softwarePage, "utf8"))).toMatchObject({
      role: "project",
    });
    expect(existsSync(join(nest, "projects", "software", "planning", "kanban.md"))).toBe(true);
    expect(existsSync(join(nest, "projects", "general"))).toBe(true);
    expect(existsSync(join(nest, "projects", "research"))).toBe(true);
    expect(existsSync(join(nest, "projects", "lightweight"))).toBe(true);

    expect(execResult.result.projects.length).toBe(4);
  });

  test("3. Personal+Work Grouped Customize asymmetric modules on real filesystem", async () => {
    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "grouped-nest", purpose: "personal-work", layout: "grouped" },
        mode: "customize",
        customization: {
          branchModules: {
            personal: { projects: true, areas: false, resources: false },
            work: { projects: false, areas: true, resources: false },
          },
          journal: true,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });

    expect(execResult.status).toBe("complete");
    if (execResult.status !== "complete") return;

    const home = join(tempBase, "nido");
    const nest = join(home, "nests", "grouped-nest");

    expect(existsSync(join(nest, "personal", "projects"))).toBe(true);
    expect(existsSync(join(nest, "personal", "areas"))).toBe(false);
    expect(existsSync(join(nest, "work", "projects"))).toBe(false);
    expect(existsSync(join(nest, "work", "areas"))).toBe(true);

    expect(existsSync(join(nest, "personal", "projects", "software"))).toBe(true);
  });

  test("4. Generated-file mismatch and rename backup on real filesystem", async () => {
    const home = join(tempBase, "nido");
    await mkdir(join(home, ".nido"), { recursive: true });
    const existingContent = "# My Custom Notes\nDo not overwrite blindly.\n";
    writeFileSync(join(home, "AGENTS.md"), existingContent, "utf-8");

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "backup-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const mismatchFinding = bpResult.blueprint.findings.find(
      (f) => f.code === "file-content-mismatch",
    );
    expect(mismatchFinding).toBeDefined();

    const approval = createApprovalForBlueprint(bpResult.blueprint, {
      [mismatchFinding!.id]: "rename-existing",
    });
    approval.acknowledgedFindings.push(`partial-nido-target:${home}`);

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });

    expect(execResult.status).toBe("complete");

    const backupFile = join(home, "AGENTS.md.bak");
    expect(existsSync(backupFile)).toBe(true);
    expect(readFileSync(backupFile, "utf-8")).toBe(existingContent);

    expect(readFileSync(join(home, "AGENTS.md"), "utf-8")).toContain("User-owned context layer");
  });

  test("5. Interrupted transaction and same-ID recovery on real filesystem", async () => {
    const home = join(tempBase, "nido");
    await mkdir(join(home, ".nido"), { recursive: true });
    const persistedNestId = createId();
    writeFileSync(
      join(home, ".nido", "setup-transaction.json"),
      JSON.stringify({
        version: 1,
        status: "executing",
        startedAt: "2026-09-05T00:00:00.000Z",
        nestSlug: "recovered-nest",
        nestId: persistedNestId,
        projectIds: {},
      }),
      "utf-8",
    );

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "recovered-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );

    if (bpResult.status !== "success") throw new Error("blueprint failed");

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    approval.acknowledgedFindings.push(`partial-nido-target:${home}`);

    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });
    expect(execResult.status).toBe("complete");
    if (execResult.status !== "complete") return;

    expect(execResult.result.nest.id).toBe(persistedNestId);
    const nestJson = JSON.parse(
      readFileSync(join(home, "nests", "recovered-nest", ".nido", "nest.json"), "utf-8"),
    );
    expect(nestJson.id).toBe(persistedNestId);
  });

  test("6. Symlink/wrong-type conflict on real filesystem", async () => {
    const home = join(tempBase, "nido");
    const targetDir = join(tempBase, "target-dir");
    await mkdir(targetDir, { recursive: true });
    symlinkSync(targetDir, home);

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "symlink-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    expect(bpResult.blueprint.findings.some((f) => f.code === "path-type-conflict")).toBe(true);

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(
        execResult.findings.some(
          (f) => f.code === "path-type-conflict" || f.code === "unsafe-symlink",
        ),
      ).toBe(true);
    }
  });

  test("7. Symlink traversal via internal ancestor symlink blocks execution and diff", async () => {
    const home = join(tempBase, "nido");
    const outsideDir = join(tempBase, "outside-dir");
    await mkdir(home, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    symlinkSync(outsideDir, join(home, "safe-link"));

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "symlink-traversal-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // Tamper with the blueprint: add a file below the symlink, with no entry for `safe-link`.
    const tamperedEntries = bpResult.blueprint.entries
      .filter((e) => e.path !== "safe-link")
      .concat({
        kind: "file",
        path: "safe-link/escaped.md",
        content: "malicious content",
      });

    const tamperedBp: SetupBlueprint = {
      ...bpResult.blueprint,
      entries: tamperedEntries,
    };

    const approval = createApprovalForBlueprint(tamperedBp);
    const execResult = await executeSetupBlueprint(tamperedBp, approval, {
      fs: nodeFileSystem,
    });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(
        execResult.findings.some(
          (f) =>
            f.code === "invalid-blueprint" ||
            f.code === "unsafe-symlink" ||
            f.message.includes("symlink"),
        ),
      ).toBe(true);
    }

    expect(existsSync(join(outsideDir, "escaped.md"))).toBe(false);

    // Diff previews need the same ancestor checks.
    writeFileSync(join(outsideDir, "escaped.md"), "existing target content");
    await expect(
      getSetupFileDiff(nodeFileSystem, tamperedBp, "file-content-mismatch:safe-link/escaped.md"),
    ).rejects.toThrow("Path traverses symlink inside Nido Home");
  });

  test("8. Home-root symlink cannot redirect transaction/diff/file access", async () => {
    const outsideDir = join(tempBase, "outside-target");
    await mkdir(outsideDir, { recursive: true });

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "symlink-home-nest", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    // The Home can change after review.
    const home = join(tempBase, "nido");
    symlinkSync(outsideDir, home);

    // A submitted blueprint can omit safety findings.
    const untrustedBp: SetupBlueprint = {
      ...bpResult.blueprint,
      findings: [],
    };

    const approval: SetupApproval = {
      confirmed: true,
      acknowledgedFindings: [],
    };
    const execResult = await executeSetupBlueprint(untrustedBp, approval, {
      fs: nodeFileSystem,
    });

    // Blocked before the transaction can be read through the symlink.
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings.some((f) => f.code === "unsafe-symlink")).toBe(true);
      expect(
        execResult.findings.some((f) => f.message.includes("Nido Home path is a symlink")),
      ).toBe(true);
    }

    // Setup wrote nothing under the outside folder.
    const outsideEntries = readFileSync;
    expect(existsSync(join(outsideDir, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(outsideDir, ".nido"))).toBe(false);
    expect(existsSync(join(outsideDir, "nests"))).toBe(false);

    // The diff preview must fail too, before it reads outside the Home.
    writeFileSync(join(outsideDir, "AGENTS.md"), "attacker file content");
    await expect(
      getSetupFileDiff(nodeFileSystem, untrustedBp, "file-content-mismatch:AGENTS.md"),
    ).rejects.toThrow(`Nido Home path is a symlink: "${home}"`);
  });

  test("9. Blueprint review: Project page.md symlink to outside file blocks with unsafe-symlink", async () => {
    const home = join(tempBase, "nido");
    const outsideDir = join(tempBase, "outside-project-page");
    await mkdir(outsideDir, { recursive: true });
    const outsidePage = join(outsideDir, "page.md");
    const initialContent = "outside content that must not be read or changed\n";
    writeFileSync(outsidePage, initialContent);

    // A `.nido` folder makes the Home a partial-nido target.
    await mkdir(join(home, ".nido"), { recursive: true });
    const nestDir = join(home, "nests", "test-nest");
    const projectDir = join(nestDir, "projects", "software");
    await mkdir(projectDir, { recursive: true });
    symlinkSync(outsidePage, join(projectDir, "page.md"));

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "test-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const symlinkFinding = bpResult.blueprint.findings.find((f) => f.code === "unsafe-symlink");
    expect(symlinkFinding).toBeDefined();
    expect(symlinkFinding?.severity).toBe("conflict");

    expect(readFileSync(outsidePage, "utf8")).toBe(initialContent);
  });

  test("10. Execution stale-state: Project page.md symlink introduced after review blocks with unsafe-symlink", async () => {
    const home = join(tempBase, "nido");
    const nestDir = join(home, "nests", "clean-nest");
    const projectDir = join(nestDir, "projects", "software");
    const projId = createId();
    const nestId = createId();

    await mkdir(join(home, ".nido"), { recursive: true });
    await mkdir(join(nestDir, ".nido"), { recursive: true });
    writeFileSync(
      join(nestDir, ".nido", "nest.json"),
      JSON.stringify(
        { version: 1, id: nestId, displayName: "clean-nest", purpose: "personal" },
        null,
        2,
      ),
    );
    await mkdir(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, "page.md"),
      createNidoPageDocument(projId, "# Existing Project\n", { role: "project" }),
    );

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "clean-nest", purpose: "personal" },
        mode: "customize",
        customization: {
          nestModules: { projects: true, areas: false, resources: false },
          journal: false,
          planningTemplates: [],
          exampleProjects: ["software"],
        },
      },
      { fs: nodeFileSystem },
    );
    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;
    expect(bpResult.blueprint.findings.some((f) => f.code === "unsafe-symlink")).toBe(false);

    // Swap the reviewed Page for a symlink before execution.
    const outsideDir = join(tempBase, "outside-stale-project-page");
    await mkdir(outsideDir, { recursive: true });
    const outsidePage = join(outsideDir, "page.md");
    const initialContent = "outside stale content\n";
    writeFileSync(outsidePage, initialContent);

    await rm(join(projectDir, "page.md"), { force: true });
    symlinkSync(outsidePage, join(projectDir, "page.md"));

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });

    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      const symlinkFinding = execResult.findings.find((f) => f.code === "unsafe-symlink");
      expect(symlinkFinding).toBeDefined();
    }

    // The outside page isn't overwritten, renamed or removed.
    expect(existsSync(outsidePage)).toBe(true);
    expect(readFileSync(outsidePage, "utf8")).toBe(initialContent);
    expect(existsSync(join(outsideDir, "page.md.bak"))).toBe(false);
  });

  test("11. Nest metadata inspection symlink guard: nest .nido symlink blocks with unsafe-symlink", async () => {
    const home = join(tempBase, "nido");
    const outsideDir = join(tempBase, "outside-nest-nido");
    await mkdir(outsideDir, { recursive: true });
    const outsideNestJson = join(outsideDir, "nest.json");
    const initialContent = JSON.stringify(
      {
        version: 1,
        id: createId(),
        displayName: "nest-symlink",
        purpose: "personal",
      },
      null,
      2,
    );
    writeFileSync(outsideNestJson, initialContent);

    // Partial nido setup with <nest>/.nido -> <outside-dir>
    await mkdir(join(home, ".nido"), { recursive: true });
    const nestDir = join(home, "nests", "nest-symlink");
    await mkdir(nestDir, { recursive: true });
    symlinkSync(outsideDir, join(nestDir, ".nido"));

    const bpResult = await createSetupBlueprint(
      {
        homeBasePath: tempBase,
        nest: { displayName: "nest-symlink", purpose: "personal" },
        mode: "minimal",
      },
      { fs: nodeFileSystem },
    );

    expect(bpResult.status).toBe("success");
    if (bpResult.status !== "success") return;

    const symlinkFinding = bpResult.blueprint.findings.find((f) => f.code === "unsafe-symlink");
    expect(symlinkFinding).toBeDefined();
    expect(symlinkFinding?.severity).toBe("conflict");

    expect(readFileSync(outsideNestJson, "utf8")).toBe(initialContent);

    const approval = createApprovalForBlueprint(bpResult.blueprint);
    const execResult = await executeSetupBlueprint(bpResult.blueprint, approval, {
      fs: nodeFileSystem,
    });
    expect(execResult.status).toBe("blocked");
    if (execResult.status === "blocked") {
      expect(execResult.findings.some((f) => f.code === "unsafe-symlink")).toBe(true);
    }
    expect(readFileSync(outsideNestJson, "utf8")).toBe(initialContent);
  });

  describe("adding the Nest through the operation `nido nest adopt` uses", () => {
    // Inject ownership through stat so the test needs no special privileges.
    const OWNER = 4242;
    const home = () => join(tempBase, "nido");
    const homeJson = () => join(home(), ".nido", "home.json");

    function fileSystem(failRenameTo?: string): SetupFileSystem {
      return {
        ...nodeFileSystem,
        async stat(path) {
          const entry = await nodeFileSystem.stat(path);
          return path === homeJson() && entry ? { ...entry, owner: OWNER } : entry;
        },
        async rename(from, to) {
          if (to === failRenameTo) {
            throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
          }
          return nodeFileSystem.rename(from, to);
        },
      };
    }

    async function setUp(
      nest: SetupDraft["nest"],
      options: {
        callerId?: number;
        fs?: SetupFileSystem;
        mode?: SetupDraft["mode"];
        platform?: NodeJS.Platform;
      } = {},
    ) {
      const fs = options.fs ?? fileSystem();
      const draft: SetupDraft = { homeBasePath: tempBase, nest, mode: options.mode ?? "minimal" };
      if (options.mode === "customize") {
        draft.customization = {
          ...(nest.layout === "grouped"
            ? {
                branchModules: {
                  personal: { projects: true, areas: false, resources: false },
                  work: { projects: false, areas: true, resources: false },
                },
              }
            : { nestModules: { projects: true, areas: false, resources: true } }),
          journal: true,
          planningTemplates: ["todo"],
          exampleProjects: ["general"],
        };
      }
      const bpResult = await createSetupBlueprint(draft, { fs });
      if (bpResult.status !== "success") throw new Error("blueprint failed");
      return executeSetupBlueprint(
        bpResult.blueprint,
        createApprovalForBlueprint(bpResult.blueprint),
        {
          fs,
          callerId: options.callerId ?? OWNER,
          platform: options.platform ?? "linux",
        },
      );
    }

    function nestIdOf(result: Awaited<ReturnType<typeof setUp>>): string {
      if (result.status !== "complete") throw new Error(`setup ended ${result.status}`);
      return result.result.nest.id;
    }

    test("12. home.json and nest.json read exactly as setup wrote them before, for a first Nest and a second", async () => {
      const firstId = nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const secondId = nestIdOf(
        await setUp({ displayName: "both", purpose: "personal-work", layout: "grouped" }),
      );

      expect(readFileSync(homeJson(), "utf-8")).toBe(
        JSON.stringify(
          {
            version: 1,
            nests: [
              { id: firstId, slug: "personal-nest", path: "nests/personal-nest" },
              { id: secondId, slug: "both", path: "nests/both" },
            ],
          },
          null,
          2,
        ),
      );
      expect(readFileSync(join(home(), "nests", "both", ".nido", "nest.json"), "utf-8")).toBe(
        JSON.stringify(
          {
            version: 1,
            id: secondId,
            displayName: "both",
            purpose: "personal-work",
            layout: "grouped",
          },
          null,
          2,
        ),
      );
    });

    test("13. an account that isn't the Home's owner is refused before the Nest's folder exists, and nothing is written", async () => {
      nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const before = readFileSync(homeJson(), "utf-8");

      const result = await setUp(
        { displayName: "second", purpose: "personal" },
        { callerId: OWNER + 1 },
      );

      expect(result).toMatchObject({
        status: "blocked",
        findings: [{ code: "not-home-owner", message: NOT_HOME_OWNER_MESSAGE }],
      });
      expect(existsSync(join(home(), "nests", "second"))).toBe(false);
      expect(existsSync(join(home(), ".nido", "setup-transaction.json"))).toBe(false);
      expect(readFileSync(homeJson(), "utf-8")).toBe(before);
    });

    test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
      "13b. a home.json the account can't write is refused before the Nest's folder exists, as adopt refuses it",
      async () => {
        nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
        chmodSync(homeJson(), 0o444);
        try {
          const result = await setUp({ displayName: "second", purpose: "personal" });

          expect(result).toMatchObject({
            status: "blocked",
            findings: [{ code: "not-home-owner", message: NOT_HOME_OWNER_MESSAGE }],
          });
          expect(existsSync(join(home(), "nests", "second"))).toBe(false);
          expect(existsSync(join(home(), ".nido", "setup-transaction.json"))).toBe(false);
        } finally {
          chmodSync(homeJson(), 0o644);
        }
      },
    );

    test("13c. on Windows, which has no owner to compare, another account ID adds a Nest", async () => {
      nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));

      const result = await setUp(
        { displayName: "second", purpose: "personal" },
        { callerId: OWNER + 1, platform: "win32" },
      );

      expect(result.status).toBe("complete");
    });

    test("13d. a Nest the list gained under its slug after setup showed its plan is refused through adopt", async () => {
      const fs = fileSystem();
      const draft: SetupDraft = {
        homeBasePath: tempBase,
        nest: { displayName: "personal-nest", purpose: "personal" },
        mode: "minimal",
      };
      nestIdOf(await setUp({ displayName: "first", purpose: "personal" }));
      const bpResult = await createSetupBlueprint(draft, { fs });
      if (bpResult.status !== "success") throw new Error("blueprint failed");
      // Another change adds a Nest with the same slug and another ID after the blueprint.
      const list = JSON.parse(readFileSync(homeJson(), "utf-8"));
      list.nests.push({ id: createId(), slug: "personal-nest", path: "nests/personal-nest" });
      writeFileSync(homeJson(), JSON.stringify(list, null, 2));

      const result = await executeSetupBlueprint(
        bpResult.blueprint,
        createApprovalForBlueprint(bpResult.blueprint),
        { fs, callerId: OWNER, platform: "linux" },
      );

      expect(result).toMatchObject({
        status: "blocked",
        findings: [
          {
            code: "invalid-blueprint",
            message: `Unable to set up the Nest at \`${join(home(), "nests", "personal-nest")}\`: the Home already has a Nest named \`personal-nest\`.`,
          },
        ],
      });
    });

    test("14. a first run stopped by a full disk while adding its Nest finishes on the next run, with the same ID", async () => {
      const nest = { displayName: "personal-nest", purpose: "personal" } as const;
      const nestJson = join(home(), "nests", "personal-nest", ".nido", "nest.json");

      const stopped = await setUp(nest, { fs: fileSystem(homeJson()) });

      expect(stopped.status).toBe("interrupted");
      expect(JSON.parse(readFileSync(homeJson(), "utf-8"))).toEqual({ version: 1, nests: [] });
      expect(existsSync(nestJson)).toBe(false);
      const { nestId } = JSON.parse(
        readFileSync(join(home(), ".nido", "setup-transaction.json"), "utf-8"),
      );

      expect(nestIdOf(await setUp(nest))).toBe(nestId);
      expect(JSON.parse(readFileSync(homeJson(), "utf-8")).nests).toEqual([
        { id: nestId, slug: "personal-nest", path: "nests/personal-nest" },
      ]);
      expect(JSON.parse(readFileSync(nestJson, "utf-8")).id).toBe(nestId);
      expect(existsSync(join(home(), ".nido", "setup-transaction.json"))).toBe(false);
    });

    test("14b. a second Nest's run stopped by a full disk while adding it finishes on the next run, with the same ID", async () => {
      const firstId = nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const nest = { displayName: "second", purpose: "personal" } as const;

      const stopped = await setUp(nest, { fs: fileSystem(homeJson()) });

      expect(stopped.status).toBe("interrupted");
      const { nestId } = JSON.parse(
        readFileSync(join(home(), ".nido", "setup-transaction.json"), "utf-8"),
      );
      expect(nestIdOf(await setUp(nest))).toBe(nestId);
      expect(JSON.parse(readFileSync(homeJson(), "utf-8")).nests).toEqual([
        { id: firstId, slug: "personal-nest", path: "nests/personal-nest" },
        { id: nestId, slug: "second", path: "nests/second" },
      ]);
      expect(existsSync(join(home(), ".nido", "setup-transaction.json"))).toBe(false);
    });

    test("14d. while a stopped run waits, setup for another name is refused, naming the waiting Nest and its file", async () => {
      nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const two = { displayName: "two", purpose: "personal" } as const;
      expect((await setUp(two, { fs: fileSystem(homeJson()) })).status).toBe("interrupted");
      const transaction = join(home(), ".nido", "setup-transaction.json");

      const other = await createSetupBlueprint(
        {
          homeBasePath: tempBase,
          nest: { displayName: "three", purpose: "personal" },
          mode: "minimal",
        },
        { fs: fileSystem() },
      );

      if (other.status !== "success") throw new Error("blueprint failed");
      expect(other.blueprint.findings).toContainEqual(
        expect.objectContaining({
          code: "invalid-transaction",
          message: `Unable to set up the Nest \`three\`: a setup of the Nest \`two\` didn't finish. Run \`nido setup\` with that name again, or delete \`${transaction}\`.`,
        }),
      );
      expect(nestIdOf(await setUp(two))).toBeDefined();
    });

    test("14e. a waiting run whose Nest the list gained under another ID says to delete its file", async () => {
      nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const two = { displayName: "two", purpose: "personal" } as const;
      expect((await setUp(two, { fs: fileSystem(homeJson()) })).status).toBe("interrupted");
      // `nido nest adopt` in between adds the folder under a new ID.
      const list = JSON.parse(readFileSync(homeJson(), "utf-8"));
      list.nests.push({ id: createId(), slug: "two", path: "nests/two" });
      writeFileSync(homeJson(), JSON.stringify(list, null, 2));

      const result = await setUp(two);

      expect(result.status).toBe("blocked");
      const finding =
        result.status === "blocked"
          ? result.findings.find((each) => each.code === "invalid-transaction")
          : undefined;
      expect(finding?.message).toBe(
        `Unable to set up the Nest \`two\`: an earlier setup of it didn't finish, and the Home's list now has its name or ID for another Nest. Delete \`${join(home(), ".nido", "setup-transaction.json")}\`, then run \`nido setup\` again.`,
      );
    });

    test("14c. a second Nest's run refused while adding it finishes on the next run, once the cause is gone", async () => {
      const firstId = nestIdOf(await setUp({ displayName: "personal-nest", purpose: "personal" }));
      const nest = { displayName: "second", purpose: "personal" } as const;
      // The Home changes owner once the template's folders are written, so adding the Nest is
      // refused after setup has written.
      const refusing: SetupFileSystem = {
        ...fileSystem(),
        async stat(path) {
          const entry = await nodeFileSystem.stat(path);
          if (path !== homeJson() || !entry) return entry;
          const written = existsSync(join(home(), "nests", "second"));
          return { ...entry, owner: written ? OWNER + 1 : OWNER };
        },
      };

      const stopped = await setUp(nest, { fs: refusing });

      expect(stopped).toMatchObject({
        status: "blocked",
        findings: [{ code: "not-home-owner", message: NOT_HOME_OWNER_MESSAGE }],
      });
      const { nestId } = JSON.parse(
        readFileSync(join(home(), ".nido", "setup-transaction.json"), "utf-8"),
      );
      expect(nestIdOf(await setUp(nest))).toBe(nestId);
      expect(JSON.parse(readFileSync(homeJson(), "utf-8")).nests).toEqual([
        { id: firstId, slug: "personal-nest", path: "nests/personal-nest" },
        { id: nestId, slug: "second", path: "nests/second" },
      ]);
      expect(existsSync(join(home(), ".nido", "setup-transaction.json"))).toBe(false);
    });

    test("16. a Nest folder that already has Archive/ keeps it, whatever the system's capitals rules", async () => {
      const folder = join(home(), "nests", "a");
      await mkdir(join(home(), ".nido"), { recursive: true });
      await mkdir(join(folder, "Archive"), { recursive: true });
      writeFileSync(join(folder, "Archive", "old.md"), "kept\n");

      nestIdOf(await setUp({ displayName: "a", purpose: "personal" }));

      const names = readdirSync(folder);
      expect(names).toContain("Archive");
      expect(names).not.toContain("archive");
      expect(readFileSync(join(folder, "Archive", "old.md"), "utf-8")).toBe("kept\n");
    });

    // Setup must report adoption failures before writing anything.
    const refusals: [string, () => Promise<void>, string][] = [
      [
        "a file named Archive",
        async () => writeFileSync(join(home(), "nests", "a", "Archive"), "not a folder\n"),
        "`Archive` isn't a folder. A Nest's archive must be one.",
      ],
      [
        "a folder that holds a Nest",
        async () => {
          await mkdir(join(home(), "nests", "a", "sub", ".nido"), { recursive: true });
          writeFileSync(
            join(home(), "nests", "a", "sub", ".nido", "nest.json"),
            JSON.stringify({ version: 1, id: createId(), displayName: "sub", purpose: "personal" }),
          );
        },
        "it holds the Nest at `sub`.",
      ],
    ];
    if (process.platform === "linux") {
      refusals.push([
        "Archive/ beside archive/",
        async () => {
          await mkdir(join(home(), "nests", "a", "Archive"));
          await mkdir(join(home(), "nests", "a", "archive"));
        },
        "then run `nido setup` again.",
      ]);
    }
    test.each(refusals)(
      "17. a Nest folder with %s is refused in setup's words before anything is written",
      async (_name, prepare, words) => {
        await mkdir(join(home(), ".nido"), { recursive: true });
        await mkdir(join(home(), "nests", "a"), { recursive: true });
        await prepare();
        const before = readdirSync(join(home(), "nests", "a")).sort();

        const result = await setUp({ displayName: "a", purpose: "personal" });

        expect(result.status).toBe("blocked");
        // On macOS and Windows a file named `Archive` is also setup's own `archive`, so a
        // path-type conflict can come first.
        const finding =
          result.status === "blocked"
            ? result.findings.find((each) => each.code === "invalid-nest-folder")
            : undefined;
        expect(finding?.code).toBe("invalid-nest-folder");
        expect(finding?.message).toStartWith(
          `Unable to set up the Nest at \`${join(home(), "nests", "a")}\`: `,
        );
        expect(finding?.message).toContain(words);
        expect(readdirSync(join(home(), ".nido"))).toEqual([]);
        expect(readdirSync(join(home(), "nests", "a")).sort()).toEqual(before);
      },
    );

    test.skipIf(process.platform === "win32")(
      "17c. a Nest folder reached through a symlink isn't read, and is refused as unsafe",
      async () => {
        const outside = join(tempBase, "outside");
        await mkdir(join(outside, "a", "Archive"), { recursive: true });
        await mkdir(join(home(), ".nido"), { recursive: true });
        symlinkSync(outside, join(home(), "nests"), "dir");

        const bpResult = await createSetupBlueprint(
          {
            homeBasePath: tempBase,
            nest: { displayName: "a", purpose: "personal" },
            mode: "minimal",
          },
          { fs: fileSystem() },
        );

        if (bpResult.status !== "success") throw new Error("blueprint failed");
        const codes = bpResult.blueprint.findings.map((finding) => finding.code);
        expect(codes).toContain("unsafe-symlink");
        expect(codes).not.toContain("invalid-nest-folder");
        expect(bpResult.blueprint.entries.map((entry) => entry.path)).not.toContain(
          "nests/a/Archive",
        );
        expect(readdirSync(join(outside, "a"))).toEqual(["Archive"]);
      },
    );

    test.each([".git", ".nido"])(
      "17d. a new Home below a %s folder is refused before anything is written",
      async (name) => {
        const base = join(tempBase, name, "x");
        await mkdir(base, { recursive: true });

        const bpResult = await createSetupBlueprint(
          { homeBasePath: base, nest: { displayName: "a", purpose: "personal" }, mode: "minimal" },
          { fs: fileSystem() },
        );
        if (bpResult.status !== "success") throw new Error("blueprint failed");
        const result = await executeSetupBlueprint(
          bpResult.blueprint,
          createApprovalForBlueprint(bpResult.blueprint),
          { fs: fileSystem(), callerId: OWNER, platform: "linux" },
        );

        expect(result).toMatchObject({
          status: "blocked",
          findings: [
            {
              code: "invalid-nest-folder",
              message: `Unable to set up the Nest at \`${join(base, "nido", "nests", "a")}\`: it's inside a \`.nido\` or \`.git\` folder.`,
            },
          ],
        });
        expect(readdirSync(base)).toEqual([]);
      },
    );

    test("17b. a new Home inside a Nest is refused before anything is written", async () => {
      await mkdir(join(tempBase, ".nido"), { recursive: true });
      writeFileSync(
        join(tempBase, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: createId(), displayName: "outer", purpose: "personal" }),
      );

      const result = await setUp({ displayName: "a", purpose: "personal" });

      expect(result).toMatchObject({
        status: "blocked",
        findings: [
          {
            code: "invalid-nest-folder",
            message: `Unable to set up the Nest at \`${join(home(), "nests", "a")}\`: it's inside the Nest at \`${tempBase}\`.`,
          },
        ],
      });
      expect(existsSync(home())).toBe(false);
    });

    test.each([
      ["minimal", { displayName: "a", purpose: "personal" }],
      ["full", { displayName: "a", purpose: "work" }],
      ["customize", { displayName: "a", purpose: "personal-work", layout: "shared" }],
      ["customize", { displayName: "a", purpose: "personal-work", layout: "grouped" }],
    ] as const)(
      "15. the %s preset for %o ends with inbox/, archive/ and a valid nest.json",
      async (mode, nest) => {
        const id = nestIdOf(await setUp(nest, { mode }));
        const folder = join(home(), "nests", "a");

        expect(existsSync(join(folder, "inbox"))).toBe(true);
        expect(existsSync(join(folder, "archive"))).toBe(true);
        const nestJson = NestMetadataSchema.parse(
          JSON.parse(readFileSync(join(folder, ".nido", "nest.json"), "utf-8")),
        );
        expect(nestJson).toMatchObject({ id, purpose: nest.purpose });
        expect(nestJson.layout).toBe("layout" in nest ? nest.layout : undefined);
      },
    );
  });
});
