import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { writeGitRepository } from "../testing/git-repository.js";
import { walkFiles } from "./file-walk.js";
import type { GitRepositoryService } from "./git-repository.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { findItems } from "./item-search.js";
import { listItems } from "./listing.js";
import { listPagesByFolder } from "./pages.js";
import { streamContentTree } from "./traversal.js";

// A repository other accounts can write could make Git run a program from its `config` as whoever
// lists the Nest. Only this file runs Core's Git calls against a repository that sets one.

/** Git writes paths in a config file and a shell script with `/`, on Windows too. */
const forGit = (path: string) => path.replaceAll("\\", "/");

// A hook's GIT_DIR could redirect the test, and inherited signing settings could prevent commits.
const gitEnvironment = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_AUTHOR_NAME: "Nido Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Nido Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
};

const git = (cwd: string, ...args: string[]) =>
  promisify(execFile)("git", args, { cwd, env: gitEnvironment });

describe("running Git in a Nest", () => {
  test("never runs the repository's fsmonitor program", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nido-git-repository-"));
    try {
      const nest = join(dir, "nest");
      await mkdir(join(nest, ".nido"), { recursive: true });
      await mkdir(join(nest, "notes"));
      await writeFile(join(nest, "notes", "today.md"), "# Today\n");
      await writeGitRepository(nest);
      const marker = join(dir, "fsmonitor-ran");
      const program = join(dir, "fsmonitor.sh");
      await writeFile(program, `#!/bin/sh\ntouch '${forGit(marker)}'\n`, { mode: 0o755 });
      await writeFile(join(nest, ".git", "config"), `[core]\n\tfsmonitor = ${forGit(program)}\n`);
      await writeFile(join(nest, ".gitignore"), "*.log\n");
      await writeFile(join(nest, "debug.log"), "");

      const listing = await listItems(nest, ".", {
        hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
      });
      await listPagesByFolder(nest);

      expect(existsSync(marker)).toBe(false);
      // Git ran, in this repository: it told the listing what's ignored.
      expect(listing.items.find((item) => item.name === "debug.log")?.hidden.gitIgnored).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("asks Git about the Nest's repository even when Nido's environment names another", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nido-git-repository-"));
    const before = process.env.GIT_DIR;
    try {
      const nest = join(dir, "nest");
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeGitRepository(nest);
      await writeFile(join(nest, ".gitignore"), "*.log\n");
      await writeFile(join(nest, "debug.log"), "");
      // What a Git hook that runs Nido would have set.
      process.env.GIT_DIR = join(dir, "elsewhere.git");

      const listing = await listItems(nest, ".", {
        hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
      });

      expect(listing.items.find((item) => item.name === "debug.log")?.hidden.gitIgnored).toBe(true);
    } finally {
      if (before === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = before;
      await rm(dir, { recursive: true, force: true });
    }
  });

  // The planted fetch is a shell command, which Windows has no `sh` to run for.
  test.skipIf(process.platform === "win32")(
    "never fetches a missing object from a remote the repository's config names",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "nido-git-repository-"));
      try {
        const nest = join(dir, "nest");
        await mkdir(join(nest, "notes"), { recursive: true });
        await mkdir(join(nest, "drafts"));
        await writeFile(join(nest, "notes", "today.md"), "# Today\n");
        await writeFile(join(nest, "drafts", "plan.md"), "# Plan\n");
        // Use Git to create a sparse index. Listing untracked files would normally fetch the
        // missing `drafts/` tree from the promisor remote.
        await git(nest, "init", "-q");
        await git(nest, "add", ".");
        await git(nest, "commit", "-q", "-m", "First");
        await git(nest, "sparse-checkout", "init", "--cone", "--sparse-index");
        await git(nest, "sparse-checkout", "set", "notes");
        const tree = (await git(nest, "rev-parse", "HEAD:drafts")).stdout.trim();
        await rm(join(nest, ".git", "objects", tree.slice(0, 2), tree.slice(2)));
        await mkdir(join(nest, "drafts"), { recursive: true });
        await writeFile(join(nest, "drafts", "untracked.md"), "# Untracked\n");
        await mkdir(join(nest, ".nido"));
        const marker = join(dir, "fetch-ran");
        for (const [key, value] of [
          ["core.repositoryformatversion", "1"],
          ["extensions.partialClone", "origin"],
          ["remote.origin.promisor", "true"],
          ["remote.origin.url", `ext::sh -c touch% ${forGit(marker)}`],
          ["protocol.ext.allow", "always"],
        ]) {
          await git(nest, "config", key!, value!);
        }

        await listItems(nest, "notes");
        await listPagesByFolder(nest);

        expect(existsSync(marker)).toBe(false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("a Nest without a repository", () => {
  let dir = "";
  let nest = "";
  let environment: NodeJS.ProcessEnv;

  beforeEach(async () => {
    environment = { ...process.env };
    dir = await mkdtemp(join(tmpdir(), "nido-no-repository-"));
    nest = join(dir, "nest");
    // Git reads the user's ignore file from here, not from the computer running the test.
    process.env.HOME = join(dir, "home");
    process.env.XDG_CONFIG_HOME = join(dir, "home", ".config");
    await write(join(nest, ".nido", "nest.json"), "{}");
  });

  afterEach(async () => {
    process.env = environment;
    await rm(dir, { recursive: true, force: true });
  });

  async function write(path: string, text = ""): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }

  const inNest = (path: string, text = "") => write(join(nest, path), text);

  /** The paths each kind of list calls Git-ignored. */
  async function ignoredPaths(git?: GitRepositoryService) {
    const ignored = (items: { path: string; hidden: { gitIgnored: boolean } }[]) =>
      items
        .filter((item) => item.hidden.gitIgnored)
        .map((item) => item.path)
        .sort();
    const hidden = { ...DEFAULT_HIDDEN_RULES, hideDotfiles: false };
    const tree: string[] = [];
    for await (const event of streamContentTree(nest, ".", { git, hidden, maxDepth: 6 })) {
      if (event.kind === "entry" && event.ignored) tree.push(event.entry.path);
    }
    const found = await findItems(
      { nest },
      { pattern: "**", caseSensitive: true },
      { git, hidden },
    );
    if (found.status !== "found") throw new Error("The pattern should be valid.");
    const pages = await listPagesByFolder(nest, { git, hidden });
    return {
      top: ignored((await listItems(nest, ".", { git, hidden })).items),
      docs: ignored((await listItems(nest, "docs", { git, hidden })).items),
      tree: tree.sort(),
      walk: ignored((await walkFiles(nest, ".", { git, hidden })).entries),
      walkDocs: ignored((await walkFiles(nest, "docs", { git, hidden })).entries),
      find: ignored(found.items),
      pages: ignored(pages.flatMap((group) => group.pages)),
    };
  }

  test("lists everything as not ignored when Git isn't installed", async () => {
    await inNest(".gitignore", "*.log\n*.md\n");
    await inNest("debug.log");
    await inNest("docs/guide.md", "# Guide\n");
    process.env.PATH = join(dir, "empty");
    const found = await ignoredPaths();
    expect(Object.values(found).flat()).toEqual([]);
    expect((await listItems(nest, ".")).items.map((item) => item.name)).toEqual([
      "docs",
      "debug.log",
    ]);
  });
});
