import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { createId } from "../utils/id.js";
import {
  createChildPage,
  createPage,
  createTitledPage,
  materializePage,
  PageNameError,
} from "./page-lifecycle.js";
import { readNidoPageMetadata } from "./page-metadata.js";

describe("Page lifecycle", () => {
  test("creates a Nido-owned page-container with UUIDv7 metadata and starter body", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-page-"));
    try {
      const id = createId();
      const result = await createPage(root, "notes", {
        body: "# Notes",
        idFactory: () => id,
      });
      const raw = await readFile(join(root, "notes", "page.md"), "utf8");

      expect(result.id).toBe(id);
      expect(result.page).toMatchObject({
        kind: "page",
        path: "notes",
        representation: "page-container",
        pagePath: "notes/page.md",
      });
      expect(readNidoPageMetadata(raw)).toMatchObject({
        schema: "nido.page.v1",
        id,
      });
      expect(raw).toContain("# Notes");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("materializes page.md into an existing folder without changing existing children", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-materialize-page-"));
    try {
      await mkdir(join(root, "project"));
      await writeFile(join(root, "project", "report.txt"), "keep me", "utf8");
      const before = await readFile(join(root, "project", "report.txt"), "utf8");
      const id = createId();

      const result = await materializePage(root, "project", {
        body: "# Project",
        idFactory: () => id,
      });

      expect(result.page).toMatchObject({
        kind: "page",
        path: "project",
        pagePath: "project/page.md",
      });
      expect(await readFile(join(root, "project", "report.txt"), "utf8")).toBe(before);
      expect((await readdir(join(root, "project"))).sort()).toEqual(["page.md", "report.txt"]);
      expect(
        readNidoPageMetadata(await readFile(join(root, "project", "page.md"), "utf8")),
      ).toMatchObject({
        id,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("creates a structural child without changing the parent page body", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-child-page-"));
    try {
      await materializePage(root, ".", { body: "# Root" });
      const parentBefore = await readFile(join(root, "page.md"), "utf8");

      const child = await createChildPage(root, ".", "child", { body: "# Child" });

      expect(child.parentPath).toBe(".");
      expect(child.parentConverted).toBe(false);
      expect(child.page.path).toBe("child");
      expect(await readFile(join(root, "page.md"), "utf8")).toBe(parentBefore);
      expect(await readFile(join(root, "child", "page.md"), "utf8")).toContain("# Child");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("safely converts standalone Markdown before creating a child and preserves its exact content", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-convert-page-"));
    try {
      const original = "---\ntitle: Manual Note\n---\n# Manual\n\nKeep this exactly.\n";
      await writeFile(join(root, "manual.md"), original, "utf8");

      const child = await createChildPage(root, "manual.md", "child", { body: "# Child" });

      expect(child.parentConverted).toBe(true);
      expect(child.parentPath).toBe("manual");
      expect(await readFile(join(root, "manual", "page.md"), "utf8")).toBe(original);
      expect(await readFile(join(root, "manual", "child", "page.md"), "utf8")).toContain("# Child");
      await expect(readFile(join(root, "manual.md"), "utf8")).rejects.toThrow();
      expect(readNidoPageMetadata(original)).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks collisions before mutating standalone Markdown", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-convert-collision-"));
    try {
      await writeFile(join(root, "manual.md"), "# Manual", "utf8");
      await mkdir(join(root, "manual"));
      await writeFile(join(root, "manual", "existing.txt"), "existing", "utf8");

      await expect(createChildPage(root, "manual.md", "child")).rejects.toThrow(
        "collides with existing path",
      );
      expect(await readFile(join(root, "manual.md"), "utf8")).toBe("# Manual");
      expect(await readFile(join(root, "manual", "existing.txt"), "utf8")).toBe("existing");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("preserves a concurrently changed standalone Page instead of deleting newer content", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-convert-stale-"));
    try {
      const sourcePath = join(root, "manual.md");
      await writeFile(sourcePath, "# Original", "utf8");
      let sourceReads = 0;
      const fs = {
        ...nodeFileSystem,
        async readText(path: string) {
          if (path === sourcePath) {
            sourceReads++;
            if (sourceReads === 2) {
              await writeFile(sourcePath, "# Concurrent Edit", "utf8");
            }
          }
          return nodeFileSystem.readText(path);
        },
      };

      await expect(createChildPage(root, "manual.md", "child", { fs })).rejects.toThrow(
        "changed during conversion",
      );

      expect(await readFile(sourcePath, "utf8")).toBe("# Concurrent Edit");
      await expect(readFile(join(root, "manual", "page.md"), "utf8")).rejects.toThrow();
      expect(await readdir(root)).toEqual(["manual.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks Page creation in protected .nido space and through symlink ancestors", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-safety-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-create-outside-"));
    try {
      await mkdir(join(root, ".nido"));
      await expect(createPage(root, ".nido/page")).rejects.toThrow("Unable to write in `.nido`");

      await symlink(outside, join(root, "shortcut"), "dir");
      await expect(createPage(root, "shortcut/page")).rejects.toThrow("symlink");
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("a Page made from its title", () => {
  async function inRoot(run: (root: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "nido-titled-page-"));
    try {
      await run(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  const head = async (root: string, path: string) => {
    const raw = await readFile(join(root, path, "page.md"), "utf8");
    return { title: parseFrontmatter(raw).data.title, name: readNidoPageMetadata(raw)?.name };
  };

  test("saves the title as typed and the name it went with", async () => {
    await inRoot(async (root) => {
      const created = await createTitledPage(root, ".", "Kanban Board");
      expect(created.page.path).toBe("kanban-board");
      expect(await head(root, "kanban-board")).toEqual({
        title: "Kanban Board",
        name: "kanban-board",
      });
    });
  });

  test("a taken name gets a number, saved with it, and the title stays as typed", async () => {
    await inRoot(async (root) => {
      await createTitledPage(root, ".", "Kanban Board");
      const second = await createTitledPage(root, ".", "Kanban Board");
      expect(second.page.path).toBe("kanban-board-2");
      expect(await head(root, "kanban-board-2")).toEqual({
        title: "Kanban Board",
        name: "kanban-board-2",
      });
    });
  });

  test("a file with the name counts as taken too", async () => {
    await inRoot(async (root) => {
      await writeFile(join(root, "notes"), "", "utf8");
      expect((await createTitledPage(root, ".", "Notes")).page.path).toBe("notes-2");
    });
  });

  test("in a folder that ignores case, a name that differs only in case is taken", async () => {
    await inRoot(async (root) => {
      await mkdir(join(root, "Notes"));
      // A folder on macOS or Windows: `notes` finds `Notes`.
      const caseless: FileSystem = {
        ...nodeFileSystem,
        stat: async (path) => {
          const entries = await readdir(dirname(path)).catch(() => []);
          const found = entries.find(
            (entry) => entry.toLowerCase() === basename(path).toLowerCase(),
          );
          return nodeFileSystem.stat(found === undefined ? path : join(dirname(path), found));
        },
      };
      const created = await createTitledPage(root, ".", "notes", {
        fs: caseless,
        naming: { separator: "-", lowercase: false },
      });
      expect(created.page.path).toBe("notes-2");
    });
  });

  test("a name Windows reserves is numbered on every system", async () => {
    await inRoot(async (root) => {
      expect((await createTitledPage(root, ".", "CON")).page.path).toBe("con-2");
      expect((await createTitledPage(root, ".", "Aux.notes")).page.path).toBe("aux-2.notes");
    });
  });

  test("refuses a title that leaves no name, and writes nothing", async () => {
    await inRoot(async (root) => {
      const refusal = createTitledPage(root, ".", ' ?*"<> ');
      await expect(refusal).rejects.toBeInstanceOf(PageNameError);
      await expect(createTitledPage(root, ".", "...")).rejects.toThrow(
        "the folder name would be empty",
      );
      expect(await readdir(root)).toEqual([]);
    });
  });

  test("a child Page is named from its title too", async () => {
    await inRoot(async (root) => {
      await createPage(root, "trip");
      const child = await createChildPage(root, "trip", "Day One");
      expect(child.page.path).toBe("trip/day-one");
      expect(await head(root, "trip/day-one")).toEqual({ title: "Day One", name: "day-one" });
    });
  });

  test("a child title that leaves no name leaves a standalone parent as it was", async () => {
    await inRoot(async (root) => {
      await writeFile(join(root, "manual.md"), "# Manual", "utf8");
      await expect(createChildPage(root, "manual.md", "...")).rejects.toThrow(
        "the folder name would be empty",
      );
      const withSlash = createChildPage(root, "manual.md", "Beans/Peas");
      await expect(withSlash).rejects.toBeInstanceOf(PageNameError);
      expect(await readdir(root)).toEqual(["manual.md"]);
    });
  });
});
