// Use an in-memory Nest to control which reads and Git queries fail. Check which folders the scan
// opens and how it handles unreadable files, unknown tracking status, and private records.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { FileSystemDetails } from "../filesystem/filesystem.js";
import { GitCommandError } from "../git/git-errors.js";
import {
  buildSaveFileList,
  isKept,
  type FileFacts,
  type SaveFileList,
  type SaveFileSystem,
} from "./save-file-list.js";
import { historyOf } from "./save-rules.js";
import {
  defaultVersionHistorySettings,
  type VersionHistorySettings,
} from "./version-history-settings.js";

const NEST = join("/home", "nests", "personal");

type Entry = {
  kind: "file" | "symlink" | "other" | "directory";
  size?: number;
  text?: string;
  /** `read` blocks folder listings or file reads. `describe` also blocks metadata reads. */
  denied?: "read" | "describe" | "enter";
  /** Listed by its folder, then not found. */
  gone?: boolean;
};

const file: Entry = { kind: "file" };
const FACTS: FileFacts = { kind: "file", size: 10, mtimeNs: "1000", mode: 0o100644 };

function failure(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/** Keys are Nest paths. Folders are implied by the paths below them. Records every call. */
function nestInMemory(entries: Record<string, Entry>) {
  const all = new Map<string, Entry>([["", { kind: "directory" }]]);
  for (const [path, entry] of Object.entries(entries)) {
    const names = path.split("/");
    for (let end = 1; end < names.length; end++) {
      const folder = names.slice(0, end).join("/");
      if (!all.has(folder)) all.set(folder, { kind: "directory" });
    }
    all.set(path, entry);
  }
  const relative = (path: string) => path.slice(NEST.length + 1).replaceAll("\\", "/");
  const listed: string[] = [];
  const described: string[] = [];
  const checked: string[] = [];
  const read: string[] = [];
  const fs: SaveFileSystem = {
    readEntries: async (path) => {
      const folder = relative(path);
      const entry = all.get(folder);
      if (entry?.kind !== "directory" || entry.gone) throw failure("ENOENT");
      if (entry.denied === "read") throw failure("EACCES");
      listed.push(folder);
      const prefix = folder === "" ? "" : `${folder}/`;
      return [...all].flatMap(([key, { kind }]) => {
        const name = key.slice(prefix.length);
        return key.startsWith(prefix) && name !== "" && !name.includes("/") ? [{ name, kind }] : [];
      });
    },
    describe: async (path): Promise<FileSystemDetails | null> => {
      described.push(relative(path));
      const entry = all.get(relative(path));
      if (!entry || entry.gone) return null;
      if (entry.denied === "describe") throw failure("EACCES");
      const size = entry.kind === "file" ? String(entry.size ?? FACTS.size) : undefined;
      return { kind: entry.kind, size, mtimeNs: FACTS.mtimeNs, mode: FACTS.mode };
    },
    readText: async (path) => {
      read.push(relative(path));
      const entry = all.get(relative(path));
      if (!entry || entry.denied) throw failure("EACCES");
      return entry.text ?? "";
    },
    canEnter: async (path) => all.get(relative(path))?.denied !== "enter",
    isReadable: async (path) => {
      checked.push(relative(path));
      return !all.get(relative(path))?.denied;
    },
  };
  return { fs, listed, described, checked, read };
}

type Options = {
  settings?: Partial<VersionHistorySettings>;
  /** What each folder's `.gitignore` files list, by Nest path. */
  ignored?: Record<string, string[]>;
  /** Ignored files tracked by the Nest's repository, or the error from the tracking check. */
  tracked?: string[] | Error;
  lastVersion?: ReadonlyMap<string, FileFacts | null>;
  paths?: string[];
};

async function build(nest: { fs: SaveFileSystem }, options: Options = {}) {
  const asked: { folder: string; paths: string[] }[] = [];
  const repositoriesAsked: string[] = [];
  const list = await buildSaveFileList({
    nestRoot: NEST,
    settings: { ...defaultVersionHistorySettings(), ...options.settings },
    isIgnored: async (path, paths) => {
      const folder = path.slice(NEST.length + 1).replaceAll("\\", "/");
      asked.push({ folder, paths });
      const listed = options.ignored?.[folder] ?? [];
      return new Set(paths.filter((candidate) => listed.includes(candidate)));
    },
    trackedIgnored: async (_nestRoot, gitName) => {
      repositoriesAsked.push(gitName);
      if (options.tracked instanceof Error) throw options.tracked;
      return new Set(options.tracked);
    },
    lastVersion: options.lastVersion,
    paths: options.paths,
    fs: nest.fs,
  });
  return { list, asked, repositoriesAsked };
}

function saved(list: SaveFileList) {
  return { main: [...list.main.keys()], deviceOnly: [...list.deviceOnly.keys()] };
}

describe("buildSaveFileList", () => {
  test("splits a Nest into both histories, and says which rule left the rest out", async () => {
    const nest = nestInMemory({
      ".git/HEAD": file,
      ".nido/nest.json": file,
      ".nido/content/a.json": file,
      ".nido/content/b.json.tmp": file,
      ".nido/catalog/index.json": file,
      ".nido/brain/profile/about.md": file,
      ".nido/brain/episodes/1.md": file,
      "code/node_modules/a/index.js": file,
      "code/app.js": file,
      "code/site/.git": file,
      "code/site/index.html": file,
      empty: { kind: "directory" },
      "notes/link": { kind: "symlink" },
      "notes/today.md": file,
      "notes/debug.log": file,
      "video.mp4": { kind: "file", size: 50 * 1024 * 1024 + 1 },
    });
    const { list } = await build(nest, { ignored: { "": ["notes/debug.log"] } });
    expect(saved(list)).toEqual({
      main: [
        ".nido/content/a.json",
        ".nido/nest.json",
        "code/app.js",
        "notes/link",
        "notes/today.md",
      ],
      deviceOnly: [".nido/brain/profile/about.md"],
    });
    expect(list.main.get("notes/today.md")).toEqual(FACTS);
    expect(list.main.get("notes/link")).toEqual({ ...FACTS, kind: "symlink", size: 0 });
    expect(Object.fromEntries(list.skipped)).toEqual({
      ".git": "git-folder",
      ".nido/catalog": "nido-internal",
      ".nido/content/b.json.tmp": "temporary",
      ".nido/brain/episodes": "nido-internal",
      "code/node_modules": "excluded-pattern",
      "code/site": "repository",
      "notes/debug.log": "git-ignored",
      "video.mp4": "size-limit",
    });
    expect(list.repositories).toEqual([{ path: "code/site", choice: "own-git" }]);
    expect(list.warnings).toEqual([]);
  });

  test("never opens what the rules leave out", async () => {
    const nest = nestInMemory({
      ".git/config": file,
      ".nido/catalog/index.json": file,
      "code/node_modules/left-pad/index.js": file,
      "code/site/.git/HEAD": file,
      "code/site/src/a.js": file,
      "server/.env": { kind: "file", denied: "read" },
      "server/app.js": file,
    });
    await build(nest);
    expect(nest.listed.sort()).toEqual(["", ".nido", "code", "code/site", "server"]);
    expect(nest.described).toEqual(["server/app.js"]);
    expect(nest.checked).toEqual(["server/app.js"]);
  });

  test("saves a repository's files when asked, without what its own .gitignore lists", async () => {
    const nest = nestInMemory({
      "code/site/.git/HEAD": file,
      "code/site/index.html": file,
      "code/site/dist/app.js": file,
      "code/site/lib/.git/HEAD": file,
      "code/site/lib/a.js": file,
      "dist/app.js": file,
    });
    const { list, asked } = await build(nest, {
      settings: {
        repositories: new Map([["code/site", "save-files"]]),
        excludeGitIgnored: false,
      },
      ignored: { "code/site": ["dist/app.js"] },
    });
    expect(saved(list).main).toEqual(["code/site/index.html", "dist/app.js"]);
    expect(asked).toEqual([{ folder: "code/site", paths: ["dist/app.js", "index.html"] }]);
    expect(list.skipped.get("code/site/dist/app.js")).toBe("repository-ignored");
    expect(list.repositories).toEqual([
      { path: "code/site", choice: "save-files" },
      { path: "code/site/lib", choice: "own-git" },
    ]);
  });

  test("asks about .gitignore files once, never for .nido, and not when the setting is off", async () => {
    const tree = { ".nido/nest.json": file, "build/out.js": file, "notes.md": file };
    const on = await build(nestInMemory(tree));
    expect(on.asked).toEqual([{ folder: "", paths: ["build/out.js", "notes.md"] }]);
    const off = await build(nestInMemory(tree), { settings: { excludeGitIgnored: false } });
    expect(off.asked).toEqual([]);
  });
});

describe("files the Nest's own repository tracks", () => {
  const tree = { ".git/HEAD": file, "build/a.js": file, "build/b.js": file, "notes.md": file };
  const ignored = { "": ["build/a.js", "build/b.js"] };
  const gitFailure = new GitCommandError("ls-files", 128, "fatal", 1000);

  test("are saved although a .gitignore lists them", async () => {
    const { list, repositoriesAsked } = await build(nestInMemory(tree), {
      ignored,
      tracked: ["build/a.js"],
    });
    expect(saved(list).main).toEqual(["build/a.js", "notes.md"]);
    expect(list.skipped.get("build/b.js")).toBe("git-ignored");
    expect(repositoriesAsked).toEqual([".git"]);
  });

  test("aren't asked for without a repository or a listed file", async () => {
    const { ".git/HEAD": _repository, ...plain } = tree;
    expect((await build(nestInMemory(plain), { ignored })).repositoriesAsked).toEqual([]);
    expect((await build(nestInMemory(tree))).repositoriesAsked).toEqual([]);
  });

  test("keep their last saved copies when Git can't answer, with a warning", async () => {
    const { list } = await build(nestInMemory(tree), {
      ignored,
      tracked: gitFailure,
      lastVersion: new Map([["build/a.js", FACTS]]),
    });
    expect(saved(list).main).toEqual(["notes.md"]);
    expect(isKept(list, "build/a.js")).toBe(true);
    expect(isKept(list, "build/b.js")).toBe(false);
    expect(list.skipped.get("build/b.js")).toBe("git-ignored");
    expect(list.warnings).toEqual([{ path: ".git", reason: "tracked-files-unknown" }]);
  });

  test("still follow the size limit when Git can't answer", async () => {
    const big = { ...tree, "build/a.js": { ...file, size: 51 * 1024 * 1024 } };
    const lastVersion = new Map([["build/a.js", FACTS]]);
    const { list } = await build(nestInMemory(big), { ignored, tracked: gitFailure, lastVersion });
    expect(isKept(list, "build/a.js")).toBe(false);
  });

  test("a stopped save isn't taken as an answer", async () => {
    const stopped = new Error("stopped");
    const result = await build(nestInMemory(tree), { ignored, tracked: stopped }).catch(
      (error: unknown) => error,
    );
    expect(result).toBe(stopped);
  });
});

describe("what can't be read", () => {
  test("keeps its last saved copy, with a warning", async () => {
    const nest = nestInMemory({
      "locked.md": { kind: "file", denied: "read" },
      "hidden.md": { kind: "file", denied: "describe" },
      vault: { kind: "directory", denied: "read" },
      "open.md": file,
    });
    const { list } = await build(nest);
    expect(saved(list).main).toEqual(["open.md"]);
    expect(list.warnings).toEqual([
      { path: "hidden.md", reason: "unreadable" },
      { path: "locked.md", reason: "unreadable" },
      { path: "vault", reason: "unreadable" },
    ]);
    const kept = ["locked.md", "hidden.md", "vault/deep/a.md", "vaults/a.md", "open.md"];
    expect(kept.filter((path) => isKept(list, path))).toEqual(kept.slice(0, 3));
  });

  // An empty list would delete every file in the next version.
  test.each([{ gone: true }, { denied: "read" as const }])(
    "keeps everything when the Nest itself can't be listed: %j",
    async (problem) => {
      const { list } = await build(nestInMemory({ "": { kind: "directory", ...problem } }));
      expect(isKept(list, "notes/a.md")).toBe(true);
      expect(list.warnings).toEqual([{ path: ".", reason: "unreadable" }]);
    },
  );

  test("a folder whose .gitignore can't be read keeps its last saved copies", async () => {
    const nest = nestInMemory({
      ".gitignore": file,
      "work/.gitignore": { kind: "file", denied: "read" },
      "work/secret.txt": file,
      "work/deep/new.md": file,
      "notes.md": file,
    });
    const { list, asked } = await build(nest);
    expect(saved(list).main).toEqual([".gitignore", "notes.md"]);
    expect(isKept(list, "work/secret.txt")).toBe(true);
    expect(isKept(list, "work/deep/new.md")).toBe(true);
    expect(list.warnings).toEqual([{ path: "work/.gitignore", reason: "unreadable" }]);
    expect(asked).toEqual([{ folder: "", paths: [".gitignore", "notes.md", "work"] }]);
  });

  test("an unreadable .gitignore above a named path counts too", async () => {
    const nest = nestInMemory({
      "work/.gitignore": { kind: "file", denied: "read" },
      "work/secret.txt": file,
    });
    const { list } = await build(nest, { paths: ["work/secret.txt"] });
    expect(saved(list).main).toEqual([]);
    expect(isKept(list, "work/secret.txt")).toBe(true);
  });

  test("an unreadable .gitignore whose rules don't count holds back only itself", async () => {
    const tree = {
      ".gitignore": { kind: "file", denied: "read" },
      "code/site/.git/HEAD": file,
      "code/site/index.html": file,
      "notes.md": file,
    } satisfies Record<string, Entry>;
    const repositories = new Map([["code/site", "save-files"]] as const);
    const { list } = await build(nestInMemory(tree), {
      settings: { excludeGitIgnored: false, repositories },
    });
    expect(saved(list).main).toEqual(["code/site/index.html", "notes.md"]);
    expect(list.warnings).toEqual([{ path: ".gitignore", reason: "unreadable" }]);
  });

  test("a repository's own unreadable .gitignore counts whatever the Nest's setting is", async () => {
    const nest = nestInMemory({
      "code/site/.git/HEAD": file,
      "code/site/.gitignore": { kind: "file", denied: "read" },
      "code/site/secret.txt": file,
      "notes.md": file,
    });
    const { list } = await build(nest, {
      settings: { excludeGitIgnored: false, repositories: new Map([["code/site", "save-files"]]) },
    });
    expect(saved(list).main).toEqual(["notes.md"]);
    expect(isKept(list, "code/site/secret.txt")).toBe(true);
    expect(list.warnings).toEqual([{ path: "code/site/.gitignore", reason: "unreadable" }]);
  });

  test("a folder that can't be entered is unreadable itself, and Git isn't asked inside it", async () => {
    const nest = nestInMemory({
      "code/site": { kind: "directory", denied: "enter" },
      "code/site/.git/HEAD": file,
      "code/site/index.html": file,
      "notes.md": file,
    });
    const { list, asked } = await build(nest, {
      settings: { repositories: new Map([["code/site", "save-files"]]) },
    });
    expect(saved(list).main).toEqual(["notes.md"]);
    expect(isKept(list, "code/site/index.html")).toBe(true);
    expect(list.warnings).toEqual([{ path: "code/site", reason: "unreadable" }]);
    expect(asked).toEqual([{ folder: "", paths: ["code/site", "notes.md"] }]);
  });

  test("gives no warning when a .gitignore lists it", async () => {
    const nest = nestInMemory({
      "build/locked.js": { kind: "file", denied: "read" },
      "build/agent.sock": { kind: "other" },
      cache: { kind: "directory", denied: "read" },
    });
    const { list } = await build(nest, {
      ignored: { "": ["build/locked.js", "build/agent.sock", "cache"] },
    });
    expect(list.warnings).toEqual([]);
    expect(isKept(list, "cache/a")).toBe(false);
    expect(isKept(list, "build/locked.js")).toBe(false);
  });

  test("keeps a listed folder that holds tracked files, or may hold them", async () => {
    const tree = { ".git/HEAD": file, cache: { kind: "directory", denied: "read" } } as const;
    const ignored = { "": ["cache"] };
    for (const tracked of [["cache/a"], new GitCommandError("ls-files", 128, "fatal", 1000)]) {
      const { list } = await build(nestInMemory(tree), { ignored, tracked });
      expect(isKept(list, "cache/a")).toBe(true);
    }
  });

  test("is asked only for new and changed files", async () => {
    const nest = nestInMemory({
      "same.md": file,
      "changed.md": { kind: "file", size: 11 },
      "unknown.md": file,
      "new.md": file,
    });
    const { list } = await build(nest, {
      lastVersion: new Map([
        ["same.md", FACTS],
        ["changed.md", FACTS],
        ["unknown.md", null],
      ]),
    });
    expect(nest.checked.sort()).toEqual(["changed.md", "new.md", "unknown.md"]);
    expect(list.main.size).toBe(4);
  });

  test("a file or folder that disappears meanwhile is simply gone", async () => {
    const nest = nestInMemory({
      "a.md": { kind: "file", gone: true },
      folder: { kind: "directory", gone: true },
      "b.md": file,
    });
    const { list } = await build(nest);
    expect(saved(list).main).toEqual(["b.md"]);
    expect(list.warnings).toEqual([]);
    expect(isKept(list, "folder/a.md")).toBe(false);
  });

  // The listing shows U+FFFD for bytes that aren't valid text, and nothing opens by that name.
  test("warns about a name that isn't valid text, and about a socket", async () => {
    const nest = nestInMemory({
      "caf\uFFFD.md": { kind: "file", gone: true },
      "cr\uFFFDme": { kind: "directory", gone: true },
      "agent.sock": { kind: "other" },
    });
    const { list } = await build(nest);
    expect(saved(list).main).toEqual([]);
    expect(list.warnings).toEqual([
      { path: "agent.sock", reason: "unsupported-kind" },
      { path: "caf\uFFFD.md", reason: "unstorable-name" },
      { path: "cr\uFFFDme", reason: "unstorable-name" },
    ]);
  });
});

describe("device-only folders", () => {
  const record = (path: string): Entry => ({ kind: "file", text: JSON.stringify({ path }) });
  const tree = {
    ".nido/nest.json": file,
    ".nido/audit/content/events.jsonl": file,
    ".nido/content/folder.json": record("private"),
    ".nido/content/inside.json": record("private/a.md"),
    ".nido/content/other.json": record("private-notes.md"),
    ".nido/content/items/old.json": record("private/b.md"),
    ".nido/content/broken.json": { kind: "file", text: "{" },
    ".nido/content/records-version": file,
    "private/a.md": file,
    "private-notes.md": file,
  } satisfies Record<string, Entry>;

  test("take the activity log and the records that name their items with them", async () => {
    const { list } = await build(nestInMemory(tree), {
      settings: { deviceOnlyFolders: ["private"] },
    });
    expect(saved(list)).toEqual({
      main: [
        ".nido/content/other.json",
        ".nido/content/records-version",
        ".nido/nest.json",
        "private-notes.md",
      ],
      deviceOnly: [
        ".nido/audit/content/events.jsonl",
        // A broken record might name a private item.
        ".nido/content/broken.json",
        ".nido/content/folder.json",
        ".nido/content/inside.json",
        ".nido/content/items/old.json",
        "private/a.md",
      ],
    });
    expect(list.privateRecords.has(".nido/content/inside.json")).toBe(true);
  });

  test("without one, no record is private", async () => {
    const { list } = await build(nestInMemory(tree));
    expect(saved(list).deviceOnly).toEqual([]);
    expect(list.privateRecords.size).toBe(0);
  });

  test("an unreadable record counts as private, so its last copy leaves the main history", async () => {
    const locked = { ...tree, ".nido/content/inside.json": { ...file, denied: "read" as const } };
    const { list } = await build(nestInMemory(locked), {
      settings: { deviceOnlyFolders: ["private"] },
    });
    expect(isKept(list, ".nido/content/inside.json")).toBe(true);
    expect(list.privateRecords.has(".nido/content/inside.json")).toBe(true);
  });

  test.each([
    ["the record", ".nido/content/inside.json", "describe"],
    ["its folder", ".nido/content", "read"],
    ["its folder, which still lists its names", ".nido/content", "enter"],
    ["a folder of older records", ".nido/content/items", "read"],
    ["Nido's folder", ".nido", "read"],
  ] as const)("a kept record is private when nothing can open %s", async (_name, path, denied) => {
    const kind = path.endsWith(".json") ? "file" : "directory";
    const { list } = await build(nestInMemory({ ...tree, [path]: { kind, denied } }), {
      settings: { deviceOnlyFolders: ["private"] },
    });
    const record = path.endsWith("items") ? `${path}/old.json` : ".nido/content/inside.json";
    const settings = { ...defaultVersionHistorySettings(), deviceOnlyFolders: ["private"] };
    expect(isKept(list, record)).toBe(true);
    expect(historyOf(record, settings, list.privateRecords)).toBe("device-only");
  });

  test("a linked record is private, and is never read", async () => {
    const nest = nestInMemory({
      ...tree,
      ".nido/content/link.json": { kind: "symlink", text: JSON.stringify({ path: "public.md" }) },
    });
    const { list } = await build(nest, { settings: { deviceOnlyFolders: ["private"] } });
    expect(list.deviceOnly.has(".nido/content/link.json")).toBe(true);
    expect(nest.read).toContain(".nido/content/other.json");
    expect(nest.read).not.toContain(".nido/content/link.json");
  });

  test("give a warning when nothing has exactly that name", async () => {
    const { list } = await build(nestInMemory(tree), {
      settings: { deviceOnlyFolders: ["Private", "private", "private-notes.md", "missing/deep"] },
    });
    expect(list.warnings).toEqual([
      { path: "Private", reason: "device-only-folder-missing" },
      { path: "missing/deep", reason: "device-only-folder-missing" },
    ]);
  });
});

describe("a list of paths", () => {
  const tree = {
    ".nido/nest.json": file,
    ".nido/content/a.json": file,
    "a/b/one.md": file,
    "a/b/two.md": file,
    "a/other/three.md": file,
    "a/top.md": file,
    "code/node_modules/x/index.js": file,
    "code/site/.git/HEAD": file,
    "code/site/index.html": file,
    "z.md": file,
  };

  test("gives only those files, and everything in a named folder", async () => {
    const nest = nestInMemory(tree);
    const { list } = await build(nest, {
      paths: ["a/b", "a/b/one.md", "z.md", ".nido/content", "gone/now.md"],
    });
    expect(saved(list).main).toEqual([".nido/content/a.json", "a/b/one.md", "a/b/two.md", "z.md"]);
    expect(nest.listed.sort()).toEqual(["", ".nido", ".nido/content", "a", "a/b"]);
    expect(nest.described.sort()).toEqual([
      ".nido/content/a.json",
      "a/b/one.md",
      "a/b/two.md",
      "z.md",
    ]);
  });

  test("follows the rules of the folders above", async () => {
    const { list } = await build(nestInMemory(tree), {
      paths: ["code/node_modules/x/index.js", "code/site/index.html"],
    });
    expect(saved(list).main).toEqual([]);
    expect(Object.fromEntries(list.skipped)).toEqual({
      "code/node_modules": "excluded-pattern",
      "code/site": "repository",
    });
  });

  test("lists nothing when it's empty", async () => {
    expect(saved((await build(nestInMemory(tree), { paths: [] })).list).main).toEqual([]);
  });
});
