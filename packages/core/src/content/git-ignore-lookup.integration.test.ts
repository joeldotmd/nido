import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { gitIgnoreLookup } from "./git-ignore-lookup.js";
import { nodeGitRepositoryService } from "./git-repository.js";

const git = promisify(execFile);
let dir = "";
let nest = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-git-ignore-lookup-"));
  // A repository around the Nest, and one inside it with its own rules.
  await git("git", ["init", "-q", dir]);
  await writeFile(join(dir, ".gitignore"), "*.log\n");
  nest = join(dir, "nest");
  await mkdir(join(nest, "code", "app"), { recursive: true });
  await git("git", ["init", "-q", join(nest, "code", "app")]);
  await writeFile(join(nest, "code", "app", ".gitignore"), "build/\n");
  await mkdir(join(nest, "code", "app", "build"));
  await writeFile(join(nest, "code", "app", "build", "out.js"), "");
  await mkdir(join(nest, "build"));
  await writeFile(join(nest, "build", "out.js"), "");
  await writeFile(join(nest, "notes.log"), "");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("Git-ignored paths across a Nest", () => {
  test("asks the innermost repository, else the one around the Nest", async () => {
    const isIgnored = gitIgnoreLookup(nest, ["code/app"], nodeGitRepositoryService, () => false);
    expect(await isIgnored("code/app/build/out.js")).toBe(true);
    expect(await isIgnored("build/out.js")).toBe(false);
    expect(await isIgnored("notes.log")).toBe(true);
  });

  test("finds nothing ignored under a `.git` folder Git doesn't take for a repository", async () => {
    // An empty `.git`, in a Nest with no repository around it.
    const alone = await mkdtemp(join(tmpdir(), "nido-git-ignore-lookup-alone-"));
    try {
      await mkdir(join(alone, "drafts", ".git"), { recursive: true });
      await writeFile(join(alone, "drafts", "trip.md"), "");
      // An extra Git lookup at the Nest root can still be running during cleanup.
      // Windows then refuses to remove the folder with EBUSY.
      const asked: string[] = [];
      const isIgnored = gitIgnoreLookup(
        alone,
        ["drafts"],
        {
          ...nodeGitRepositoryService,
          findRepositoryRoot: (path) => {
            asked.push(path);
            return nodeGitRepositoryService.findRepositoryRoot(path);
          },
        },
        () => true,
      );
      expect(await isIgnored("drafts/trip.md")).toBe(false);
      expect(asked).toEqual([join(await nodeGitRepositoryService.canonicalPath(alone), "drafts")]);
    } finally {
      await rm(alone, { recursive: true, force: true });
    }
  });
});
