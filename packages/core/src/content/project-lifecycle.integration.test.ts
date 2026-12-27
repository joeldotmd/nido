import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId } from "../utils/id.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { NEW_PROJECT_TEMPLATES } from "./create-item.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { createProject, promoteProjectRoot } from "./project-lifecycle.js";

describe("Project lifecycle", () => {
  test("creates a canonical General Project with page metadata and no generated README", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-create-"));
    try {
      const created = await createProject(root, "demo", { idFactory: createId });
      expect(created.subtype).toBe("general");
      const pageRaw = await readFile(join(root, "demo", "page.md"), "utf8");
      expect(readNidoPageMetadata(pageRaw)).toMatchObject({
        schema: "nido.page.v1",
        id: created.id,
        role: "project",
      });
      expect(parseFrontmatter(pageRaw).data.title).toBe("demo");
      expect(pageRaw).not.toContain("Project Name");
      expect(pageRaw).toContain("## Overview");
      expect(await readdir(join(root, "demo"))).toContain("planning");
      await expect(readFile(join(root, "demo", "README.md"), "utf8")).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test.each([...NEW_PROJECT_TEMPLATES])(
    "starts a %s Project with its name as its title and no heading of the template's",
    async (subtype) => {
      const root = await mkdtemp(join(tmpdir(), "nido-project-title-"));
      try {
        const created = await createProject(root, "Garden Plan", { subtype });
        expect(created.page.path).toBe("garden-plan");
        const raw = await readFile(join(root, "garden-plan", "page.md"), "utf8");
        const { data, content } = parseFrontmatter(raw);
        expect(data.title).toBe("Garden Plan");
        expect(readNidoPageMetadata(raw)).toMatchObject({ name: "garden-plan" });
        expect(content).toStartWith("## ");
        expect(raw).not.toMatch(/Project Name|Research Project/u);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  test("saves no title when told to, so the Project's title is made from its name", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-untitled-"));
    try {
      await createProject(root, "general-project", { title: null });
      const raw = await readFile(join(root, "general-project", "page.md"), "utf8");
      expect(parseFrontmatter(raw).data).not.toHaveProperty("title");
      expect(raw).not.toContain("Project Name");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("initializes approved Software Project capabilities from template configuration", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-software-"));
    try {
      await createProject(root, "app", { subtype: "software" });
      const metadata = readNidoPageMetadata(await readFile(join(root, "app", "page.md"), "utf8"));
      expect(metadata).toMatchObject({
        role: "project",
        capabilities: ["planning", "repositories"],
      });
      expect(await readdir(join(root, "app"))).toContain("repos");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("promotes an existing root without changing README or existing children", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-promote-"));
    try {
      await mkdir(join(root, "existing"));
      const readme = "# External README\n\nKeep this exactly.\n";
      await writeFile(join(root, "existing", "README.md"), readme, "utf8");
      await writeFile(join(root, "existing", "notes.txt"), "notes", "utf8");

      const promoted = await promoteProjectRoot(root, "existing");
      expect(promoted.reused).toBe(false);
      expect(
        readNidoPageMetadata(await readFile(join(root, "existing", "page.md"), "utf8")),
      ).toMatchObject({
        id: promoted.id,
        role: "project",
      });
      expect(await readFile(join(root, "existing", "README.md"), "utf8")).toBe(readme);
      expect(await readFile(join(root, "existing", "notes.txt"), "utf8")).toBe("notes");

      const rerun = await promoteProjectRoot(root, "existing");
      expect(rerun).toMatchObject({ id: promoted.id, reused: true });
      expect(await readFile(join(root, "existing", "README.md"), "utf8")).toBe(readme);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("promotes an existing canonical Page to Project without changing UUID, body, or children", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-promote-page-"));
    try {
      await mkdir(join(root, "existing"));
      const id = createId();
      const body = "# Existing Page\n\nKeep this body exactly.\n";
      await writeFile(
        join(root, "existing", "page.md"),
        createNidoPageDocument(id, body, { tags: ["keep"] }),
        "utf8",
      );
      await writeFile(join(root, "existing", "notes.txt"), "notes", "utf8");

      const promoted = await promoteProjectRoot(root, "existing");
      expect(promoted).toMatchObject({ id, reused: false });
      const raw = await readFile(join(root, "existing", "page.md"), "utf8");
      expect(readNidoPageMetadata(raw)).toMatchObject({ id, role: "project", tags: ["keep"] });
      expect(raw.endsWith(body)).toBe(true);
      expect(await readFile(join(root, "existing", "notes.txt"), "utf8")).toBe("notes");
      expect((await readdir(join(root, "existing"))).sort()).toEqual(["notes.txt", "page.md"]);

      const rerun = await promoteProjectRoot(root, "existing");
      expect(rerun).toMatchObject({ id, reused: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps every field and the body as they were when a page becomes a project", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-promote-fields-"));
    try {
      const nido = `nido:\n  schema: nido.page.v1\n  id: ${createId()}\n`;
      const pages = [
        // Check for trimming before the first field name and after the last value,
        // including blank lines at the end of a multiline value.
        ["name", `---\n\u3000東京: 1\n${nido}---\nBody\n`],
        ["value", `---\n${nido}note: 東京\u3000\n---\nBody\n`],
        ["two-breaks", `---\n${nido}note: |+\n  東京\n\n...\n---\nBody\n`],
        ["three-breaks", `---\n${nido}note: "東京\\n\\n\\n"\n---\nBody\n`],
        ["nested-breaks", `---\n${nido}note:\n  deep: ["東京\\n\\n"]\n---\nBody\n`],
        ["last-line", `---\n${nido}note: "東京\\n\u3000"\n---\nBody\n`],
        ["empty-lines", `---\n${nido}---\n\n\nBody\n`],
        // Both bodies start with a Markdown divider. The second also looks like frontmatter.
        ["rule", `---\n${nido}---\n---\nBody\n`],
        ["fields", `---\n${nido}---\n---\nmore: 1\n---\nBody\n`],
      ] satisfies [string, string][];
      for (const [name, text] of pages) {
        await mkdir(join(root, name));
        await writeFile(join(root, name, "page.md"), text, "utf8");
        await promoteProjectRoot(root, name);
        const before = parseFrontmatter(text);
        const after = parseFrontmatter(await readFile(join(root, name, "page.md"), "utf8"));
        expect(after.data).toEqual({
          ...before.data,
          nido: { ...before.data.nido, role: "project" },
        });
        expect(after.content).toBe(before.content);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not silently replace another semantic Page role during Project promotion", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-promote-role-conflict-"));
    try {
      await mkdir(join(root, "existing"));
      const id = createId();
      await writeFile(
        join(root, "existing", "page.md"),
        createNidoPageDocument(id, "# Area\n", { role: "area" }),
        "utf8",
      );
      await expect(promoteProjectRoot(root, "existing")).rejects.toThrow('already has role "area"');
      expect(
        readNidoPageMetadata(await readFile(join(root, "existing", "page.md"), "utf8")),
      ).toMatchObject({
        id,
        role: "area",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks conversion when page.md exists but is not a canonical Nido Page", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-project-conflict-"));
    try {
      await mkdir(join(root, "existing"));
      await writeFile(join(root, "existing", "page.md"), "# User page\n", "utf8");
      await expect(promoteProjectRoot(root, "existing")).rejects.toThrow(
        "Existing page.md is not a canonical Nido page",
      );
      expect(await readFile(join(root, "existing", "page.md"), "utf8")).toBe("# User page\n");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
