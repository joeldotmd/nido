import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import {
  HISTORY_ATTRIBUTES,
  HISTORY_BRANCH,
  openHistory,
  openHistoryForReading,
  removeGitLocks,
  withHistoryLock,
} from "./history-store.js";
import {
  checkHistory,
  gitText,
  permissionsUnder,
  rejection,
  removeFolder,
  tempFolder,
  testGitProgram,
  testGitRunner,
  withUmask,
} from "./test-helpers.js";

const NOW = new Date("2026-11-10T09:30:00.000Z");
const GIT_LOCKS = ["refs/heads/main.lock", "HEAD.lock", "packed-refs.lock"];

let root: string;
let nests: string;
let gitDir: string;
let setAside: string;
let git: GitRunner;

beforeEach(async () => {
  root = await tempFolder("history-store");
  nests = join(root, "nests");
  await mkdir(nests);
  gitDir = join(nests, "a.git");
  setAside = `${gitDir}.damaged-20261110T093000Z`;
  git = await testGitRunner();
});

afterEach(() => removeFolder(root));

describe("openHistory", () => {
  test("creates a bare history on the main branch, without hooks and with its attributes", async () => {
    expect(await openHistory(git, gitDir)).toEqual({ status: "created", setAside: null });
    expect(gitText(await git.run(["rev-parse", "--is-bare-repository"], { gitDir }))).toBe("true");
    expect(gitText(await git.run(["symbolic-ref", "HEAD"], { gitDir }))).toBe("refs/heads/main");
    expect(existsSync(join(gitDir, "hooks"))).toBe(false);
    const attributes = await readFile(join(gitDir, "info", "attributes"), "utf8");
    expect(attributes).toBe(HISTORY_ATTRIBUTES);
    expect(await readdir(nests)).toEqual(["a.git"]);
    await checkHistory(git, gitDir);
  });

  test("names objects with SHA-1 even when Git's own default is SHA-256", async () => {
    const program = { ...(await testGitProgram()), env: { GIT_DEFAULT_HASH: "sha256" } };
    await openHistory(createGitRunner({ program }), gitDir);
    const format = await git.run(["rev-parse", "--show-object-format"], { gitDir });
    expect(gitText(format)).toBe("sha1");
  });

  test("opens an existing history and gives it its attributes back", async () => {
    await openHistory(git, gitDir);
    await writeFile(join(gitDir, "info", "attributes"), "* filter=lfs\n");
    expect(await openHistory(git, gitDir)).toEqual({ status: "opened", setAside: null });
    const attributes = await readFile(join(gitDir, "info", "attributes"), "utf8");
    expect(attributes).toBe(HISTORY_ATTRIBUTES);
  });

  test("starts over from what a crash left while creating a history", async () => {
    await mkdir(join(`${gitDir}.new`, "history.git"), { recursive: true });
    expect(await openHistory(git, gitDir)).toEqual({ status: "created", setAside: null });
    expect(await readdir(nests)).toEqual(["a.git"]);
  });

  test("sets a folder aside that isn't a history, and never deletes it", async () => {
    await mkdir(gitDir);
    await writeFile(join(gitDir, "leftover"), "x");
    expect(await openHistory(git, gitDir, NOW)).toEqual({ status: "created", setAside });
    expect(await readdir(setAside)).toEqual(["leftover"]);
    await checkHistory(git, gitDir);
  });

  test("sets a plain file aside before it looks for leftover locks", async () => {
    await writeFile(gitDir, "not a folder");
    expect(await openHistory(git, gitDir, NOW)).toEqual({ status: "created", setAside });
    expect(await readFile(setAside, "utf8")).toBe("not a folder");
  });

  test("keeps both when two are set aside in the same second", async () => {
    await writeFile(gitDir, "first");
    await openHistory(git, gitDir, NOW);
    await rm(gitDir, { recursive: true });
    await writeFile(gitDir, "second");
    const second = await openHistory(git, gitDir, NOW);
    expect(second.setAside).toBe(`${setAside}-2`);
    expect(await readFile(setAside, "utf8")).toBe("first");
    expect(await readFile(`${setAside}-2`, "utf8")).toBe("second");
  });

  test.each(["HEAD", "config", "objects", "refs"])(
    "sets a history aside that has no %s",
    async (part) => {
      await openHistory(git, gitDir);
      await rm(join(gitDir, part), { recursive: true });
      expect(await openHistory(git, gitDir, NOW)).toEqual({ status: "created", setAside });
      expect(existsSync(join(setAside, "info"))).toBe(true);
    },
  );

  test("reports a history Git can't open for another reason, and leaves it there", async () => {
    await openHistory(git, gitDir);
    await writeFile(join(gitDir, "config"), "not a config file\n");
    const error = await rejection(openHistory(git, gitDir));
    expect(error).toMatchObject({ code: "history-damaged", path: gitDir });
    expect(await readdir(nests)).toEqual(["a.git"]);
  });

  test.skipIf(!canLockFolders)("leaves a history there that it isn't allowed to read", async () => {
    await openHistory(git, gitDir);
    const objects = join(gitDir, "objects");
    await chmod(objects, 0o000);
    try {
      const error = await rejection(openHistory(git, gitDir));
      expect(error).toMatchObject({ code: "read-denied", path: nests });
    } finally {
      await chmod(objects, 0o755);
    }
    expect(await readdir(nests)).toEqual(["a.git"]);
    expect(await openHistory(git, gitDir)).toMatchObject({ status: "opened" });
  });

  test.skipIf(!canLockFolders)(
    "names the folder when it can't create a history there",
    async () => {
      await chmod(nests, 0o555);
      try {
        const error = await rejection(openHistory(git, gitDir));
        expect(error).toMatchObject({ code: "write-denied", path: nests });
      } finally {
        await chmod(nests, 0o755);
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "closes a history again that other accounts could write in",
    async () => {
      await openHistory(git, gitDir);
      const parts = [gitDir, join(gitDir, "info")];
      const files = [join(gitDir, "config"), join(gitDir, "info", "attributes")];
      for (const path of [...parts, ...files]) await chmod(path, 0o777);
      await openHistory(git, gitDir);
      for (const path of parts) expect((await stat(path)).mode & 0o777).toBe(0o755);
      for (const path of files) expect((await stat(path)).mode & 0o777).toBe(0o644);
    },
  );

  test.skipIf(process.platform === "win32").each([0o022, 0o002, 0o077])(
    "lets others read but not write a new history with umask %o",
    async (umask) => {
      await withUmask(umask, () => openHistory(git, gitDir));
      for (const [path, mode] of await permissionsUnder(gitDir)) {
        expect([path, mode]).toEqual([path, (await stat(path)).isDirectory() ? 0o755 : 0o644]);
      }
    },
  );
});

describe("the newest version", () => {
  let ids: Record<"commit" | "tree" | "folder", string>;

  // Nest the file so the tests can damage the root tree and a subtree independently.
  beforeEach(async () => {
    await openHistory(git, gitDir);
    const make = async (args: string[], input: string) =>
      gitText(await git.run(args, { gitDir, input }));
    const blob = await make(["hash-object", "-w", "--stdin"], "text\n");
    const folder = await make(["mktree"], `100644 blob ${blob}\tnote.md\n`);
    const tree = await make(["mktree"], `040000 tree ${folder}\tnotes\n`);
    const env = {
      GIT_AUTHOR_NAME: "Sample",
      GIT_AUTHOR_EMAIL: "sample@nido.invalid",
      GIT_COMMITTER_NAME: "Sample",
      GIT_COMMITTER_EMAIL: "sample@nido.invalid",
    };
    const commit = gitText(
      await git.run(["commit-tree", tree], { gitDir, input: "Saved changes\n", env }),
    );
    await git.run(["update-ref", HISTORY_BRANCH, commit], { gitDir });
    ids = { commit, tree, folder };
  });

  const objectFile = (id: string) => join(gitDir, "objects", id.slice(0, 2), id.slice(2));

  async function expectDamaged(): Promise<void> {
    for (const open of [openHistory, openHistoryForReading]) {
      const error = await rejection(open(git, gitDir));
      expect(error).toMatchObject({ code: "history-damaged", path: gitDir });
    }
    expect(await readdir(nests)).toEqual(["a.git"]);
  }

  test("can be read in a history that opens", async () => {
    expect(await openHistory(git, gitDir)).toEqual({ status: "opened", setAside: null });
    expect(await openHistoryForReading(git, gitDir)).toBe("opened");
  });

  test.each(["commit", "tree", "folder"] as const)(
    "makes the history damaged when its %s is empty or gone",
    async (part) => {
      const file = objectFile(ids[part]);
      await chmod(file, 0o644);
      await writeFile(file, "");
      await expectDamaged();
      await rm(file);
      await expectDamaged();
    },
  );

  test("makes the history damaged when the branch is empty", async () => {
    await writeFile(join(gitDir, HISTORY_BRANCH), "");
    await expectDamaged();
  });

  test.skipIf(!canLockFolders)("isn't damaged when Nido may not read it", async () => {
    await chmod(objectFile(ids.commit), 0o000);
    const error = await rejection(openHistory(git, gitDir));
    expect(error).toMatchObject({ code: "read-denied" });
  });
});

test("a new history is on the disk before it's in place", async () => {
  const file = spyOn(nodeFileSystem, "syncFile");
  const folder = spyOn(nodeFileSystem, "syncFolder");
  try {
    await openHistory(git, gitDir);
    const staged = join(`${gitDir}.new`, "history.git");
    expect(file.mock.calls.map(([path]) => path)).toEqual([
      join(staged, "HEAD"),
      join(staged, "config"),
    ]);
    expect(folder.mock.calls.map(([path]) => path)).toEqual([join(staged, "refs"), staged, nests]);
  } finally {
    file.mockRestore();
    folder.mockRestore();
  }
});

describe("leftover Git locks", () => {
  async function leaveLocks(ageMinutes: number): Promise<string[]> {
    const locks = GIT_LOCKS.map((name) => join(gitDir, name));
    const time = new Date(Date.now() - ageMinutes * 60_000);
    for (const lock of locks) {
      await writeFile(lock, "");
      await utimes(lock, time, time);
    }
    return locks;
  }

  beforeEach(async () => {
    await openHistory(git, gitDir);
    await mkdir(join(gitDir, "refs", "heads"), { recursive: true });
  });

  test("are removed on opening once they're older than 15 minutes", async () => {
    const locks = await leaveLocks(16);
    await openHistory(git, gitDir);
    for (const lock of locks) expect(existsSync(lock)).toBe(false);
  });

  test("count as in use until then", async () => {
    const [first] = await leaveLocks(14);
    const error = await rejection(openHistory(git, gitDir));
    expect(error).toMatchObject({ code: "save-busy", path: first });
    expect(existsSync(first ?? "")).toBe(true);
  });

  test("can be removed at once, also where there's no history", async () => {
    const locks = await leaveLocks(0);
    await removeGitLocks(gitDir);
    for (const lock of locks) expect(existsSync(lock)).toBe(false);
    await removeGitLocks(join(nests, "none.git"));
    await writeFile(join(nests, "file.git"), "");
    await removeGitLocks(join(nests, "file.git"));
  });
});

describe("openHistoryForReading", () => {
  test("opens a history and reports a missing one, without writing", async () => {
    expect(await openHistoryForReading(git, gitDir)).toBe("absent");
    expect(await readdir(nests)).toEqual([]);
    await openHistory(git, gitDir);
    await rm(join(gitDir, "info"), { recursive: true });
    const list = async () => (await readdir(gitDir, { recursive: true })).sort();
    const before = await list();
    expect(await openHistoryForReading(git, gitDir)).toBe("opened");
    expect(await list()).toEqual(before);
  });

  test("reports a damaged history and leaves it there", async () => {
    await writeFile(gitDir, "not a folder");
    const error = await rejection(openHistoryForReading(git, gitDir));
    expect(error).toMatchObject({ code: "history-damaged", path: gitDir });
    expect(await readdir(nests)).toEqual(["a.git"]);
  });
});

describe("withHistoryLock", () => {
  let lock: { lockFile: string; stateDir: string };

  beforeEach(() => {
    const stateDir = join(nests, "a");
    lock = { lockFile: join(stateDir, "history.lock"), stateDir };
  });

  test("makes the state folder and lets go when the work ends or fails", async () => {
    expect(await withHistoryLock(lock, {}, async () => readdir(lock.stateDir))).toEqual([
      "history.lock",
    ]);
    const failed = withHistoryLock(lock, {}, () => Promise.reject(new Error("stopped")));
    expect(await rejection(failed)).toMatchObject({ message: "stopped" });
    expect(await readdir(lock.stateDir)).toEqual([]);
  });

  test("waits for another process that holds it", async () => {
    const store = pathToFileURL(join(import.meta.dir, "history-store.ts")).href;
    const script = `
      const { withHistoryLock } = await import(${JSON.stringify(store)});
      await withHistoryLock(${JSON.stringify(lock)}, {}, async () => {
        console.log("held");
        await new Response(Bun.stdin.stream()).text();
      });`;
    const other = Bun.spawn([process.execPath, "-e", script], { stdin: "pipe", stdout: "pipe" });
    try {
      const { value } = await other.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toBe("held\n");
      const busy = await rejection(withHistoryLock(lock, { timeoutMs: 80 }, async () => "ran"));
      expect(busy).toMatchObject({ code: "save-busy", path: lock.lockFile });

      const waiting = withHistoryLock(lock, { timeoutMs: 20_000 }, async () => "ran");
      await other.stdin.end();
      expect(await waiting).toBe("ran");
    } finally {
      other.kill();
      await other.exited;
    }
  }, 30_000);

  test("takes over from a process that stopped", async () => {
    await mkdir(lock.stateDir);
    const stopped = Bun.spawn([process.execPath, "-e", ""]);
    await stopped.exited;
    const left = { token: "left", pid: stopped.pid, startedAt: NOW.toISOString() };
    await writeFile(lock.lockFile, JSON.stringify(left));
    expect(await withHistoryLock(lock, { timeoutMs: 5000 }, async () => "ran")).toBe("ran");
  });

  test("counts a lock it can't read as held, however old", async () => {
    await mkdir(lock.stateDir);
    await writeFile(lock.lockFile, "not a lock");
    await utimes(lock.lockFile, NOW, new Date(0));
    const error = await rejection(withHistoryLock(lock, { timeoutMs: 80 }, async () => "ran"));
    expect(error).toMatchObject({ code: "save-busy" });
    expect(await readFile(lock.lockFile, "utf8")).toBe("not a lock");
  });

  test("stops waiting when the caller cancels", async () => {
    const reason = new Error("cancelled");
    await withHistoryLock(lock, {}, async () => {
      const signal = AbortSignal.abort(reason);
      expect(await rejection(withHistoryLock(lock, { signal }, async () => "ran"))).toBe(reason);
    });
  });

  test.skipIf(!canLockFolders)("names the folder when it can't make the lock there", async () => {
    await chmod(nests, 0o555);
    try {
      const error = await rejection(withHistoryLock(lock, {}, async () => "ran"));
      expect(error).toMatchObject({ code: "write-denied", path: nests });
    } finally {
      await chmod(nests, 0o755);
    }
  });
});
