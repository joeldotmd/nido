import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { writeGitRepository } from "../testing/git-repository.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { listItems } from "./listing.js";
import { listPagesByFolder } from "./pages.js";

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
