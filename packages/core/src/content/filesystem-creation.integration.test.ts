import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createMarkdownAction } from "../action-runs/create-actions.js";
import { runAction } from "../action-runs/define-action.js";
import { createContainer, createFile, typedItemPlace } from "./filesystem-creation.js";

const createMarkdown = (root: string, folder: string, name: string) =>
  runAction(
    createMarkdownAction,
    { folder, name },
    { folder: root, inTurn: (_turn, task) => task() },
  );

describe("filesystem content creation", () => {
  test("creates containers, files, and Markdown without semantic metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-filesystem-"));
    try {
      expect(await createContainer(root, "notes")).toEqual({ kind: "container", path: "notes" });
      expect(await createFile(root, "notes/data.json")).toEqual({
        kind: "file",
        path: "notes/data.json",
      });
      expect(await createMarkdown(root, "notes", "readme")).toEqual({
        path: "notes/readme.md",
      });

      expect(await readFile(join(root, "notes", "data.json"), "utf8")).toBe("");
      expect(await readFile(join(root, "notes", "readme.md"), "utf8")).toBe("");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("preserves explicit Markdown extensions and rejects misleading ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-markdown-"));
    try {
      expect(await createMarkdown(root, ".", "notes.markdown")).toEqual({
        path: "notes.markdown",
      });
      await expect(createMarkdown(root, ".", "notes.txt")).rejects.toThrow(
        "Markdown path must end in .md or .markdown",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("requires existing parents and never overwrites existing paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-collision-"));
    try {
      await writeFile(join(root, "existing.txt"), "keep", "utf8");

      await expect(createFile(root, "existing.txt")).rejects.toThrow("target already exists");
      await expect(createContainer(root, "missing/child")).rejects.toThrow(
        "parent must already exist as a directory",
      );
      expect(await readFile(join(root, "existing.txt"), "utf8")).toBe("keep");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses targets in .git, and writes nothing", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-tool-folders-"));
    try {
      await mkdir(join(root, ".git"));
      await mkdir(join(root, "code", ".git"), { recursive: true });

      await expect(createFile(root, ".git/config")).rejects.toThrow(
        "Unable to write in `.git`: `.git/config`",
      );
      // `.GIT` is the same folder as `.git` on macOS and Windows.
      await expect(createMarkdown(root, ".GIT", "notes")).rejects.toThrow(
        "Unable to write in `.git`",
      );
      await expect(createContainer(root, "code/.git/hooks")).rejects.toThrow(
        "Unable to write in `.git`",
      );
      await expect(createFile(root, "code/.git")).rejects.toThrow("Unable to write in `.git`");

      expect(await readdir(join(root, ".git"))).toEqual([]);
      expect(await readdir(join(root, "code", ".git"))).toEqual([]);
      expect((await readdir(root)).sort()).toEqual([".git", "code"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("creates in a sync tool's folders like anywhere else", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-sync-folders-"));
    try {
      await mkdir(join(root, ".stversions"));
      await createFile(root, ".stignore");
      await createMarkdown(root, ".stversions", "notes");
      expect((await readdir(root)).sort()).toEqual([".stignore", ".stversions"]);
      expect(await readdir(join(root, ".stversions"))).toEqual(["notes.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks protected .nido targets and symlink ancestors", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-create-safe-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-create-safe-outside-"));
    try {
      await mkdir(join(root, ".nido"));
      await expect(createFile(root, ".nido/private.txt")).rejects.toThrow(
        "Unable to write in `.nido`: `.nido/private.txt`",
      );

      await symlink(outside, join(root, "shortcut"), "dir");
      await expect(typedItemPlace("markdown", root, "shortcut/note")).rejects.toThrow("symlink");
      await expect(createMarkdown(root, "shortcut", "note")).rejects.toThrow("doesn't exist");
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
