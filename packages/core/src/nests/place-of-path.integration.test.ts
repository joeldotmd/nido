import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import { placeOfPath } from "./place-of-path.js";

let dir = "";
const at = (...path: string[]) => join(dir, ...path);

async function nest(path: string): Promise<void> {
  await mkdir(join(path, ".nido"), { recursive: true });
  await writeFile(join(path, ".nido", "nest.json"), "{}");
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-place-")));
  await nest(at("home"));
  await writeGitRepository(at("home", "code", "site"));
  await writeGitRepository(at("app"));
  await nest(at("app", "docs"));
  await mkdir(at("app", "tree"));
  await writeFile(at("app", "tree", ".git"), "gitdir: elsewhere\n");
});

afterEach(() => rm(dir, { recursive: true, force: true }));

const find = (path: string) =>
  placeOfPath(path, [
    { kind: "nest", path: at("home") },
    { kind: "repository", path: at("app") },
    { kind: "worktree", path: at("app", "tree") },
  ]);

test("finds the innermost Nest, repository, or worktree", async () => {
  expect(await find(at("home", "a", "b.md"))).toEqual({
    kind: "nest",
    root: at("home"),
    path: "a/b.md",
    nestRoot: at("home"),
  });
  expect(await find(at("app", "src", "x.ts"))).toEqual({
    kind: "repository",
    root: at("app"),
    path: "src/x.ts",
    nestRoot: null,
  });
  expect(await find(at("app", "tree", "x.ts"))).toMatchObject({ root: at("app", "tree") });
  expect(await find(at("app", "docs", "x.md"))).toMatchObject({
    kind: "nest",
    root: at("app", "docs"),
  });
  expect(await find(at("home", "code", "site", "x.ts"))).toEqual({
    kind: "repository",
    root: at("home", "code", "site"),
    path: "x.ts",
    nestRoot: at("home"),
  });
});

test("gives the root itself, and nothing outside the listed roots", async () => {
  expect(await find(at("app"))).toMatchObject({ root: at("app"), path: "." });
  expect(await find(at("application", "x.ts"))).toBeNull();
  expect(await find(at("x.ts"))).toBeNull();
});
