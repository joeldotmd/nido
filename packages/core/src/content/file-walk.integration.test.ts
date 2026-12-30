import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { withUnreadable } from "../testing/unreadable-folder.js";
import { walkFiles, type FileWalk, type WalkFilesOptions } from "./file-walk.js";
import { nodeGitRepositoryService, type GitRepositoryService } from "./git-repository.js";
import type { HiddenRules } from "./hidden-rules.js";

const git = promisify(execFile);
const HIDING: HiddenRules = {
  hideDotfiles: true,
  hideGitIgnored: true,
  patterns: [],
  showHidden: false,
};
const SHOWING: HiddenRules = { ...HIDING, hideDotfiles: false, hideGitIgnored: false };

let root = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-file-walk-")));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, text = ""): Promise<void> {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
}

const walk = (options: Partial<WalkFilesOptions> = {}, from = ".") =>
  walkFiles(root, from, { hidden: HIDING, ...options });
const paths = ({ entries }: FileWalk) => entries.map((entry) => entry.path);

function noting(read: string[]) {
  return {
    ...nodeFileSystem,
    readEntries: (path: string) => {
      read.push(relative(root, path).split(sep).join("/"));
      return nodeFileSystem.readEntries(path);
    },
  };
}

describe("listing files and folders", () => {
  test("lists folders before their contents and sorts siblings by name", async () => {
    await write("b/two.ts");
    await write("b/one.ts");
    await write("b-side.ts");
    await write("a.ts");
    await write("Z.ts");
    const found = await walk();
    expect(found).toMatchObject({ unreadable: 0, stopped: null });
    expect(found.entries.map(({ path, kind }) => [path, kind])).toEqual([
      ["Z.ts", "file"],
      ["a.ts", "file"],
      ["b", "directory"],
      ["b/one.ts", "file"],
      ["b/two.ts", "file"],
      ["b-side.ts", "file"],
    ]);
    expect((await readdir(root)).sort()).toEqual(["Z.ts", "a.ts", "b", "b-side.ts"]);
  });

  test("hides dotfiles and pattern matches and reports why when they are shown", async () => {
    await write(".config/app.json");
    await write("old/plan.bak");
    await write("plan.md");
    const hidden = { ...HIDING, patterns: ["**/*.bak"] };
    expect(paths(await walk({ hidden }))).toEqual(["old", "plan.md"]);
    const peek = await walk({ hidden: { ...hidden, showHidden: true } });
    expect(peek.entries.map((entry) => [entry.path, entry.hidden.revealedBy])).toEqual([
      [".config", "dotfile"],
      [".config/app.json", "dotfile"],
      ["old", null],
      ["old/plan.bak", "pattern"],
      ["plan.md", null],
    ]);
  });

  test("matches hide patterns from the root even when starting in a subfolder", async () => {
    await write("code/app/dist/out.js");
    await write("code/app/src/cart.ts");
    const hidden = { ...HIDING, patterns: ["code/app/dist"] };
    expect(paths(await walk({ hidden }, "code/app"))).toEqual(["src", "src/cart.ts"]);
    expect(paths(await walk({ hidden }, "code/app/dist"))).toEqual(["out.js"]);
  });

  test("skips `.git`, `.nido`, and temporary files even when showing hidden entries", async () => {
    await writeGitRepository(root);
    await write(".nido/nest.json");
    await write("plan.md.nido-01234567-89ab-cdef-0123-456789abcdef.tmp");
    await write("plan.md");
    const read: string[] = [];
    const found = await walk({ hidden: { ...SHOWING, showHidden: true }, fs: noting(read) });
    expect(paths(found)).toEqual(["plan.md"]);
    expect(read).toEqual([""]);
    const refusal = {
      code: "not-traversable",
      message: "Unable to search inside `.git` or `.nido`. Choose another folder.",
    };
    await expect(walk({}, ".nido")).rejects.toMatchObject(refusal);
    await expect(walk({}, ".git/refs")).rejects.toMatchObject(refusal);
    await expect(
      walkFiles(join(root, ".git", "refs"), ".", { hidden: SHOWING }),
    ).rejects.toMatchObject(refusal);
  });

  test("lists symlinks without following them", async () => {
    const outside = await mkdtemp(join(tmpdir(), "nido-file-walk-outside-"));
    try {
      await writeFile(join(outside, "secret.txt"), "");
      await mkdir(join(root, "loop"));
      // Junctions let this test create directory links without special privileges.
      await symlink(outside, join(root, "elsewhere"), "junction");
      await symlink(join(root, "loop"), join(root, "loop", "again"), "junction");
      expect((await walk()).entries.map(({ path, kind }) => [path, kind])).toEqual([
        ["elsewhere", "symlink"],
        ["loop", "directory"],
        ["loop/again", "symlink"],
      ]);
      await expect(walk({}, "elsewhere")).rejects.toMatchObject({ code: "outside-root" });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("rejects missing paths, files, and paths outside the root", async () => {
    await write("plan.md");
    await expect(walk({}, "..")).rejects.toMatchObject({ code: "outside-root" });
    await expect(walk({}, "gone")).rejects.toMatchObject({ code: "not-found" });
    await expect(walk({}, "plan.md")).rejects.toMatchObject({
      code: "not-traversable",
      message: "Unable to search `plan.md`. Choose a folder outside `.git` and `.nido`.",
    });
  });

  test("counts unreadable subfolders but fails on an unreadable root or I/O error", async () => {
    await write("locked/plan.md");
    await write("open/plan.md");
    const locked = join(root, "locked");
    const found = await walk({ fs: withUnreadable({ folder: locked }) });
    expect(paths(found)).toEqual(["locked", "open", "open/plan.md"]);
    expect(found.unreadable).toBe(1);
    await expect(walk({ fs: withUnreadable({ folder: locked }) }, "locked")).rejects.toThrow(
      "permission denied",
    );
    await expect(walk({ fs: withUnreadable({ folder: locked }, "EIO") })).rejects.toThrow("EIO");
  });

  test("reports the limit only when it leaves out an entry", async () => {
    for (const name of ["a/1", "a/2", "b/1"]) await write(name);
    const read: string[] = [];
    const cut = await walk({ maxEntries: 2, fs: noting(read) });
    expect([paths(cut), cut.stopped]).toEqual([["a", "a/1"], "limit"]);
    expect(read).toEqual(["", "a"]);
    expect((await walk({ maxEntries: 5 })).stopped).toBeNull();
    await expect(walk({ maxEntries: 0 })).rejects.toThrow(RangeError);
  });

  test("stops at 100,000 entries by default", async () => {
    const names = Array.from({ length: 100_001 }, (_, index) => ({
      name: `${index}`,
      kind: "file" as const,
    }));
    const fs = { ...nodeFileSystem, readEntries: async () => names };
    const found = await walk({ fs });
    expect([found.entries.length, found.stopped]).toEqual([100_000, "limit"]);
  });

  test("keeps partial results and checks for cancellation between folders", async () => {
    for (const name of ["a/1", "b/1", "c/1"]) await write(name);
    const controller = new AbortController();
    const fs = {
      ...nodeFileSystem,
      readEntries: (path: string) => {
        if (path === join(root, "b")) controller.abort();
        return nodeFileSystem.readEntries(path);
      },
    };
    const found = await walk({ signal: controller.signal, fs });
    expect(found.stopped).toBe("signal");
    expect(paths(found)).toEqual(["a", "a/1", "b", "b/1", "c"]);
  });
});

describe("repository ignore rules", () => {
  test("skips ignored folders without opening them and keeps tracked files", async () => {
    await writeGitRepository(root);
    await write(".gitignore", "node_modules/\n*.log\n");
    await write("node_modules/pad/index.js");
    await write("src/kept.log");
    await write("src/other.log");
    await git("git", ["-C", root, "add", "-f", "src/kept.log"]);
    const read: string[] = [];
    expect(paths(await walk({ fs: noting(read) }))).toEqual(["src", "src/kept.log"]);
    expect(read).toEqual(["", "src"]);

    const shown = await walk({ hidden: { ...HIDING, hideGitIgnored: false } });
    expect(shown.entries.map((entry) => [entry.path, entry.hidden.gitIgnored])).toEqual([
      ["node_modules", true],
      ["node_modules/pad", true],
      ["node_modules/pad/index.js", true],
      ["src", false],
      ["src/kept.log", false],
      ["src/other.log", true],
    ]);
  });

  test("applies enclosing rules unless the starting folder itself is ignored", async () => {
    await writeGitRepository(root);
    await write(".gitignore", "/src/build\n/out\n");
    await write("src/build/cart.js");
    await write("src/cart.ts");
    await write("out/cart.js");
    expect(paths(await walk({}, "src"))).toEqual(["cart.ts"]);
    expect(paths(await walk({}, "out"))).toEqual(["cart.js"]);
  });

  test("loads ignored paths once per repository and respects nested rules", async () => {
    await writeGitRepository(root);
    await write(".gitignore", "*.log\n");
    await writeGitRepository(join(root, "code", "app"));
    await write("code/app/.gitignore", "build/\n");
    await write("code/app/build/out.js");
    await write("code/app/deep/app.log");
    await write("code/build/out.js");
    await write("code/notes.log");
    const asked: string[] = [];
    const counting: GitRepositoryService = {
      ...nodeGitRepositoryService,
      ignoredPathSnapshot: (repository) => {
        asked.push(repository);
        return nodeGitRepositoryService.ignoredPathSnapshot(repository);
      },
    };
    expect(paths(await walk({ git: counting }))).toEqual([
      "code",
      "code/app",
      "code/app/deep",
      "code/app/deep/app.log",
      "code/build",
      "code/build/out.js",
    ]);
    expect(asked).toEqual([root, join(root, "code", "app")]);
  });

  test("keeps matching files when repository lookup fails or returns no root", async () => {
    await writeGitRepository(root);
    await write(".gitignore", "*.log\n");
    await write("app.log");
    const refused = { ...nodeGitRepositoryService, findRepositoryRoot: async () => null };
    expect(paths(await walk({ git: refused }))).toEqual(["app.log"]);
    const missing = {
      ...nodeGitRepositoryService,
      findRepositoryRoot: () =>
        Promise.reject(Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" })),
    };
    expect(paths(await walk({ git: missing }))).toEqual(["app.log"]);
  });

  test("continues listing when a nested repository has a damaged Git index", async () => {
    await writeGitRepository(join(root, "app"));
    await write("app/.git/index", "damaged");
    await write("app/main.ts");
    await write("z.ts");
    expect(paths(await walk())).toEqual(["app", "app/main.ts", "z.ts"]);
  });

  test("uses supplied ignored paths without querying any repository", async () => {
    await writeGitRepository(root);
    await writeGitRepository(join(root, "app"));
    await write("app/build/out.js");
    await write("app/debug.log");
    await write("app/main.ts");
    const never = () => Promise.reject(new Error("Git was asked"));
    const noGit = {
      findRepositoryRoot: never,
      ignoredPathSnapshot: never,
      ignoredPathsWithoutRepository: never,
      canonicalPath: never,
    };
    const ignoredPaths = new Set(["app/build/", "app/debug.log"]);
    expect(paths(await walk({ git: noGit, ignoredPaths }))).toEqual(["app", "app/main.ts"]);
  });
});
