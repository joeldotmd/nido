import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  ensureItemId,
  executeContentTransfer,
  findItemByPath,
  planContentTransfer,
} from "@nido/core";
import { writeGitRepository } from "@nido/core/testing";
import { checkpointLargeFileBytes, openFolderCheckpoints } from "./checkpoints";
import { nulSeparated, runGit } from "./git";

let dir = "";
let count = 0;

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-chats-checkpoints-")));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A new state folder and an empty work folder for one test. */
async function places() {
  count += 1;
  const state = join(dir, `state-${count}`);
  const folder = join(dir, `folder-${count}`);
  await mkdir(folder, { recursive: true });
  return { state, folder };
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/**
 * Times a test's steps. At `afterMs`, just before Bun's 5s timeout, it logs the step still running
 * and how long each one before it took, since Bun's own timeout names no step. It never fails the
 * test itself.
 */
function stepTimer(afterMs = 4500) {
  const done: string[] = [];
  let current = "the start";
  const timer = setTimeout(() => {
    const took = done.length > 0 ? done.join(", ") : "none";
    console.error(`Still at ${current} after ${afterMs}ms. Steps done: ${took}.`);
  }, afterMs);
  return {
    async step<T>(name: string, run: () => Promise<T>): Promise<T> {
      current = name;
      const from = performance.now();
      const result = await run();
      done.push(`${name} ${Math.round(performance.now() - from)}ms`);
      return result;
    },
    /** Stops the clock once the test is done. */
    end(): void {
      clearTimeout(timer);
    },
  };
}

function gitDirOf(state: string, key: string): string {
  return join(state, "checkpoints", key, "git");
}

/** The files a checkpoint holds, read straight from its database. */
async function filesIn(state: string, key: string, id: string): Promise<string[]> {
  const output = await runGit(["ls-tree", "-r", "-z", "--name-only", id], {
    directory: dir,
    env: { GIT_DIR: gitDirOf(state, key) },
  });
  return nulSeparated(output).sort();
}

/** Every file under `root` with its bytes, to compare before and after. */
async function snapshot(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(path, (await readFile(path)).toString("base64"));
  }
  return files;
}

async function sparseFile(path: string, bytes: number): Promise<void> {
  const handle = await open(path, "w");
  await handle.truncate(bytes);
  await handle.close();
}

describe("checkpoints in a folder that isn't a Git repository", () => {
  test("saves the files, follows .gitignore and leaves out Git, worktrees and .nido", async () => {
    const { state, folder } = await places();
    await write(folder, {
      ".gitignore": "*.log\n",
      "a.txt": "a",
      "sub/b.txt": "b",
      "debug.log": "noise",
      ".nido/catalog.json": "{}",
      ".worktrees/feature/c.txt": "c",
    });
    const checkpoints = await openFolderCheckpoints(state, { path: folder });

    const first = await checkpoints.take("CONV-1");
    expect(first.leftOut).toEqual({ largeFiles: [], nestedRepositories: [] });
    expect(await filesIn(state, checkpoints.key, first.id)).toEqual([
      ".gitignore",
      "a.txt",
      "sub/b.txt",
    ]);
    expect(await checkpoints.check(first.id)).toEqual({ usable: true });

    const folderJson = JSON.parse(
      await readFile(join(state, "checkpoints", checkpoints.key, "folder.json"), "utf8"),
    );
    expect(folderJson).toEqual({
      schema: "nido.chats.checkpoint-folder.v1",
      path: folder,
      itemId: null,
    });
    const alternates = join(gitDirOf(state, checkpoints.key), "objects", "info", "alternates");
    expect(await readFile(alternates, "utf8").catch(() => null)).toBeNull();
  });

  test("gives the last checkpoint back when nothing changed, and chains a new one after", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a" });
    const checkpoints = await openFolderCheckpoints(state, { path: folder });

    const [first, again] = await Promise.all([
      checkpoints.take("CONV-1"),
      checkpoints.take("CONV-2"),
    ]);
    expect(again.id).toBe(first.id);

    await write(folder, { "a.txt": "changed", "new.txt": "new" });
    const second = await checkpoints.take("CONV-1");
    expect(second.id).not.toBe(first.id);

    const refs = await runGit(
      [
        "rev-parse",
        `${second.id}^`,
        "refs/heads/timeline",
        "refs/chats/CONV-1",
        "refs/chats/CONV-2",
      ],
      { directory: dir, env: { GIT_DIR: gitDirOf(state, checkpoints.key) } },
    );
    expect(refs.toString("utf8").trim().split("\n")).toEqual([
      first.id,
      second.id,
      second.id,
      first.id,
    ]);
  });

  test("counts the lines added and removed in each file between two checkpoints", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "one\ntwo\n", "gone.txt": "x\n", "same.txt": "same\n" });
    await writeFile(join(folder, "image.bin"), Buffer.from([0, 1, 2]));
    const checkpoints = await openFolderCheckpoints(state, { path: folder });
    const before = await checkpoints.take("CONV-1");

    await write(folder, { "a.txt": "one\n2\nthree\n", "new dir/new.txt": "n\n" });
    await writeFile(join(folder, "image.bin"), Buffer.from([0, 9]));
    await rm(join(folder, "gone.txt"));
    const after = await checkpoints.take("CONV-1");

    expect(await checkpoints.changes(before.id, after.id)).toEqual([
      { path: "a.txt", added: 2, removed: 1 },
      { path: "gone.txt", added: 0, removed: 1 },
      { path: "image.bin", added: 0, removed: 0 },
      { path: "new dir/new.txt", added: 1, removed: 0 },
    ]);
    expect(await checkpoints.changes(after.id, after.id)).toEqual([]);
    await expect(checkpoints.changes("HEAD", after.id)).rejects.toThrow("isn't a checkpoint ID");
  });

  test("counts a renamed file once, at its new path, with its real lines", async () => {
    const { state, folder } = await places();
    const text = Array.from({ length: 9 }, (_, line) => `line ${line}\n`).join("");
    await write(folder, { "plan.md": text, "old/a.md": `a ${text}`, "old/b.md": `b ${text}` });
    const checkpoints = await openFolderCheckpoints(state, { path: folder });
    const before = await checkpoints.take("CONV-1");

    await rename(join(folder, "plan.md"), join(folder, "launch\tplan.md"));
    await writeFile(join(folder, "launch\tplan.md"), `${text}one more\n`);
    await rename(join(folder, "old"), join(folder, "new"));
    await write(folder, { "z.md": "z\n" });
    const after = await checkpoints.take("CONV-1");

    expect(await checkpoints.changes(before.id, after.id)).toEqual([
      { path: "launch\tplan.md", added: 1, removed: 0 },
      { path: "new/a.md", added: 0, removed: 0 },
      { path: "new/b.md", added: 0, removed: 0 },
      { path: "z.md", added: 1, removed: 0 },
    ]);
  });

  test("leaves out a file over 10 MiB, also one that grew past it", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a", "grows.bin": "small" });
    await sparseFile(join(folder, "big.bin"), checkpointLargeFileBytes + 1);
    const checkpoints = await openFolderCheckpoints(state, { path: folder });

    const first = await checkpoints.take("CONV-1");
    expect(first.leftOut.largeFiles).toEqual(["big.bin"]);
    expect(await filesIn(state, checkpoints.key, first.id)).toEqual(["a.txt", "grows.bin"]);

    await sparseFile(join(folder, "grows.bin"), checkpointLargeFileBytes + 1);
    const second = await checkpoints.take("CONV-1");
    expect(second.leftOut.largeFiles.sort()).toEqual(["big.bin", "grows.bin"]);
    expect(await filesIn(state, checkpoints.key, second.id)).toEqual(["a.txt"]);
  });

  test("drops a saved file once it is ignored, and a saved folder once it is a repository", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a", "secret.env": "token", "inner/b.txt": "b" });
    const checkpoints = await openFolderCheckpoints(state, { path: folder });
    const first = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, first.id)).toEqual([
      "a.txt",
      "inner/b.txt",
      "secret.env",
    ]);

    await write(folder, { ".gitignore": "*.env\n" });
    await writeGitRepository(join(folder, "inner"));
    const second = await checkpoints.take("CONV-1");
    expect(second.leftOut.nestedRepositories).toEqual(["inner"]);
    expect(await filesIn(state, checkpoints.key, second.id)).toEqual([".gitignore", "a.txt"]);
  });

  test("leaves out a repository inside the folder", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a", "inner/b.txt": "b" });
    await writeGitRepository(join(folder, "inner"));
    const checkpoints = await openFolderCheckpoints(state, { path: folder });

    const checkpoint = await checkpoints.take("CONV-1");
    expect(checkpoint.leftOut.nestedRepositories).toEqual(["inner"]);
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual(["a.txt"]);
  });

  test("leaves out the Chats state folder when the folder holds it", async () => {
    const { folder } = await places();
    await write(folder, { "a.txt": "a" });
    const state = join(folder, ".local", "state", "nido", "chats", "home-key");
    const checkpoints = await openFolderCheckpoints(state, { path: folder });

    const checkpoint = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual(["a.txt"]);
  });

  test("works with a state folder given as a relative path", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a" });
    const checkpoints = await openFolderCheckpoints(relative(process.cwd(), state), {
      path: folder,
    });

    const checkpoint = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual(["a.txt"]);
  });

  test("refuses a file as the folder, a conversation ID with a path in it, and a bad ID", async () => {
    const { state, folder } = await places();
    await write(folder, { "a.txt": "a" });
    await expect(openFolderCheckpoints(state, { path: join(folder, "a.txt") })).rejects.toThrow(
      "not a folder",
    );
    const checkpoints = await openFolderCheckpoints(state, { path: folder });
    await expect(checkpoints.take("../CONV-1")).rejects.toThrow("conversation ID");
    expect(await checkpoints.check("HEAD")).toEqual({
      usable: false,
      reason: "Not a checkpoint ID.",
    });
  });
});

describe("checkpoints in a Git repository", () => {
  test("never changes the repository's .git, borrows its objects and keeps its ignore rules", async () => {
    const { state, folder: repository } = await places();
    await writeGitRepository(repository);
    await write(repository, {
      ".gitignore": "*.log\n",
      ".git/info/exclude": "secret.txt\n",
      "app/kept.txt": "kept in the repository",
      "app/[x].md": "not ignored",
      "app/[x].log": "ignored by a rule above the folder",
      "app/secret.txt": "ignored by the repository's info/exclude",
      "app/.gitignore": "dist/\n",
      "app/dist/out.js": "ignored by the folder's own rule",
    });
    const kept = (await runGit(["hash-object", "-w", "app/kept.txt"], { directory: repository }))
      .toString("utf8")
      .trim();
    const before = await snapshot(join(repository, ".git"));

    // The chat works in a folder below the repository's top.
    const checkpoints = await openFolderCheckpoints(state, { path: join(repository, "app") });
    const checkpoint = await checkpoints.take("CONV-1");

    expect(await snapshot(join(repository, ".git"))).toEqual(before);
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual([
      ".gitignore",
      "[x].md",
      "kept.txt",
    ]);
    const ownObjects = await readdir(
      join(gitDirOf(state, checkpoints.key), "objects", kept.slice(0, 2)),
    ).catch(() => []);
    expect(ownObjects).not.toContain(kept.slice(2));
    expect(await checkpoints.check(checkpoint.id)).toEqual({ usable: true });
  });

  test("saves a folder the repository ignores, with the folder's own rules", async () => {
    const { state, folder: repository } = await places();
    await writeGitRepository(repository);
    await write(repository, {
      ".gitignore": "scratch/\n",
      "scratch/work/a.txt": "a",
      "scratch/work/.gitignore": "*.tmp\n",
      "scratch/work/b.tmp": "ignored by the folder's own rule",
    });
    const checkpoints = await openFolderCheckpoints(state, {
      path: join(repository, "scratch", "work"),
    });

    const checkpoint = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual([".gitignore", "a.txt"]);
  });

  test("drops a saved file once the repository ignores it", async () => {
    const { state, folder: repository } = await places();
    await writeGitRepository(repository);
    await write(repository, { "app/a.txt": "a", "app/build.out": "built" });
    const checkpoints = await openFolderCheckpoints(state, { path: join(repository, "app") });
    const first = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, first.id)).toEqual(["a.txt", "build.out"]);

    // A rule above the folder, which only the repository's listing knows.
    await write(repository, { ".gitignore": "*.out\n" });
    const second = await checkpoints.take("CONV-1");
    expect(await filesIn(state, checkpoints.key, second.id)).toEqual(["a.txt"]);
  });

  test("keeps a large file the repository tracks", async () => {
    const { state, folder: repository } = await places();
    await writeGitRepository(repository);
    await sparseFile(join(repository, "tracked.bin"), checkpointLargeFileBytes + 1);
    await sparseFile(join(repository, "untracked.bin"), checkpointLargeFileBytes + 1);
    await runGit(["add", "tracked.bin"], { directory: repository });
    const checkpoints = await openFolderCheckpoints(state, { path: repository });

    const checkpoint = await checkpoints.take("CONV-1");
    expect(checkpoint.leftOut.largeFiles).toEqual(["untracked.bin"]);
    expect(await filesIn(state, checkpoints.key, checkpoint.id)).toEqual(["tracked.bin"]);
  });

  test("finds a checkpoint broken when an object it borrows is gone", async () => {
    const { state, folder: repository } = await places();
    await writeGitRepository(repository);
    await write(repository, { "a.txt": "borrowed" });
    const borrowed = (await runGit(["hash-object", "-w", "a.txt"], { directory: repository }))
      .toString("utf8")
      .trim();
    const checkpoints = await openFolderCheckpoints(state, { path: repository });
    const checkpoint = await checkpoints.take("CONV-1");

    // As when the user rewrites the repository's history and Git cleans up.
    await rm(join(repository, ".git", "objects", borrowed.slice(0, 2), borrowed.slice(2)), {
      force: true,
    });
    const check = await checkpoints.check(checkpoint.id);
    expect(check.usable).toBe(false);
    if (!check.usable) expect(check.reason).toContain(borrowed);
  });
});

describe("checkpoints in a Nest", () => {
  test("a chat on the Nest's top folder leaves its own conversation folder out", async () => {
    const { state, folder: nest } = await places();
    const conversation = "sources/conversations/nido-chats/2026/CONV-000000000000000000000001";
    await write(nest, {
      ".nido/catalog.json": "{}",
      "notes.md": "notes",
      "sources/articles/kept.md": "kept",
      [`${conversation}/transcript.md`]: "# Chat",
      [`${conversation}/branches/turn-1.md`]: "replaced text",
      [`${conversation}/attachments/a.png`]: "image",
    });
    const checkpoints = await openFolderCheckpoints(state, { path: nest });

    const first = await checkpoints.take("CONV-000000000000000000000001");
    expect(await filesIn(state, checkpoints.key, first.id)).toEqual([
      "notes.md",
      "sources/articles/kept.md",
    ]);

    // The engine rewrites the transcript: that is never a change.
    await write(nest, { [`${conversation}/transcript.md`]: "# Chat\n\n## User\n\nHello" });
    expect((await checkpoints.take("CONV-000000000000000000000001")).id).toBe(first.id);
  });

  test("a renamed Nest folder keeps its checkpoints; a folder outside every Nest doesn't", async () => {
    const steps = stepTimer();
    try {
      const { state, folder: nest } = await places();
      await write(nest, { ".nido/catalog.json": "{}", "app/a.txt": "a" });
      const { id: itemId } = await steps.step("giving app an ID", () => ensureItemId(nest, "app"));
      const before = await steps.step("opening app's checkpoints", () =>
        openFolderCheckpoints(state, { path: join(nest, "app"), itemId }),
      );
      const checkpoint = await steps.step("the first checkpoint", () => before.take("CONV-1"));

      const plan = await steps.step("planning the rename", () =>
        planContentTransfer("move", nest, "app", nest, "renamed"),
      );
      const moved = await steps.step("renaming", () =>
        executeContentTransfer(plan, {
          confirmed: true,
          planId: plan.id,
          authority: "local-scripted",
        }),
      );
      expect(moved.status).toBe("complete");
      const renamed = await steps.step("finding renamed", () => findItemByPath(nest, "renamed"));
      expect(renamed.id).toBe(itemId);

      const after = await steps.step("opening renamed's checkpoints", () =>
        openFolderCheckpoints(state, {
          path: join(nest, "renamed"),
          itemId: renamed.id ?? undefined,
        }),
      );
      expect(after.key).toBe(before.key);
      expect(await steps.step("checking the checkpoint", () => after.check(checkpoint.id))).toEqual(
        { usable: true },
      );
      const again = await steps.step("the second checkpoint", () => after.take("CONV-1"));
      expect(again.id).toBe(checkpoint.id);
      const folderJson = JSON.parse(
        await readFile(join(state, "checkpoints", after.key, "folder.json"), "utf8"),
      );
      expect(folderJson.path).toBe(join(nest, "renamed"));

      const outside = await steps.step("opening the folder outside every Nest", () =>
        openFolderCheckpoints(state, { path: join(nest, "renamed") }),
      );
      expect(outside.key).not.toBe(after.key);
    } finally {
      steps.end();
    }
  });
});
