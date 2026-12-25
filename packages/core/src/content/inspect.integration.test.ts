import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { FileSystemEntry } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { inspectContent } from "./inspect.js";
import { ContentInspectError } from "./types.js";

function fakeFs(entries: Record<string, FileSystemEntry>, textFiles: Record<string, string> = {}) {
  return {
    async stat(path: string): Promise<FileSystemEntry | null> {
      return entries[path] ?? null;
    },
    async readText(path: string): Promise<string> {
      const value = textFiles[path];
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
  };
}

describe("inspectContent", () => {
  test("normalizes the traversal root as a Container", async () => {
    const root = resolve("content-root");
    const node = await inspectContent(root, ".", {
      fs: fakeFs({ [root]: { kind: "directory" } }),
    });

    expect(node).toEqual({
      kind: "container",
      path: ".",
      name: "content-root",
      parentPath: null,
      system: false,
    });
  });

  test("normalizes a nested directory as a Container", async () => {
    const root = resolve("content-root");
    const node = await inspectContent(root, "docs", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [join(root, "docs")]: { kind: "directory" },
      }),
    });

    expect(node).toMatchObject({
      kind: "container",
      path: "docs",
      name: "docs",
      parentPath: ".",
      system: false,
    });
  });

  test("normalizes an arbitrary non-Markdown file as a File", async () => {
    const root = resolve("content-root");
    const file = join(root, "docs", "report.pdf");
    const node = await inspectContent(root, "docs/report.pdf", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [join(root, "docs")]: { kind: "directory" },
        [file]: { kind: "file" },
      }),
    });

    expect(node).toEqual({
      kind: "file",
      path: "docs/report.pdf",
      name: "report.pdf",
      parentPath: "docs",
      system: false,
    });
  });

  test("marks protected .nido descendants as system content", async () => {
    const root = resolve("content-root");
    const path = join(root, ".nido", "state.json");
    const node = await inspectContent(root, ".nido/state.json", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [join(root, ".nido")]: { kind: "directory" },
        [path]: { kind: "file" },
      }),
    });

    expect(node.system).toBe(true);
  });

  test("rejects paths that escape the traversal root", async () => {
    const root = resolve("content-root");
    await expect(
      inspectContent(root, "../outside.txt", {
        fs: fakeFs({ [root]: { kind: "directory" } }),
      }),
    ).rejects.toMatchObject({ code: "outside-root" });
  });

  test("does not reject a valid child whose name merely starts with two dots", async () => {
    const root = resolve("content-root");
    const child = join(root, "..notes");
    const node = await inspectContent(root, "..notes", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [child]: { kind: "directory" },
      }),
    });

    expect(node).toMatchObject({ kind: "container", path: "..notes" });
  });

  test("does not traverse through a symlink ancestor", async () => {
    const root = resolve("content-root");
    await expect(
      inspectContent(root, "shortcut/file.txt", {
        fs: fakeFs({
          [root]: { kind: "directory" },
          [join(root, "shortcut")]: { kind: "symlink" },
        }),
      }),
    ).rejects.toMatchObject({ code: "outside-root" });
  });

  test("classifies a final-path symlink as a discovery entry", async () => {
    const root = resolve("content-root");
    const shortcut = join(root, "shortcut");
    const entry = await inspectContent(root, "shortcut", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [shortcut]: { kind: "symlink" },
      }),
    });

    expect(entry).toEqual({
      entryKind: "symlink",
      path: "shortcut",
      name: "shortcut",
      parentPath: ".",
      system: false,
    });
  });

  test("classifies unsupported filesystem entries without pretending they are Files", async () => {
    const root = resolve("content-root");
    const socket = join(root, "socket");
    const entry = await inspectContent(root, "socket", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [socket]: { kind: "other" },
      }),
    });

    expect(entry).toEqual({
      entryKind: "unsupported",
      path: "socket",
      name: "socket",
      parentPath: ".",
      system: false,
    });
  });

  test("recognizes standalone Markdown as a Page", async () => {
    const root = resolve("content-root");
    const node = await inspectContent(root, "notes.md", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [join(root, "notes.md")]: { kind: "file" },
      }),
    });

    expect(node).toEqual({
      kind: "page",
      path: "notes.md",
      name: "notes.md",
      parentPath: ".",
      system: false,
      representation: "standalone-markdown",
      pagePath: "notes.md",
    });
  });

  test("recognizes a folder with page.md as a page-container Page", async () => {
    const root = resolve("content-root");
    const page = join(root, "project");
    const node = await inspectContent(root, "project", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [page]: { kind: "directory" },
        [join(page, "page.md")]: { kind: "file" },
      }),
    });

    expect(node).toEqual({
      kind: "page",
      path: "project",
      name: "project",
      parentPath: ".",
      system: false,
      representation: "page-container",
      pagePath: "project/page.md",
    });
  });

  test("recognizes the traversal root itself as a page-container when it has page.md", async () => {
    const root = resolve("content-root");
    const node = await inspectContent(root, ".", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [join(root, "page.md")]: { kind: "file" },
      }),
    });

    expect(node).toEqual({
      kind: "page",
      path: ".",
      name: "content-root",
      parentPath: null,
      system: false,
      representation: "page-container",
      pagePath: "page.md",
    });
  });

  test("collapses direct page.md inspection to the parent page-container", async () => {
    const root = resolve("content-root");
    const page = join(root, "project");
    const node = await inspectContent(root, "project/page.md", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [page]: { kind: "directory" },
        [join(page, "page.md")]: { kind: "file" },
      }),
    });

    expect(node).toEqual({
      kind: "page",
      path: "project",
      name: "project",
      parentPath: ".",
      system: false,
      representation: "page-container",
      pagePath: "project/page.md",
    });
  });

  test("does not treat a folder without page.md as a Page", async () => {
    const root = resolve("content-root");
    const folder = join(root, "project");
    const node = await inspectContent(root, "project", {
      fs: fakeFs({
        [root]: { kind: "directory" },
        [folder]: { kind: "directory" },
      }),
    });

    expect("kind" in node ? node.kind : undefined).toBe("container");
  });

  test("does not treat a page.md symlink as a page-container body", async () => {
    const root = resolve("content-root");
    const page = join(root, "project");
    const fs = fakeFs({
      [root]: { kind: "directory" },
      [page]: { kind: "directory" },
      [join(page, "page.md")]: { kind: "symlink" },
    });

    const parent = await inspectContent(root, "project", { fs });
    const rawPage = await inspectContent(root, "project/page.md", { fs });

    expect("kind" in parent ? parent.kind : undefined).toBe("container");
    expect(rawPage).toMatchObject({ entryKind: "symlink", path: "project/page.md" });
  });

  test("normalizes valid .nido-ref files as ReferenceNode without forcing resolution", async () => {
    const root = resolve("content-root");
    const reference = join(root, "project.nido-ref");
    const targetId = createId();
    const node = await inspectContent(root, "project.nido-ref", {
      fs: fakeFs(
        {
          [root]: { kind: "directory" },
          [reference]: { kind: "file" },
        },
        {
          [reference]: `schema: nido.reference.v1
target:
  id: ${targetId}
  path: projects/app-redesign
label: App Redesign
`,
        },
      ),
    });

    expect(node).toEqual({
      kind: "reference",
      path: "project.nido-ref",
      name: "project.nido-ref",
      parentPath: ".",
      system: false,
      referenceSchema: "nido.reference.v1",
      target: { id: targetId, path: "projects/app-redesign" },
      label: "App Redesign",
      resolution: "unchecked",
    });
  });

  test("supports authoritative resolved and unresolved reference states through a resolver", async () => {
    const root = resolve("content-root");
    const reference = join(root, "project.nido-ref");
    const targetId = createId();
    const fs = fakeFs(
      {
        [root]: { kind: "directory" },
        [reference]: { kind: "file" },
      },
      {
        [reference]: `schema: nido.reference.v1
target:
  id: ${targetId}
`,
      },
    );

    const resolved = await inspectContent(root, "project.nido-ref", {
      fs,
      resolveReference: async () => "resolved",
    });
    const unresolved = await inspectContent(root, "project.nido-ref", {
      fs,
      resolveReference: async () => "unresolved",
    });

    expect(resolved).toMatchObject({ kind: "reference", resolution: "resolved" });
    expect(unresolved).toMatchObject({ kind: "reference", resolution: "unresolved" });
  });

  test("surfaces malformed .nido-ref files as invalid-reference discovery entries", async () => {
    const root = resolve("content-root");
    const reference = join(root, "broken.nido-ref");
    const entry = await inspectContent(root, "broken.nido-ref", {
      fs: fakeFs(
        {
          [root]: { kind: "directory" },
          [reference]: { kind: "file" },
        },
        {
          [reference]: "schema: nido.reference.v1\ntarget:\n  id: not-a-uuid\n",
        },
      ),
    });

    expect(entry).toMatchObject({
      entryKind: "invalid-reference",
      path: "broken.nido-ref",
      name: "broken.nido-ref",
      parentPath: ".",
      system: false,
    });
    expect("error" in entry ? entry.error : "").toContain("Invalid .nido-ref schema");
  });

  test("inspects real filesystem content without writing to it", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-content-"));
    try {
      await mkdir(join(root, "docs"));
      await mkdir(join(root, "project"));
      await writeFile(join(root, "docs", "report.txt"), "hello", "utf8");
      await writeFile(join(root, "project", "page.md"), "# Project", "utf8");
      await writeFile(join(root, "notes.md"), "# Notes", "utf8");
      const beforeEntries = await readdir(root);
      const beforeContents = await readFile(join(root, "docs", "report.txt"), "utf8");
      const beforePageContents = await readFile(join(root, "project", "page.md"), "utf8");
      const beforeNotesContents = await readFile(join(root, "notes.md"), "utf8");

      const folder = await inspectContent(root, "docs");
      const file = await inspectContent(root, "docs/report.txt");
      const pageContainer = await inspectContent(root, "project");
      const rawPageFile = await inspectContent(root, "project/page.md");
      const standalonePage = await inspectContent(root, "notes.md");

      expect("kind" in folder ? folder.kind : undefined).toBe("container");
      expect(file).toMatchObject({
        kind: "file",
        path: "docs/report.txt",
        parentPath: "docs",
      });
      expect(pageContainer).toMatchObject({
        kind: "page",
        path: "project",
        representation: "page-container",
        pagePath: "project/page.md",
      });
      expect(rawPageFile).toEqual(pageContainer);
      expect(standalonePage).toMatchObject({
        kind: "page",
        path: "notes.md",
        representation: "standalone-markdown",
        pagePath: "notes.md",
      });
      expect(await readdir(root)).toEqual(beforeEntries);
      expect(await readFile(join(root, "docs", "report.txt"), "utf8")).toBe(beforeContents);
      expect(await readFile(join(root, "project", "page.md"), "utf8")).toBe(beforePageContents);
      expect(await readFile(join(root, "notes.md"), "utf8")).toBe(beforeNotesContents);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reports missing content explicitly", async () => {
    const root = resolve("content-root");
    try {
      await inspectContent(root, "missing.pdf", {
        fs: fakeFs({ [root]: { kind: "directory" } }),
      });
      throw new Error("expected inspectContent to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ContentInspectError);
      expect(error).toMatchObject({ code: "not-found" });
    }
  });
});
