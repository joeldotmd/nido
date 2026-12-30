// Use Git's own matching rules and a real repository to check which paths match `.gitignore`
// and whether Git runs any programs configured in the repository.
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findGitProgram, type GitProgram } from "../git/git-program.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { gitIgnoreCheck, trackedIgnoredFiles, type IgnoreCheck } from "./git-ignore-check.js";

const slash = (path: string) => path.replaceAll("\\", "/");

let program: GitProgram;
let root: string;
let nest: string;

beforeAll(async () => {
  program = await findGitProgram();
});

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-ignore-check-")));
  nest = join(root, "nest");
  await mkdir(join(nest, "code", "site", "dist"), { recursive: true });
  await writeFile(join(nest, ".gitignore"), "*.log\n/build/\n!keep.log\n");
  await writeFile(join(nest, "code", "site", ".gitignore"), "dist/\n");
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe("gitIgnoreCheck", () => {
  let isIgnored: IgnoreCheck;

  beforeEach(async () => {
    // The user's own ignore file, which must not count.
    const userConfig = join(root, "user.gitconfig");
    await writeFile(join(root, "global-ignore"), "*.md\n");
    await writeFile(userConfig, `[core]\n\texcludesFile = ${slash(join(root, "global-ignore"))}\n`);
    const git = createGitRunner({
      program,
      env: { ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_GLOBAL: userConfig },
    });
    const gitDir = join(root, "history.git");
    await git.run(["init", "-q", "--bare", "--template="], { gitDir });
    isIgnored = gitIgnoreCheck(git, gitDir);
  });

  test("answers from the .gitignore files alone, at every level", async () => {
    const listed = ["build/out.js", "code/site/dist/app.js", "debug.log", "name with spaces.log"];
    const ignored = await isIgnored(nest, [
      ...listed,
      "notes.md",
      "keep.log",
      "docs/build/out.js",
      "code/site/index.html",
    ]);
    expect([...ignored].sort()).toEqual(listed);
  });

  test("takes every name as a name, never as an instruction to Git", async () => {
    const listed = ["línea\nrota.log", ":(exclude)a.log", ":!x.log", "-b.log", '"quoted".log'];
    const ignored = await isIgnored(nest, [...listed, ":plain.md", "--stdin", "línea\nrota.md"]);
    expect([...ignored].sort()).toEqual(listed.sort());
  });

  test("counts only the .gitignore files at or below the folder it's given", async () => {
    const ignored = await isIgnored(join(nest, "code", "site"), ["dist/app.js", "debug.log"]);
    expect([...ignored]).toEqual(["dist/app.js"]);
  });

  // Only Git's warning reveals that the result is missing matches from the unreadable file.
  test.skipIf(!canLockFolders)("fails when Git can't read a .gitignore", async () => {
    await chmod(join(nest, "code", "site", ".gitignore"), 0o000);
    const failure = await isIgnored(nest, ["code/site/dist/app.js", "debug.log"]).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ name: "GitCommandError", command: "check-ignore" });
  });

  test.skipIf(process.platform === "win32")("takes no rules from a linked .gitignore", async () => {
    await writeFile(join(root, "rules"), "*.md\n");
    await mkdir(join(nest, "symbolic link"));
    await symlink(join(root, "rules"), join(nest, "symbolic link", ".gitignore"));
    const ignored = await isIgnored(nest, ["symbolic link/a.md", "symbolic link/b.log"]);
    expect([...ignored]).toEqual(["symbolic link/b.log"]);
  });

  test("ignores nothing when no path is listed, and starts no Git for an empty list", async () => {
    expect((await isIgnored(nest, ["notes.md"])).size).toBe(0);
    expect((await isIgnored(join(root, "missing"), [])).size).toBe(0);
  });
});

describe("trackedIgnoredFiles", () => {
  let git: GitRunner;
  let gitDir: string;

  beforeEach(async () => {
    const own = createGitRunner({ program });
    // Make Git treat the repository as owned by another account for every command.
    const env = { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" };
    git = { program, run: (args, options) => own.run(args, { ...options, env }) };
    gitDir = join(nest, ".git");
    await git.run(["init", "-q", "--template="], { gitDir, workTree: nest });
    await mkdir(join(nest, "build"));
    for (const name of ["build/kept.js", "build/other.js", "línea\nrota.log", "notes.md"]) {
      // A line break can't be in a Windows file name.
      if (process.platform === "win32" && name.includes("\n")) continue;
      await writeFile(join(nest, name), "one\n");
      if (name !== "build/other.js") {
        await git.run(["add", "-f", "--", name], { gitDir, workTree: nest });
      }
    }
  });

  const tracked =
    process.platform === "win32" ? ["build/kept.js"] : ["build/kept.js", "línea\nrota.log"];

  test("lists tracked files that a .gitignore lists, in another account's repository", async () => {
    expect([...(await trackedIgnoredFiles(git, nest, ".git"))].sort()).toEqual(tracked);
    // Git rejects the same repository when it has to find the Git directory itself.
    const refused = await git
      .run(["ls-files"], { workTree: nest })
      .catch((error: unknown) => error);
    expect(refused).toHaveProperty("stderr", expect.stringContaining("dubious ownership"));
  });

  test("works when .git is a file that names the repository", async () => {
    const elsewhere = join(root, "elsewhere.git");
    await rename(gitDir, elsewhere);
    await writeFile(gitDir, `gitdir: ${slash(elsewhere)}\n`);
    expect([...(await trackedIgnoredFiles(git, nest, ".git"))].sort()).toEqual(tracked);
  });

  test("starts no filter, fsmonitor or hook that the repository names", async () => {
    const marker = join(root, "planted-ran");
    const planted = join(gitDir, "planted");
    const script = `#!/bin/sh\necho ran >> "${slash(marker)}"\ncat\n`;
    await mkdir(planted);
    await mkdir(join(gitDir, "info"), { recursive: true });
    const names = ["program", "post-index-change", "reference-transaction", "post-checkout"];
    for (const name of names) await writeFile(join(planted, name), script, { mode: 0o755 });
    const command = slash(join(planted, "program"));
    await writeFile(join(gitDir, "info", "attributes"), "* filter=planted diff=planted\n");
    await appendFile(
      join(gitDir, "config"),
      [
        "[core]",
        `\thooksPath = ${slash(planted)}`,
        `\tfsmonitor = ${command}`,
        '[filter "planted"]',
        `\tclean = ${command}`,
        `\tsmudge = ${command}`,
        "\trequired = true",
        '[diff "planted"]',
        `\ttextconv = ${command}`,
        "",
      ].join("\n"),
    );
    // Change the file so a content comparison would run the filter.
    await writeFile(join(nest, "build", "kept.js"), "two\n");

    expect([...(await trackedIgnoredFiles(git, nest, ".git"))].sort()).toEqual(tracked);
    expect(existsSync(marker)).toBe(false);

    // `git add` should trigger the filter. The shared marker only proves that some program ran.
    await git.run(["add", "-f", "--", "build/kept.js"], { gitDir, workTree: nest });
    expect(existsSync(marker)).toBe(true);
  });

  test("fails when the repository can't be read", async () => {
    await writeFile(join(gitDir, "HEAD"), "");
    const failure = await trackedIgnoredFiles(git, nest, ".git").catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "GitCommandError", command: "ls-files" });
  });
});
