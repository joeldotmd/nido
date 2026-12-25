import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId } from "../utils/id.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { readContent } from "./read.js";

describe("readContent", () => {
  test("reads canonical Page body, raw source, metadata, and Files-view children", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-page-"));
    try {
      const id = createId();
      await mkdir(join(root, "project"));
      await writeFile(
        join(root, "project", "page.md"),
        createNidoPageDocument(id, "# Project\n\nBody\n", { role: "project" }),
        "utf8",
      );
      await writeFile(join(root, "project", "notes.txt"), "notes", "utf8");

      const result = await readContent(root, "project");

      expect(result).toMatchObject({
        kind: "page",
        node: { kind: "page", path: "project", representation: "page-container" },
        body: "# Project\n\nBody\n",
        metadata: { schema: "nido.page.v1", id, role: "project" },
        issues: [],
      });
      expect(result.kind === "page" ? result.source : "").toContain("nido.page.v1");
      expect(result.kind === "page" ? result.children.map((entry) => entry.path) : []).toEqual([
        "project/notes.txt",
      ]);
      expect((await readdir(join(root, "project"))).sort()).toEqual(["notes.txt", "page.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads standalone Markdown as a Page without requiring Nido metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-markdown-"));
    try {
      await writeFile(join(root, "notes.md"), "# Notes\n\nHello\n", "utf8");
      const result = await readContent(root, "notes.md");

      expect(result).toEqual({
        kind: "page",
        node: {
          kind: "page",
          path: "notes.md",
          name: "notes.md",
          parentPath: ".",
          system: false,
          representation: "standalone-markdown",
          pagePath: "notes.md",
        },
        body: "# Notes\n\nHello\n",
        source: "# Notes\n\nHello\n",
        metadata: null,
        issues: [],
        children: [],
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reports invalid Page metadata as an issue instead of throwing", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-invalid-"));
    try {
      await mkdir(join(root, "broken"));
      const source = "---\nnido:\n  schema: nido.page.v1\n  id: not-a-uuid\n---\n# Broken\n";
      await writeFile(join(root, "broken", "page.md"), source, "utf8");
      const result = await readContent(root, "broken");

      expect(result).toMatchObject({ kind: "page", body: "# Broken\n", source, metadata: null });
      expect(result.kind === "page" && result.issues).toEqual([
        {
          code: "invalid-page-metadata",
          message: "Unable to read this Page's metadata: its ID isn't valid.",
        },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reports frontmatter that isn't valid YAML, keeping the whole source as the body", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-yaml-"));
    try {
      const source = "---\nnido: [\n---\n# Broken\n";
      await writeFile(join(root, "broken.md"), source, "utf8");
      const result = await readContent(root, "broken.md");

      expect(result).toMatchObject({ kind: "page", body: source, metadata: null });
      expect(result.kind === "page" && result.issues).toEqual([
        {
          code: "invalid-page-metadata",
          message:
            "Unable to read this Page's metadata: its frontmatter isn't valid YAML (line 2).",
        },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("returns generated-container presentation children and actions for folder-only content", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-container-"));
    try {
      await mkdir(join(root, "planning"));
      await writeFile(join(root, "planning", "roadmap.md"), "# Roadmap", "utf8");
      await writeFile(join(root, "planning", "budget.csv"), "year,total\n2026,1", "utf8");

      const result = await readContent(root, "planning");
      expect(result).toMatchObject({
        kind: "container",
        node: { kind: "container", path: "planning" },
        presentation: {
          kind: "generated-container",
          actions: { addPageContent: true, createChildPage: true },
        },
      });
      expect(
        result.kind === "container" ? result.presentation.children.map((entry) => entry.path) : [],
      ).toEqual(["planning/budget.csv", "planning/roadmap.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reads UTF-8 text regardless of filename and leaves binary formats opaque", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-file-"));
    try {
      await writeFile(join(root, "notes.txt"), "hello", "utf8");
      await writeFile(join(root, ".env"), "PORT=3000\n", "utf8");
      await writeFile(join(root, ".env.local"), "LOCAL=true\n", "utf8");
      await writeFile(join(root, ".gitignore"), "node_modules\n", "utf8");
      await writeFile(join(root, "Dockerfile"), "FROM scratch\n", "utf8");
      await writeFile(join(root, "image.png"), Uint8Array.from([0, 1, 2, 3]));

      expect(await readContent(root, "notes.txt")).toMatchObject({
        kind: "file",
        content: { kind: "text", text: "hello" },
      });
      expect(await readContent(root, ".env")).toMatchObject({
        kind: "file",
        content: { kind: "text", text: "PORT=3000\n" },
      });
      expect(await readContent(root, ".env.local")).toMatchObject({
        kind: "file",
        content: { kind: "text", text: "LOCAL=true\n" },
      });
      expect(await readContent(root, ".gitignore")).toMatchObject({
        kind: "file",
        content: { kind: "text", text: "node_modules\n" },
      });
      expect(await readContent(root, "Dockerfile")).toMatchObject({
        kind: "file",
        content: { kind: "text", text: "FROM scratch\n" },
      });
      expect(await readContent(root, "image.png")).toMatchObject({
        kind: "file",
        content: { kind: "unavailable", reason: "binary-or-unsupported-text-format" },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("returns References as normalized content without dereferencing arbitrary bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-reference-"));
    try {
      const id = createId();
      await writeFile(
        join(root, "project.nido-ref"),
        `schema: nido.reference.v1\ntarget:\n  id: ${id}\n  path: projects/app\n`,
        "utf8",
      );

      expect(await readContent(root, "project.nido-ref")).toMatchObject({
        kind: "reference",
        node: {
          kind: "reference",
          target: { id, path: "projects/app" },
          resolution: "unchecked",
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses discovery-only symlink entries instead of following them", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-read-symlink-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-read-symlink-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "secret", "utf8");
      await symlink(join(outside, "secret.txt"), join(root, "shortcut.txt"), "file");

      await expect(readContent(root, "shortcut.txt")).rejects.toMatchObject({
        code: "not-readable",
      });
      expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("secret");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
