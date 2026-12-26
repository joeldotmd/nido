import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId } from "../utils/id.js";
import { planContentAdoption, planContentImport } from "./adoption.js";

describe("content adoption/import planning", () => {
  test("treats existing compatible content as adoptable in place with zero changes and zero writes", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-adopt-plan-"));
    try {
      await writeFile(join(root, "notes.md"), "# Existing Notes", "utf8");
      const beforeEntries = await readdir(root);
      const before = await readFile(join(root, "notes.md"), "utf8");

      const plan = await planContentAdoption(root, "notes.md");

      expect(plan).toMatchObject({
        operation: "adopt-in-place",
        status: "ready",
        targetPath: "notes.md",
        changes: [],
        conflicts: [],
        mutatesFilesystem: false,
        identityAction: "none",
        source: {
          kind: "page",
          representation: "standalone-markdown",
        },
      });
      expect(await readdir(root)).toEqual(beforeEntries);
      expect(await readFile(join(root, "notes.md"), "utf8")).toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("classifies protected, symlink, and malformed-reference sources as conflicts", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-adopt-conflicts-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-adopt-outside-"));
    try {
      await mkdir(join(root, ".nido"));
      await writeFile(join(root, ".nido", "state.json"), "{}", "utf8");
      await symlink(outside, join(root, "shortcut"), "dir");
      await writeFile(
        join(root, "broken.nido-ref"),
        "schema: nido.reference.v1\ntarget:\n  id: broken\n",
        "utf8",
      );

      expect(await planContentAdoption(root, ".nido/state.json")).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "source-protected" }],
      });
      expect(await planContentAdoption(root, "shortcut")).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "source-symlink" }],
      });
      expect(await planContentAdoption(root, "broken.nido-ref")).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "source-invalid-reference" }],
      });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("plans external file and directory transfers without creating the target", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-import-source-"));
    const targetRoot = await mkdtemp(join(tmpdir(), "nido-import-target-"));
    try {
      await writeFile(join(sourceRoot, "notes.md"), "# Notes", "utf8");
      await mkdir(join(sourceRoot, "project"));
      await writeFile(join(sourceRoot, "project", "page.md"), "# Project", "utf8");

      const filePlan = await planContentImport(sourceRoot, "notes.md", targetRoot, "notes.md");
      const treePlan = await planContentImport(sourceRoot, "project", targetRoot, "project");

      expect(filePlan).toMatchObject({
        operation: "import",
        status: "ready",
        targetPath: "notes.md",
        changes: [
          {
            kind: "transfer-entry-required",
            sourcePath: "notes.md",
            targetPath: "notes.md",
          },
        ],
        mutatesFilesystem: false,
        identityAction: "none",
      });
      expect(treePlan).toMatchObject({
        status: "ready",
        changes: [{ kind: "transfer-tree-required", sourcePath: "project", targetPath: "project" }],
      });
      expect(await readdir(targetRoot)).toEqual([]);
      expect(await readFile(join(sourceRoot, "notes.md"), "utf8")).toBe("# Notes");
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("reports destination collisions, missing parents, protected targets, and symlink ancestors", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-import-conflict-source-"));
    const targetRoot = await mkdtemp(join(tmpdir(), "nido-import-conflict-target-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-import-conflict-outside-"));
    try {
      await writeFile(join(sourceRoot, "notes.md"), "# Notes", "utf8");
      await writeFile(join(targetRoot, "existing.md"), "existing", "utf8");
      await mkdir(join(targetRoot, ".nido"));
      await symlink(outside, join(targetRoot, "shortcut"), "dir");

      expect(
        await planContentImport(sourceRoot, "notes.md", targetRoot, "existing.md"),
      ).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "target-exists" }],
      });
      expect(
        await planContentImport(sourceRoot, "notes.md", targetRoot, "missing/notes.md"),
      ).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "target-parent-missing" }],
      });
      // Under a file, one or more levels down, on every system.
      for (const target of ["existing.md/notes.md", "existing.md/a/b/notes.md"]) {
        expect(await planContentImport(sourceRoot, "notes.md", targetRoot, target)).toMatchObject({
          status: "conflict",
          conflicts: [{ code: "target-parent-not-directory", path: "existing.md" }],
        });
      }
      expect(
        await planContentImport(sourceRoot, "notes.md", targetRoot, ".nido/notes.md"),
      ).toMatchObject({
        status: "conflict",
        conflicts: [
          {
            code: "target-protected",
            message: "Unable to write in `.nido`: `.nido/notes.md`",
            protectedName: { name: ".nido", ownName: false },
          },
        ],
      });
      expect(
        await planContentImport(sourceRoot, "notes.md", targetRoot, "shortcut/notes.md"),
      ).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "target-unsafe" }],
      });
      expect(await readFile(join(targetRoot, "existing.md"), "utf8")).toBe("existing");
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("never assigns identity merely because valid manual content is being planned for import", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-import-identity-source-"));
    const targetRoot = await mkdtemp(join(tmpdir(), "nido-import-identity-target-"));
    try {
      const targetId = createId();
      await writeFile(
        join(sourceRoot, "ref.nido-ref"),
        `schema: nido.reference.v1
target:
  id: ${targetId}
`,
        "utf8",
      );

      const plan = await planContentImport(sourceRoot, "ref.nido-ref", targetRoot, "ref.nido-ref");
      expect(plan).toMatchObject({
        status: "ready",
        identityAction: "none",
        source: {
          kind: "reference",
          target: { id: targetId },
        },
      });
      expect(await readdir(targetRoot)).toEqual([]);
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });
});
