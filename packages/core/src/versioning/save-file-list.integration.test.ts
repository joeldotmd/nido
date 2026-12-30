// Check the save rules and folder scan together using real files and Git. Once a version exposes
// a private file, the disclosure can't be undone. A missing file can't be restored from that version.
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findGitProgram, type GitProgram } from "../git/git-program.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { gitIgnoreCheck, trackedIgnoredFiles } from "./git-ignore-check.js";
import { buildSaveFileList, isKept, type FileFacts } from "./save-file-list.js";
import {
  defaultVersionHistorySettings,
  type VersionHistorySettings,
} from "./version-history-settings.js";

const isWindows = process.platform === "win32";

let program: GitProgram;
let git: GitRunner;
let root: string;
let nest: string;
let gitDir: string;

beforeAll(async () => {
  program = await findGitProgram();
  git = createGitRunner({ program });
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-save-list-")));
  nest = join(root, "nest");
  gitDir = join(root, "history.git");
  await mkdir(nest);
  await git.run(["init", "-q", "--bare", "--template="], { gitDir });
});

afterEach(() => rm(root, { recursive: true, force: true }));

async function write(...paths: string[]) {
  for (const path of paths) await writeText(path, "text\n");
}

async function writeText(path: string, text: string) {
  await mkdir(dirname(join(nest, path)), { recursive: true });
  await writeFile(join(nest, path), text);
}

async function build(
  settings: Partial<VersionHistorySettings> = {},
  more: { lastVersion?: ReadonlyMap<string, FileFacts | null>; paths?: string[] } = {},
) {
  const list = await buildSaveFileList({
    nestRoot: nest,
    settings: { ...defaultVersionHistorySettings(), ...settings },
    isIgnored: gitIgnoreCheck(git, gitDir),
    trackedIgnored: (nestRoot, gitName) => trackedIgnoredFiles(git, nestRoot, gitName),
    ...more,
  });
  return { list, main: [...list.main.keys()], deviceOnly: [...list.deviceOnly.keys()] };
}

/** Tracks files in the Nest's own repository, although a `.gitignore` lists them. */
async function track(...paths: string[]) {
  const own = { gitDir: join(nest, ".git"), workTree: nest };
  await git.run(["init", "-q", "--template="], own);
  await git.run(["add", "-f", "--", ...paths], own);
}

describe("buildSaveFileList on a real Nest", () => {
  test("puts every kind of file where it belongs", async () => {
    const halfWritten = "notes/note.md.nido-0b0e7a52-6d3f-4c55-9a51-1f3c2d4e5f60.tmp";
    await write(
      ".nido/nest.json",
      ".nido/audit/content/events.jsonl",
      ".nido/content/transfers/one.json.tmp",
      ".nido/catalog/index.json",
      ".nido/brain/profile/about.md",
      ".nido/brain/memory/facts.md",
      ".nido/brain/episodes/one.md",
      ".env",
      "chats/claude/session.jsonl",
      "code/app/node_modules/x/index.js",
      "code/app/index.js",
      "code/site/index.html",
      "notes/today.md",
      "notes/draft.tmp",
      halfWritten,
      "logs/debug.log",
      "private/diary.md",
      "public.md",
    );
    await writeText(".nido/content/diary.json", JSON.stringify({ path: "private/diary.md" }));
    await writeText(".nido/content/public.json", JSON.stringify({ path: "public.md" }));
    // Ignoring `.nido/` is common and must never exclude the Nest's settings.
    await writeText(".gitignore", ".nido/\n*.log\n");
    await writeGitRepository(join(nest, "code", "site"));
    for (const [name, size] of [
      ["at-limit.bin", 50 * 1024 * 1024],
      ["over-limit.bin", 50 * 1024 * 1024 + 1],
    ] as const) {
      await write(name);
      await truncate(join(nest, name), size);
    }

    const { list, main, deviceOnly } = await build({ deviceOnlyFolders: ["private"] });
    expect(main).toEqual([
      ".gitignore",
      ".nido/content/public.json",
      ".nido/nest.json",
      "at-limit.bin",
      "chats/claude/session.jsonl",
      "code/app/index.js",
      "notes/draft.tmp",
      "notes/today.md",
      "public.md",
    ]);
    expect(deviceOnly).toEqual([
      ".nido/audit/content/events.jsonl",
      ".nido/brain/memory/facts.md",
      ".nido/brain/profile/about.md",
      ".nido/content/diary.json",
      "private/diary.md",
    ]);
    expect(Object.fromEntries(list.skipped)).toMatchObject({
      ".env": "excluded-pattern",
      ".nido/content/transfers/one.json.tmp": "temporary",
      "code/site": "repository",
      "logs/debug.log": "git-ignored",
      "over-limit.bin": "size-limit",
      [halfWritten]: "temporary",
    });
    expect(list.warnings).toEqual([]);
  });

  test.skipIf(isWindows)("saves a link as a link, and never looks behind it", async () => {
    await mkdir(join(root, "outside"));
    await writeFile(join(root, "outside", "secret.md"), "secret\n");
    await symlink(join(root, "outside"), join(nest, "folder-link"));
    await symlink("missing.md", join(nest, "broken-link"));
    const { list, main } = await build();
    expect(main).toEqual(["broken-link", "folder-link"]);
    expect(list.main.get("folder-link")?.kind).toBe("symlink");
  });

  test.skipIf(isWindows)("takes odd names as they are", async () => {
    const names = ["-n.md", ":!b.md", ":(exclude)a.md", "line\nbreak.md"];
    await write(...names, "line\nbreak.log");
    await writeText(".gitignore", "*.log\n");
    expect((await build()).main).toEqual(["-n.md", ".gitignore", ...names.slice(1)]);
  });

  test.each([true, false])(
    "saves a repository's files without what it ignores itself, with the Nest's own setting %p",
    async (excludeGitIgnored) => {
      await write("code/site/index.html", "code/site/dist/app.js");
      await writeText("code/site/.gitignore", "dist/\n");
      await writeGitRepository(join(nest, "code", "site"));
      const { main } = await build({
        excludeGitIgnored,
        repositories: new Map([["code/site", "save-files"]]),
      });
      expect(main).toEqual(["code/site/.gitignore", "code/site/index.html"]);
    },
  );

  test("saves a tracked file that a .gitignore lists", async () => {
    await write("build/tracked.js", "build/other.js");
    await writeText(".gitignore", "build/\n");
    await track("build/tracked.js");
    expect((await build()).main).toEqual([".gitignore", "build/tracked.js"]);
  });

  test("a Git command that fails drops no tracked file", async () => {
    await write("build/tracked.js", "notes.md");
    await writeText(".gitignore", "build/\n");
    await track("build/tracked.js");
    const first = (await build()).list;
    await writeFile(join(nest, ".git", "HEAD"), "");

    const { list, main } = await build({}, { lastVersion: first.main });
    expect(main).toEqual([".gitignore", "notes.md"]);
    expect(isKept(list, "build/tracked.js")).toBe(true);
    expect(list.warnings).toEqual([{ path: ".git", reason: "tracked-files-unknown" }]);
  });

  test.skipIf(!canLockFolders)("keeps what it can't read", async () => {
    await write("locked.md", "vault/a.md", "open.md");
    await chmod(join(nest, "locked.md"), 0o000);
    await chmod(join(nest, "vault"), 0o000);
    try {
      const { list, main } = await build();
      expect(main).toEqual(["open.md"]);
      expect(["locked.md", "vault/a.md"].filter((path) => !isKept(list, path))).toEqual([]);
      expect(list.warnings).toEqual([
        { path: "locked.md", reason: "unreadable" },
        { path: "vault", reason: "unreadable" },
      ]);
    } finally {
      await chmod(join(nest, "vault"), 0o755);
    }
  });

  test.skipIf(!canLockFolders)(
    "one .gitignore or repository that can't be opened holds back only its folder",
    async () => {
      await write(
        "work/secret.txt",
        "work/deep/new.md",
        "listed/a.md",
        "code/site/a.md",
        "open.md",
      );
      await writeText("work/.gitignore", "secret.txt\n");
      await writeGitRepository(join(nest, "code", "site"));
      await chmod(join(nest, "work", ".gitignore"), 0o000);
      // Read permission without execute permission lets the scan list names but not enter either folder.
      await chmod(join(nest, "listed"), 0o444);
      await chmod(join(nest, "code", "site"), 0o444);
      try {
        const { list, main } = await build({
          repositories: new Map([["code/site", "save-files"]]),
        });
        expect(main).toEqual(["open.md"]);
        expect(list.keepFolders).toEqual(["code/site", "listed", "work"]);
        expect(list.warnings).toEqual([
          { path: "code/site", reason: "unreadable" },
          { path: "listed", reason: "unreadable" },
          { path: "work/.gitignore", reason: "unreadable" },
        ]);
      } finally {
        await chmod(join(nest, "listed"), 0o755);
        await chmod(join(nest, "code", "site"), 0o755);
      }
    },
  );

  // Git never follows a linked `.gitignore`, so even a missing target is harmless.
  test.skipIf(isWindows)("a .gitignore that is a link holds nothing back", async () => {
    await write("notes.md");
    await symlink(join(root, "missing"), join(nest, ".gitignore"));
    const { list, main } = await build();
    expect(main).toEqual([".gitignore", "notes.md"]);
    expect(list.warnings).toEqual([]);
  });

  test("lists only the named paths, by the same rules", async () => {
    await write("a/one.md", "a/debug.log", "b/two.md", "c.md");
    await writeText(".gitignore", "*.log\n");
    expect((await build({}, { paths: ["a", "c.md"] })).main).toEqual(["a/one.md", "c.md"]);
  });
});
