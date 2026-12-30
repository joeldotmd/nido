import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import { rootsAction, runAction } from "../action-runs/index.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { buildSampleHome } from "../testing/sample-home.js";
import { listRoots } from "./roots.js";

let dir = "";
let homePath = "";

beforeEach(async () => {
  // Git returns real paths. On macOS, the temporary folder is a symlink.
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-roots-")));
  homePath = (await buildSampleHome(dir, { variant: "demo" })).homePath;
});

afterEach(() => rm(dir, { recursive: true, force: true }));

async function repository(...path: string[]): Promise<string> {
  const folder = join(...path);
  await writeGitRepository(folder);
  return folder;
}

/** Writes the records for `git worktree add` without a commit or a Git process. */
async function addWorktree(gitFolder: string, folder: string): Promise<string> {
  const record = join(gitFolder, "worktrees", basename(folder));
  await mkdir(record, { recursive: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(record, "HEAD"), "ref: refs/heads/other\n");
  await writeFile(join(record, "commondir"), "../..\n");
  await writeFile(join(record, "gitdir"), `${join(folder, ".git")}\n`);
  await writeFile(join(folder, ".git"), `gitdir: ${record}\n`);
  return folder;
}

const shown = async (home: string | null, startFolder: string) =>
  (await listRoots(home, startFolder)).map(
    ({ name, kind, path }) => `${kind} ${name} ${relative(dir, path).split(sep).join("/")}`,
  );

test("lists Nests, repositories up to three folders deep, and worktrees anywhere", async () => {
  const shop = await repository(homePath, "repos/main/shop");
  await repository(shop, "vendor/inner");
  await repository(homePath, "repos/a/b/deep");
  await repository(homePath, "repos/a/b/c/too-deep");
  await addWorktree(join(shop, ".git"), join(shop, ".worktrees/fix-cart"));
  await addWorktree(join(shop, ".git"), join(dir, "elsewhere/tax"));
  const removed = await addWorktree(join(shop, ".git"), join(dir, "elsewhere/removed"));
  await rm(removed, { recursive: true });

  const { roots } = await runAction(rootsAction, {}, { homePath, folder: dir });
  expect(rootsAction.output.parse({ roots })).toEqual({ roots });
  expect(await shown(homePath, dir)).toEqual([
    "nest personal nido/nests/personal",
    "repository deep nido/repos/a/b/deep",
    "repository shop nido/repos/main/shop",
    "worktree tax elsewhere/tax",
    "worktree shop/.worktrees/fix-cart nido/repos/main/shop/.worktrees/fix-cart",
  ]);
});

test("adds parent folders to distinguish matching root names", async () => {
  const shop = await repository(homePath, "repos/main/shop");
  await addWorktree(join(shop, ".git"), join(shop, ".worktrees/fix"));
  await repository(homePath, "repos/side/shop");
  await repository(homePath, "repos/personal");
  expect((await listRoots(homePath, dir)).map(({ name }) => name)).toEqual([
    "nests/personal",
    "main/shop",
    "main/shop/.worktrees/fix",
    "repos/personal",
    "side/shop",
  ]);
});

test("lists the starting repository once, even from a worktree without a Home", async () => {
  const shop = await repository(dir, "work/shop");
  const fix = await addWorktree(join(shop, ".git"), join(dir, "work/fix"));
  await mkdir(join(fix, "src"));
  const expected = ["repository shop work/shop", "worktree fix work/fix"];
  expect(await shown(null, join(fix, "src"))).toEqual(expected);
  expect(await shown(null, shop)).toEqual(expected);
  expect(await shown(null, dir)).toEqual([]);

  // Both the repository and its worktree are in `repos`.
  const listed = await repository(homePath, "repos/z-app");
  await addWorktree(join(listed, ".git"), join(homePath, "repos/app-fix"));
  expect(await shown(homePath, join(homePath, "repos/app-fix"))).toEqual([
    "nest personal nido/nests/personal",
    "repository z-app nido/repos/z-app",
    "worktree app-fix nido/repos/app-fix",
  ]);
});

test("lists a Nest only once when it's also a repository", async () => {
  const nest = join(homePath, "nests/personal");
  await writeGitRepository(nest);
  await addWorktree(join(nest, ".git"), join(nest, ".worktrees/draft"));
  expect(await shown(homePath, join(nest, "areas"))).toEqual([
    "nest personal nido/nests/personal",
    "worktree personal/.worktrees/draft nido/nests/personal/.worktrees/draft",
  ]);
});

test("ignores parent worktrees for a broken `.git` and lists only worktrees for a bare repository", async () => {
  const outer = await repository(homePath, "repos");
  await addWorktree(join(outer, ".git"), join(dir, "outer-fix"));
  await mkdir(join(outer, "broken/.git"), { recursive: true });
  const bare = join(outer, "site/.bare");
  await mkdir(join(bare, "objects"), { recursive: true });
  await mkdir(join(bare, "refs"));
  await writeFile(join(bare, "HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(bare, "config"), "[core]\n\tbare = true\n");
  await addWorktree(bare, join(outer, "site/next"));
  expect(await shown(homePath, dir)).toEqual([
    "nest personal nido/nests/personal",
    "repository broken nido/repos/broken",
    "worktree next nido/repos/site/next",
  ]);
});

// Windows accounts often can't create symlinks.
test.skipIf(process.platform === "win32")("keeps paths under a linked Home", async () => {
  const shop = await repository(homePath, "repos/shop");
  await addWorktree(join(shop, ".git"), join(shop, ".worktrees/fix"));
  const link = join(dir, "link");
  await symlink(homePath, link);
  expect(await shown(link, join(shop, ".worktrees/fix"))).toEqual([
    "nest personal link/nests/personal",
    "repository shop link/repos/shop",
    "worktree shop/.worktrees/fix link/repos/shop/.worktrees/fix",
  ]);
});
