import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { nidoTempName } from "../filesystem/nest-exclusions.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { createId } from "../utils/id.js";
import { nodeGitRepositoryService, type GitRepositoryService } from "./git-repository.js";
import { DEFAULT_HIDDEN_RULES, type HiddenRules } from "./hidden-rules.js";
import type { ItemType } from "./item-types.js";
import { createNidoPageDocument } from "./page-metadata.js";
import {
  listContent,
  listContentWithHidden,
  streamContentTree,
  treeContent,
  treeContentWithSummary,
} from "./traversal.js";

const execFileAsync = promisify(execFile);

const HIDE_GIT_IGNORED = { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true };

describe("content traversal", () => {
  test("lists and trees mixed real filesystem content without exposing raw page.md", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-tree-"));
    const targetId = createId();
    try {
      await mkdir(join(root, "project", "child"), { recursive: true });
      await mkdir(join(root, "ordinary"));
      await mkdir(join(root, ".nido"));
      await writeFile(join(root, "project", "page.md"), "# Project", "utf8");
      await writeFile(join(root, "project", "report.pdf"), "pdf", "utf8");
      await writeFile(join(root, "project", "child", "notes.md"), "# Child Notes", "utf8");
      await writeFile(join(root, "notes.md"), "# Notes", "utf8");
      await writeFile(join(root, "image.png"), "png", "utf8");
      await writeFile(join(root, ".nido", "state.json"), "{}", "utf8");
      await writeFile(
        join(root, "project.nido-ref"),
        `schema: nido.reference.v1
target:
  id: ${targetId}
  path: project
label: Project
`,
        "utf8",
      );
      await writeFile(
        join(root, "broken.nido-ref"),
        "schema: nido.reference.v1\ntarget:\n  id: broken\n",
        "utf8",
      );
      await symlink(join(root, "project"), join(root, "shortcut"), "dir");

      const beforeRoot = await readdir(root);
      const beforePage = await readFile(join(root, "project", "page.md"), "utf8");

      const children = await listContent(root, ".");
      expect(children.map((entry) => entry.path)).toEqual([
        "broken.nido-ref",
        "image.png",
        "notes.md",
        "ordinary",
        "project",
        "project.nido-ref",
        "shortcut",
      ]);
      expect(children.some((entry) => entry.path === ".nido")).toBe(false);
      expect(children.find((entry) => entry.path === "project")).toMatchObject({
        kind: "page",
        representation: "page-container",
      });
      expect(children.find((entry) => entry.path === "project.nido-ref")).toMatchObject({
        kind: "reference",
        resolution: "unchecked",
      });
      expect(children.find((entry) => entry.path === "broken.nido-ref")).toMatchObject({
        entryKind: "invalid-reference",
      });
      expect(children.find((entry) => entry.path === "shortcut")).toMatchObject({
        entryKind: "symlink",
      });

      const projectChildren = await listContent(root, "project");
      expect(projectChildren.map((entry) => entry.path)).toEqual([
        "project/child",
        "project/report.pdf",
      ]);
      expect(projectChildren.some((entry) => entry.path === "project/page.md")).toBe(false);

      const tree = await treeContent(root, ".");
      const projectTree = tree.children.find((child) => child.entry.path === "project");
      const shortcutTree = tree.children.find((child) => child.entry.path === "shortcut");
      expect(projectTree?.children.map((child) => child.entry.path)).toEqual([
        "project/child",
        "project/report.pdf",
      ]);
      expect(
        projectTree?.children
          .find((child) => child.entry.path === "project/child")
          ?.children.map((child) => child.entry.path),
      ).toEqual(["project/child/notes.md"]);
      expect(shortcutTree?.children).toEqual([]);

      expect(await readdir(root)).toEqual(beforeRoot);
      expect(await readFile(join(root, "project", "page.md"), "utf8")).toBe(beforePage);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("includes protected .nido content only when requested", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-system-tree-"));
    try {
      await mkdir(join(root, ".nido"));
      await writeFile(join(root, ".nido", "state.json"), "{}", "utf8");

      expect((await listContent(root, ".")).map((entry) => entry.path)).toEqual([]);

      const visible = await listContent(root, ".", { includeSystem: true });
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({
        kind: "container",
        path: ".nido",
        system: true,
      });

      const systemTree = await treeContent(root, ".", { includeSystem: true });
      const dotNido = systemTree.children.find((child) => child.entry.path === ".nido");
      expect(dotNido?.children[0]?.entry).toMatchObject({
        kind: "file",
        path: ".nido/state.json",
        system: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("leaves out Nido's temp files, neither listed nor counted as hidden", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-temp-tree-"));
    try {
      await mkdir(join(root, "notes"));
      await writeFile(join(root, "notes", "plan.md"), "Page\n", "utf8");
      await writeFile(join(root, "notes", nidoTempName("plan.md", createId())), "Page\n", "utf8");

      const listed = await listContentWithHidden(root, "notes", { includeSystem: true });
      expect(listed.entries.map(({ entry }) => entry.path)).toEqual(["notes/plan.md"]);
      expect(listed.hiddenCount).toBe(0);
      const tree = await treeContent(root, ".", { includeSystem: true });
      const notes = tree.children.find((child) => child.entry.path === "notes");
      expect(notes?.children.map((child) => child.entry.path)).toEqual(["notes/plan.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("bounds recursive tree materialization with maxDepth", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-depth-tree-"));
    try {
      await mkdir(join(root, "a", "b", "c"), { recursive: true });
      await writeFile(join(root, "a", "b", "c", "leaf.txt"), "leaf", "utf8");

      const result = await treeContentWithSummary(root, ".", { maxDepth: 2 });
      const tree = result.tree;
      const a = tree.children.find((child) => child.entry.path === "a");
      const b = a?.children.find((child) => child.entry.path === "a/b");
      expect(b).toBeDefined();
      expect(b?.children).toEqual([]);
      expect(result.summary).toMatchObject({
        maxDepth: 2,
        truncatedByDepth: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("recognizes Git repository roots and prunes nested repositories by default", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-repo-boundary-"));
    try {
      for (const name of ["one", "two"]) {
        const repo = join(root, name);
        await mkdir(join(repo, "src"), { recursive: true });
        await writeFile(join(repo, "src", "index.ts"), "export {};", "utf8");
        await writeGitRepository(repo);
      }

      const listed = await listContent(root, ".");
      expect(listed.map((entry) => entry.name)).toEqual(["one", "two"]);
      expect(listed.every((entry) => "kind" in entry && entry.repository?.kind === "git")).toBe(
        true,
      );

      const events = [];
      for await (const event of streamContentTree(root, ".", { maxEntries: 100 })) {
        events.push(event);
      }
      const entries = events.filter((event) => event.kind === "entry");
      const summary = events.find((event) => event.kind === "summary");
      expect(entries.map((event) => event.entry.path)).toEqual([".", "one", "two"]);
      expect(summary).toMatchObject({
        kind: "summary",
        summary: { prunedRepositories: 2 },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("asks Git once whether the folder it lists or walks is in a repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-repo-asks-"));
    try {
      await writeGitRepository(root);
      await writeFile(join(root, ".gitignore"), "*.log\n", "utf8");
      await writeFile(join(root, "debug.log"), "log", "utf8");
      // Both repository detection and ignore checks must use the injected service even when Git
      // would disagree.
      const asked: string[] = [];
      const git: GitRepositoryService = {
        ...nodeGitRepositoryService,
        findRepositoryRoot: async (path) => {
          asked.push(path);
          return null;
        },
      };

      const listed = await listContentWithHidden(root, ".", { git });
      expect(listed.entries).toEqual([
        expect.objectContaining({ hidden: { gitIgnored: false, revealedBy: null } }),
      ]);
      expect(asked).toHaveLength(1);

      asked.length = 0;
      const { tree } = await treeContentWithSummary(root, ".", { git });
      expect(tree.entry).not.toHaveProperty("repository");
      expect(asked).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("lists by the hidden-file rules: Git-ignored both ways, page.md and the peek", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-list-hidden-"));
    try {
      await writeGitRepository(root);
      await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
      await mkdir(join(root, ".github", "workflows"), { recursive: true });
      await mkdir(join(root, "project"));
      await writeFile(join(root, ".gitignore"), "node_modules/\n", "utf8");
      await writeFile(join(root, ".github", "workflows", "ci.yml"), "on: push\n", "utf8");
      await writeFile(join(root, "project", "page.md"), "# Project\n", "utf8");
      await writeFile(join(root, "notes.txt"), "notes", "utf8");

      const shown = { gitIgnored: false, revealedBy: null };
      const listed = async (path: string, hidden: Partial<HiddenRules> = {}) => {
        const result = await listContentWithHidden(root, path, {
          hidden: { ...DEFAULT_HIDDEN_RULES, ...hidden },
        });
        return {
          hiddenCount: result.hiddenCount,
          items: result.entries.map(({ entry, hidden }) => [entry.name, hidden]),
        };
      };

      // .git, .github and .gitignore are hidden; node_modules is dimmed.
      expect(await listed(".")).toEqual({
        hiddenCount: 3,
        items: [
          ["node_modules", { gitIgnored: true, revealedBy: null }],
          ["notes.txt", shown],
          ["project", shown],
        ],
      });
      expect(await listed(".", { hideGitIgnored: true })).toEqual({
        hiddenCount: 4,
        items: [
          ["notes.txt", shown],
          ["project", shown],
        ],
      });
      expect(await listed(".", { hideGitIgnored: true, showHidden: true })).toEqual({
        hiddenCount: 0,
        items: [
          [".git", { gitIgnored: false, revealedBy: "implementation" }],
          [".github", { gitIgnored: false, revealedBy: "dotfile" }],
          [".gitignore", { gitIgnored: false, revealedBy: "dotfile" }],
          ["node_modules", { gitIgnored: true, revealedBy: "git-ignore" }],
          ["notes.txt", shown],
          ["project", shown],
        ],
      });

      expect(await listed("project")).toEqual({ hiddenCount: 1, items: [] });
      expect(await listed("project", { showHidden: true })).toEqual({
        hiddenCount: 0,
        items: [["page.md", { gitIgnored: false, revealedBy: "implementation" }]],
      });
      // A hidden folder asked for by path shows what's inside, revealed.
      expect(await listed(".github")).toEqual({
        hiddenCount: 0,
        items: [["workflows", { gitIgnored: false, revealedBy: "dotfile" }]],
      });
      const { tree } = await treeContentWithSummary(root, ".github");
      expect(tree.children.flatMap((node) => node.children).map((node) => node.entry.path)).toEqual(
        [".github/workflows/ci.yml"],
      );
      // --internal shows .git as it is.
      const internal = await listContent(root, ".", { includeRepositoryInternal: true });
      expect(internal.map((entry) => entry.name)).toContain(".git");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("sorts each folder by the sort order, in lists and trees", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-sort-"));
    try {
      await mkdir(join(root, "b-folder"));
      await writeFile(join(root, "b-folder", "small.txt"), "1", "utf8");
      await writeFile(join(root, "b-folder", "large.txt"), "1234567890", "utf8");
      await writeFile(join(root, "a.txt"), "12345", "utf8");
      await writeFile(join(root, "c.txt"), "123", "utf8");

      expect((await listContent(root, ".")).map((entry) => entry.name)).toEqual([
        "a.txt",
        "b-folder",
        "c.txt",
      ]);
      const bySize = { by: "size", direction: "descending", folders: "last" } as const;
      expect(
        (await listContent(root, ".", { sortOrder: bySize })).map((entry) => entry.name),
      ).toEqual(["a.txt", "c.txt", "b-folder"]);

      const names: string[] = [];
      for await (const event of streamContentTree(root, ".", { sortOrder: bySize })) {
        if (event.kind === "entry") names.push(event.entry.path);
      }
      expect(names).toEqual([
        ".",
        "a.txt",
        "c.txt",
        "b-folder",
        "b-folder/large.txt",
        "b-folder/small.txt",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("recognizes Git repositories through a trusted aliased ancestor path", async () => {
    const actualBase = await mkdtemp(join(tmpdir(), "nido-repo-alias-actual-"));
    const aliasBase = await mkdtemp(join(tmpdir(), "nido-repo-alias-holder-"));
    try {
      const actualParent = join(actualBase, "real-parent");
      const actualInner = join(actualParent, "inner");
      const actualRepo = join(actualInner, "repo");
      const aliasParent = join(aliasBase, "alias-parent");
      await mkdir(actualRepo, { recursive: true });
      await symlink(actualParent, aliasParent, process.platform === "win32" ? "junction" : "dir");
      const aliasedRepo = join(aliasParent, "inner", "repo");

      await writeGitRepository(actualRepo);
      await mkdir(join(actualRepo, "node_modules", "pkg"), { recursive: true });
      await writeFile(join(actualRepo, ".gitignore"), "node_modules/\n", "utf8");
      await writeFile(join(actualRepo, "node_modules", "pkg", "index.js"), "dep", "utf8");
      await writeFile(join(actualRepo, "tracked.txt"), "tracked", "utf8");

      const tree = await treeContent(aliasedRepo, ".", {
        maxEntries: 50,
        hidden: HIDE_GIT_IGNORED,
      });
      expect(tree.entry).toMatchObject({ repository: { kind: "git" } });
      expect(tree.children.map((child) => child.entry.path)).toContain("tracked.txt");
      expect(tree.children.map((child) => child.entry.path)).not.toContain("node_modules");
    } finally {
      await rm(aliasBase, { recursive: true, force: true });
      await rm(actualBase, { recursive: true, force: true });
    }
  });

  test("does not treat a stray .git marker as an authoritative repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-false-git-marker-"));
    try {
      await mkdir(join(root, ".git"));
      await mkdir(join(root, "content"));
      await writeFile(join(root, "content", "note.txt"), "hello", "utf8");

      const events = [];
      for await (const event of streamContentTree(root, ".", {
        maxDepth: 3,
        maxEntries: 20,
      })) {
        events.push(event);
      }

      const paths = events
        .filter((event) => event.kind === "entry")
        .map((event) => event.entry.path);
      expect(paths).toContain("content");
      expect(paths).toContain("content/note.txt");
      expect(events.at(-1)).toMatchObject({
        kind: "summary",
        summary: {
          hiddenRepositoryInternals: 0,
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("uses Git ignore rules, nested .gitignore files, and keeps tracked ignored matches visible", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-gitignore-tree-"));
    try {
      await execFileAsync("git", ["init", "-q", root]);
      await mkdir(join(root, "src", "generated"), { recursive: true });
      await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
      await mkdir(join(root, "dist"), { recursive: true });
      await mkdir(join(root, ".nido"), { recursive: true });
      await writeFile(join(root, ".gitignore"), "node_modules/\ndist/\n*.log\n.nido/\n", "utf8");
      await writeFile(join(root, ".git", "info", "exclude"), "local.tmp\n", "utf8");
      await writeFile(join(root, "src", ".gitignore"), "generated/\n", "utf8");
      await writeFile(join(root, "src", "index.ts"), "export {};", "utf8");
      await writeFile(join(root, "src", "generated", "out.ts"), "generated", "utf8");
      await writeFile(join(root, "node_modules", "pkg", "index.js"), "dep", "utf8");
      await writeFile(join(root, "dist", "bundle.js"), "build", "utf8");
      await writeFile(join(root, "debug.log"), "ignored", "utf8");
      await writeFile(join(root, "local.tmp"), "ignored by info/exclude", "utf8");
      await writeFile(join(root, "tracked.log"), "tracked", "utf8");
      await writeFile(join(root, ".nido", "state.json"), "{}", "utf8");
      await execFileAsync("git", [
        "-C",
        root,
        "add",
        ".gitignore",
        "src/.gitignore",
        "src/index.ts",
      ]);
      await execFileAsync("git", ["-C", root, "add", "-f", "tracked.log"]);

      const events = [];
      for await (const event of streamContentTree(root, ".", {
        maxEntries: 100,
        hidden: HIDE_GIT_IGNORED,
      })) {
        events.push(event);
      }
      const paths = events
        .filter((event) => event.kind === "entry")
        .map((event) => event.entry.path);
      const summary = events.find((event) => event.kind === "summary");

      expect(paths).toContain("src");
      expect(paths).toContain("src/index.ts");
      expect(paths).toContain("tracked.log");
      expect(paths).not.toContain("node_modules");
      expect(paths).not.toContain("dist");
      expect(paths).not.toContain("debug.log");
      expect(paths).not.toContain("local.tmp");
      expect(paths).not.toContain(".nido");
      expect(paths).not.toContain("src/generated");
      expect(paths.some((path) => path === ".git" || path.startsWith(".git/"))).toBe(false);
      expect(summary).toMatchObject({
        kind: "summary",
        summary: {
          hiddenIgnoredEntries: 5,
          hiddenRepositoryInternals: 1,
        },
      });

      const internalEvents = [];
      for await (const event of streamContentTree(root, ".", {
        includeSystem: true,
        maxEntries: 100,
      })) {
        internalEvents.push(event);
      }
      const internalPaths = internalEvents
        .filter((event) => event.kind === "entry")
        .map((event) => event.entry.path);
      expect(internalPaths).toContain(".nido");
      expect(internalPaths).toContain(".nido/state.json");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("shows ignored roots as leaves and expands an explicitly targeted ignored directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-show-ignored-"));
    try {
      await writeGitRepository(root);
      await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
      await writeFile(join(root, ".gitignore"), "node_modules/\n", "utf8");
      await writeFile(join(root, "node_modules", "pkg", "index.js"), "dep", "utf8");

      const shown = [];
      for await (const event of streamContentTree(root, ".", {
        maxEntries: 100,
        hidden: { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: false },
      })) {
        shown.push(event);
      }
      const ignoredEntry = shown.find(
        (event) => event.kind === "entry" && event.entry.path === "node_modules",
      );
      expect(ignoredEntry).toMatchObject({ kind: "entry", ignored: true });
      expect(
        shown.some((event) => event.kind === "entry" && event.entry.path === "node_modules/pkg"),
      ).toBe(false);

      const explicit = [];
      for await (const event of streamContentTree(root, "node_modules", { maxEntries: 100 })) {
        explicit.push(event);
      }
      expect(
        explicit.filter((event) => event.kind === "entry").map((event) => event.entry.path),
      ).toEqual(["node_modules", "node_modules/pkg", "node_modules/pkg/index.js"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("requires explicit internal traversal for .git", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-git-internal-"));
    try {
      await writeGitRepository(root);
      await expect(treeContent(root, ".git")).rejects.toThrow(
        'Repository-internal ".git" content requires explicit internal traversal',
      );

      const tree = await treeContent(root, ".git", {
        includeRepositoryInternal: true,
        maxDepth: 1,
        maxEntries: 20,
      });
      expect(tree.entry.path).toBe(".git");
      expect(tree.children.length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("stops streaming at maxEntries and reports entry and depth truncation", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-tree-budget-"));
    try {
      for (let index = 0; index < 10; index += 1) {
        await mkdir(join(root, `dir-${index}`, "child"), { recursive: true });
        await writeFile(join(root, `dir-${index}`, "child", "file.txt"), "x", "utf8");
      }

      const entryLimited = [];
      for await (const event of streamContentTree(root, ".", { maxEntries: 5, maxDepth: 20 })) {
        entryLimited.push(event);
      }
      expect(entryLimited.filter((event) => event.kind === "entry")).toHaveLength(5);
      expect(entryLimited.at(-1)).toMatchObject({
        kind: "summary",
        summary: { truncatedByEntries: true },
      });

      const depthLimited = [];
      for await (const event of streamContentTree(root, ".", { maxEntries: 100, maxDepth: 1 })) {
        depthLimited.push(event);
      }
      expect(depthLimited.at(-1)).toMatchObject({
        kind: "summary",
        summary: { truncatedByDepth: true },
      });

      const emptyAtLimit = await mkdtemp(join(tmpdir(), "nido-empty-depth-limit-"));
      try {
        await mkdir(join(emptyAtLimit, "empty"));
        const emptyEvents = [];
        for await (const event of streamContentTree(emptyAtLimit, ".", {
          maxEntries: 100,
          maxDepth: 1,
        })) {
          emptyEvents.push(event);
        }
        expect(emptyEvents.at(-1)).toMatchObject({
          kind: "summary",
          summary: { truncatedByDepth: false },
        });
      } finally {
        await rm(emptyAtLimit, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("uses smaller safe defaults outside repos and larger defaults inside repos", async () => {
    const ordinaryRoot = await mkdtemp(join(tmpdir(), "nido-tree-defaults-ordinary-"));
    const repoRoot = await mkdtemp(join(tmpdir(), "nido-tree-defaults-repo-"));
    try {
      await mkdir(join(ordinaryRoot, "a", "b", "c", "d"), { recursive: true });
      await writeFile(join(ordinaryRoot, "a", "b", "c", "d", "leaf.txt"), "x", "utf8");

      const ordinaryEvents = [];
      for await (const event of streamContentTree(ordinaryRoot, ".")) {
        ordinaryEvents.push(event);
      }
      expect(ordinaryEvents.at(-1)).toMatchObject({
        kind: "summary",
        summary: {
          maxDepth: 3,
          maxEntries: 200,
          truncatedByDepth: true,
        },
      });

      await writeGitRepository(repoRoot);
      await mkdir(join(repoRoot, "a", "b", "c", "d", "e", "f", "g"), { recursive: true });
      await writeFile(join(repoRoot, "a", "b", "c", "d", "e", "f", "g", "leaf.txt"), "x", "utf8");

      const repoEvents = [];
      for await (const event of streamContentTree(repoRoot, ".")) {
        repoEvents.push(event);
      }
      expect(repoEvents.at(-1)).toMatchObject({
        kind: "summary",
        summary: {
          maxDepth: 6,
          maxEntries: 1000,
          truncatedByDepth: true,
        },
      });
    } finally {
      await rm(ordinaryRoot, { recursive: true, force: true });
      await rm(repoRoot, { recursive: true, force: true });
    }
  });

  test("lists and trees only the types asked for, keeping the folders that lead to them", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-types-"));
    try {
      await mkdir(join(root, "work", "launch"), { recursive: true });
      await mkdir(join(root, "work", "empty"));
      await mkdir(join(root, "notes"));
      await writeFile(
        join(root, "work", "launch", "page.md"),
        createNidoPageDocument(createId(), "# Launch\n", { role: "project" }),
        "utf8",
      );
      await writeFile(join(root, "work", "brief.md"), "# Brief", "utf8");
      await writeFile(join(root, "work", "data.csv"), "a,b", "utf8");
      await writeFile(join(root, "notes", "page.md"), "# Notes", "utf8");

      const listed = async (types: Parameters<typeof listContent>[2]) =>
        (await listContent(root, "work", types)).map((entry) => entry.path);
      expect(await listed({ types: ["project"] })).toEqual(["work/launch"]);
      expect(await listed({ types: ["markdown"] })).toEqual(["work/brief.md"]);
      expect(await listed({ types: ["page"] })).toEqual(["work/brief.md", "work/launch"]);
      expect(await listed({ types: ["folder", "file"] })).toEqual(["work/data.csv", "work/empty"]);
      expect(await listed({})).toEqual([
        "work/brief.md",
        "work/data.csv",
        "work/empty",
        "work/launch",
      ]);

      const events = [];
      for await (const event of streamContentTree(root, ".", { types: ["project", "file"] })) {
        events.push(event);
      }
      expect(
        events.flatMap((event) =>
          event.kind === "entry"
            ? [[event.entry.path, event.depth, event.isLastSibling, event.ancestorHasNextSibling]]
            : [],
        ),
      ).toEqual([
        [".", 0, true, []],
        ["work", 1, true, []],
        ["work/data.csv", 2, false, [false]],
        ["work/launch", 2, true, [false]],
      ]);
      expect(events.at(-1)).toMatchObject({ kind: "summary", summary: { emittedEntries: 4 } });

      const { tree } = await treeContentWithSummary(root, ".", { types: ["folder"] });
      expect(tree.children.map((child) => child.entry.path)).toEqual(["work"]);
      expect(tree.children[0]?.children.map((child) => child.entry.path)).toEqual(["work/empty"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a typed tree's summary counts only the rows it keeps", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-types-summary-"));
    try {
      await writeGitRepository(root);
      await mkdir(join(root, "nested", "src"), { recursive: true });
      await writeFile(join(root, "nested", "src", "index.ts"), "export {};", "utf8");
      await writeGitRepository(join(root, "nested"));
      // An ignored clone is a leaf, not a repository shown as a root.
      await mkdir(join(root, "build"));
      await writeGitRepository(join(root, "build"));
      await writeFile(join(root, ".gitignore"), "build/\n", "utf8");
      await writeFile(join(root, "notes.txt"), "notes", "utf8");

      const summary = async (types: ItemType[]) =>
        (await treeContentWithSummary(root, ".", { hidden: DEFAULT_HIDDEN_RULES, types })).summary;
      // The walk shows `build` as an ignored leaf and `nested` as a root only.
      expect(await summary([])).toMatchObject({
        emittedEntries: 4,
        shownIgnoredEntries: 1,
        prunedRepositories: 1,
      });
      expect(await summary(["file"])).toMatchObject({
        emittedEntries: 2,
        shownIgnoredEntries: 0,
        prunedRepositories: 0,
      });
      expect(await summary(["folder"])).toMatchObject({
        emittedEntries: 3,
        shownIgnoredEntries: 1,
        prunedRepositories: 1,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
