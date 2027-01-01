// Runs real Git because its rules decide which files an agent may change.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { createFileAction, createFolderAction } from "./create-actions.js";
import { runAction } from "./define-action.js";
import { textReplaceAction } from "./text-replace-action.js";

let repo = "";

async function git(...args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)("git", ["-C", repo, ...args]);
  return stdout;
}

beforeEach(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), "nido-repository-actions-")));
  await git("init", "-q");
  await writeFile(join(repo, ".gitignore"), ".env\n/build/\n*.log\n");
  await writeFile(join(repo, "app.ts"), "const port = 1;\n");
  await writeFile(join(repo, "kept.log"), "one\n");
  await git("add", "-f", ".gitignore", "app.ts", "kept.log");
});

afterEach(() => rm(repo, { recursive: true, force: true }));

const context = () => ({
  folder: repo,
  repositoryRoot: repo,
  inTurn: <Result>(_turn: unknown, task: () => Promise<Result>) => task(),
});
const edit = (path: string, oldText: string, newText: string) =>
  runAction(textReplaceAction, { path, edits: [{ oldText, newText }] }, context());
const createFile = (name: string, text?: string, folder = ".") =>
  runAction(createFileAction, { folder, name, text }, context());
const createFolder = (name: string) =>
  runAction(createFolderAction, { folder: ".", name }, context());
const failure = (run: Promise<unknown>) => run.catch((error: unknown) => error);
const read = (path: string) => readFile(join(repo, path), "utf8");

describe("changes in a repository", () => {
  test("edits tracked files and creates new ones without staging anything", async () => {
    expect(await edit("app.ts", "1", "2")).toMatchObject({ status: "replaced", replaced: 1 });
    expect(await createFolder("src")).toEqual({ path: "src" });
    expect(await createFile("new.ts", "a\n", "src")).toEqual({ path: "src/new.ts" });
    expect((await git("status", "--porcelain")).split("\n").sort()).toEqual([
      "",
      "?? src/",
      "A  .gitignore",
      "A  kept.log",
      "AM app.ts",
    ]);
  });

  test("refuses ignored files and folders, but edits a tracked file that matches a rule", async () => {
    await writeFile(join(repo, ".env"), "KEY=1\n");
    const ignored = { name: "GitIgnoredError", code: "ignored" };
    expect(await failure(edit(".env", "1", "2"))).toMatchObject(ignored);
    expect(await read(".env")).toBe("KEY=1\n");
    expect(await failure(createFile("debug.log"))).toMatchObject(ignored);
    expect(await failure(createFile(":debug.log"))).toMatchObject(ignored);
    expect(await failure(createFolder("build"))).toMatchObject(ignored);
    expect(await edit("kept.log", "one", "two")).toMatchObject({ status: "replaced" });
  });

  test("doesn't check page IDs", async () => {
    const page = "---\nnido:\n  id: 01K00000000000000000000000\n  role: page\n---\nText\n";
    expect(await createFile("sample.md", page)).toEqual({ path: "sample.md" });
    expect(await edit("sample.md", "01K00000000000000000000000", "none")).toMatchObject({
      status: "replaced",
    });
  });

  test("never writes in .git", async () => {
    expect(await failure(createFile("x", "", ".git"))).toMatchObject({ folder: ".git" });
    expect(await failure(edit(".git/HEAD", "ref", "x"))).toMatchObject({ folder: ".git" });
  });

  test("changes nothing when Git can't check", async () => {
    await writeFile(join(repo, ".git", "HEAD"), "broken");
    expect(await failure(edit("app.ts", "1", "2"))).toMatchObject({ code: "check-failed" });
    expect(await failure(createFile("new.ts"))).toMatchObject({ code: "check-failed" });
    expect(await read("app.ts")).toBe("const port = 1;\n");
  });

  test("changes nothing when Git is missing", async () => {
    const path = process.env.PATH;
    process.env.PATH = join(repo, "nothing");
    const failed = await failure(edit("app.ts", "1", "2"));
    process.env.PATH = path;
    expect(failed).toMatchObject({ code: "check-failed" });
    expect(await read("app.ts")).toBe("const port = 1;\n");
  });

  // Git exits normally here, and only its warning tells that rules are missing.
  test.skipIf(!canLockFolders)("changes nothing when Git can't read a .gitignore", async () => {
    await mkdir(join(repo, "src"));
    await writeFile(join(repo, "src", ".gitignore"), "secret.txt\n");
    await chmod(join(repo, "src", ".gitignore"), 0o000);
    expect(await failure(createFile("secret.txt", "", "src"))).toMatchObject({
      code: "check-failed",
    });
  });
});
