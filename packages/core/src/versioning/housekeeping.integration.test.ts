import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GitRunner } from "../git/git-runner.js";
import { createId } from "../utils/id.js";
import { HISTORY_BRANCH, openHistory, withHistoryLock } from "./history-store.js";
import { measureHistories, tidyHistories } from "./housekeeping.js";
import {
  checkHistory,
  createTestHome,
  gitText,
  permissionsUnder,
  rejection,
  removeFolder,
  tempFolder,
  testDevice,
  withUmask,
} from "./test-helpers.js";
import { openVersioning, type VersioningContext } from "./versioning-context.js";
import { nestHistoryPaths, type NestHistoryPaths } from "./versioning-paths.js";

// Packing starts many Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(90_000);

const VERSIONS = 50;
const IDENTITY = {
  GIT_AUTHOR_NAME: "Sample",
  GIT_AUTHOR_EMAIL: "sample@nido.invalid",
  GIT_COMMITTER_NAME: "Sample",
  GIT_COMMITTER_EMAIL: "sample@nido.invalid",
};

let root: string;
let context: VersioningContext;
let git: GitRunner;
let id: string;
let paths: NestHistoryPaths;

/** A log that grows by 20 lines per version, which compress badly on their own. */
const logOf = (version: number) =>
  Array.from({ length: version * 20 }, (_, line) =>
    createHash("sha1").update(`line ${line}`).digest("hex"),
  ).join("\n");

/** Stores versions of a growing log as unpacked objects, with one Git process. */
async function addVersions(gitDir: string): Promise<void> {
  const commits = Array.from({ length: VERSIONS }, (_, index) => {
    const log = logOf(index + 1);
    return [
      `commit ${HISTORY_BRANCH}`,
      `committer Sample <sample@nido.invalid> ${1_790_000_000 + index} +0000`,
      "data 12\nSaved changes",
      "M 100644 inline log.txt",
      `data ${log.length}\n${log}\n`,
    ].join("\n");
  });
  const args = ["-c", "fastimport.unpackLimit=100000", "fast-import", "--quiet"];
  await git.run(args, { gitDir, input: commits.join("\n") });
}

/** Every version, the newest first, with its files' tree. */
const versionsOf = async (gitDir: string) =>
  gitText(await git.run(["log", "--format=%H %T", HISTORY_BRANCH], { gitDir })).split("\n");

const readLog = async (gitDir: string, version: string) =>
  (await git.run(["cat-file", "blob", `${version}:log.txt`], { gitDir })).stdout.toString();

const hasObject = async (object: string) => {
  const run = { gitDir: paths.main.gitDir, okExitCodes: [0, 1, 128] };
  return (await git.run(["cat-file", "-e", object], run)).exitCode === 0;
};

/** Makes a file two hours old. Windows refuses that for read-only files. */
async function makeOld(file: string): Promise<void> {
  const time = new Date(Date.now() - 2 * 60 * 60_000);
  await chmod(file, 0o644);
  await utimes(file, time, time);
}

const store = async (text: string) =>
  gitText(
    await git.run(["hash-object", "-w", "--stdin"], { gitDir: paths.main.gitDir, input: text }),
  );

const objectFile = (object: string) =>
  join(paths.main.gitDir, "objects", object.slice(0, 2), object.slice(2));

beforeEach(async () => {
  root = await tempFolder("housekeeping");
  const home = await createTestHome(root);
  context = await openVersioning(home, { device: testDevice(), freeBytes: async () => null });
  ({ git } = context);
  id = createId();
  paths = nestHistoryPaths(home, id);
  for (const { gitDir } of [paths.main, paths.deviceOnly]) {
    await openHistory(git, gitDir);
    await addVersions(gitDir);
  }
});

afterEach(async () => {
  try {
    for (const { gitDir } of [paths.main, paths.deviceOnly]) await checkHistory(git, gitDir);
  } finally {
    await removeFolder(root);
  }
});

test.each(["pack", "clean"] as const)("%s makes both histories small", async (kind) => {
  const histories = [paths.main.gitDir, paths.deviceOnly.gitDir];
  const versions = await Promise.all(histories.map(versionsOf));
  const before = await measureHistories(context, id);
  expect(before.looseObjects).toBe(2 * 3 * VERSIONS);

  expect(await tidyHistories(context, id, kind)).toEqual({ status: "done" });
  const after = await measureHistories(context, id);
  expect(after).toMatchObject({ looseObjects: 0, looseBytes: 0 });
  expect(after.totalBytes).toBeLessThan(before.totalBytes / 5);

  expect(await Promise.all(histories.map(versionsOf))).toEqual(versions);
  for (const gitDir of histories) {
    for (const age of [0, 25, VERSIONS - 1]) {
      expect(await readLog(gitDir, `${HISTORY_BRANCH}~${age}`)).toBe(logOf(VERSIONS - age));
    }
  }
});

test("cleaning removes leftovers, also after they were packed with newer versions", async () => {
  const { gitDir } = paths.main;
  const packs = join(gitDir, "objects", "pack");
  const packed = await store("packed");
  for (let round = 0; round < 3; round += 1) {
    await store(`round ${round}`);
    await tidyHistories(context, id, "pack");
  }
  expect(existsSync(objectFile(packed))).toBe(false);
  expect(await hasObject(packed)).toBe(true);
  const loose = await store("loose");
  const unfinished = ["tmp_pack_a", ".tmp-1-pack-a.pack"];
  for (const name of unfinished) await writeFile(join(packs, name), "half");

  await tidyHistories(context, id, "clean");
  expect(await Promise.all([packed, loose].map(hasObject))).toEqual([false, false]);
  const names = await readdir(packs);
  for (const name of unfinished) expect(names).not.toContain(name);
});

test("a save that begins while a killed monitor's cleanup goes on loses nothing", async () => {
  const [reused, old] = [await store("reused"), await store("old")];
  for (const object of [reused, old]) await makeOld(objectFile(object));
  let created = "";
  const saving: GitRunner = {
    program: git.program,
    run: async (args, options) => {
      if (args[0] === "prune") {
        created = await store("created");
        await store("reused");
        // Git compares whole seconds, and a new monitor needs longer than one to start.
        const later = new Date(Date.now() + 2000);
        for (const object of [created, reused]) {
          const { mtimeMs } = await stat(objectFile(object));
          expect(mtimeMs).toBeGreaterThan(Date.now() - 60 * 60_000);
          await utimes(objectFile(object), later, later);
        }
      }
      return git.run(args, options);
    },
  };
  await tidyHistories({ ...context, git: saving }, id, "clean");
  expect(await Promise.all([created, reused, old].map(hasObject))).toEqual([true, true, false]);
});

test("cleaning keeps versions that the branch no longer leads to", async () => {
  const { gitDir } = paths.main;
  const versions = await versionsOf(gitDir);
  const [newest = ""] = versions[0]?.split(" ") ?? [];
  // As if the branch was lost, and the next save began again.
  const tree = gitText(await git.run(["mktree"], { gitDir, input: "" }));
  const first = gitText(
    await git.run(["commit-tree", tree], { gitDir, input: "Saved changes", env: IDENTITY }),
  );
  await git.run(["update-ref", HISTORY_BRANCH, first], { gitDir });
  for (let run = 0; run < 2; run += 1) await tidyHistories(context, id, "clean");
  const kept = gitText(await git.run(["log", "--format=%H %T", newest], { gitDir }));
  expect(kept.split("\n")).toEqual(versions);
  expect(await readLog(gitDir, newest)).toBe(logOf(VERSIONS));
});

test("a canceled run leaves every version and no unfinished pack", async () => {
  const { gitDir } = paths.main;
  const versions = await versionsOf(gitDir);
  const unfinished = join(gitDir, "objects", "pack", ".tmp-1-pack-a.pack");
  const cancel = new AbortController();
  const canceling: GitRunner = {
    program: git.program,
    run: async (args, options) => {
      if (!args.includes("repack")) return git.run(args, options);
      await writeFile(unfinished, "half");
      const packing = git.run(args, options);
      cancel.abort(new Error("canceled"));
      return packing;
    },
  };
  const run = tidyHistories({ ...context, git: canceling }, id, "pack", cancel.signal);
  expect(await rejection(run)).toMatchObject({ message: "canceled" });
  expect(existsSync(unfinished)).toBe(false);
  expect(await versionsOf(gitDir)).toEqual(versions);
  // The lock is free again.
  // Windows can take a moment to remove the lock file. A lock that is kept would never be free.
  await withHistoryLock(paths.lock, { timeoutMs: 5000 }, async () => undefined);
  expect(await tidyHistories(context, id, "pack")).toEqual({ status: "done" });
});

test("packs nothing without room for the new objects", async () => {
  const before = await measureHistories(context, id);
  const full = { ...context, freeBytes: async () => 1000 };
  const result = await tidyHistories(full, id, "clean");
  const neededBytes = before.totalBytes / 2;
  expect(result).toEqual({ status: "no-room", neededBytes, freeBytes: 1000, packed: false });
  expect(await measureHistories(context, id)).toEqual(before);
});

test("without room for a second copy, new objects are still packed", async () => {
  await tidyHistories(context, id, "pack");
  const { totalBytes } = await measureHistories(context, id);
  await store("new");
  const freeBytes = Math.floor(totalBytes / 4);
  const nearlyFull = { ...context, freeBytes: async () => freeBytes };
  expect(await tidyHistories(nearlyFull, id, "clean")).toMatchObject({
    status: "no-room",
    packed: true,
  });
  expect(await measureHistories(context, id)).toMatchObject({ looseObjects: 0 });
  await store("newer");
  expect(await tidyHistories(nearlyFull, id, "pack")).toEqual({ status: "done" });
});

test("versions can be read while it packs", async () => {
  const { gitDir } = paths.main;
  let isPacking = true;
  const packing = tidyHistories(context, id, "clean").finally(() => {
    isPacking = false;
  });
  let reads = 0;
  while (isPacking || reads === 0) {
    const age = reads % VERSIONS;
    expect(await readLog(gitDir, `${HISTORY_BRANCH}~${age}`)).toBe(logOf(VERSIONS - age));
    reads += 1;
  }
  expect(await packing).toEqual({ status: "done" });
});

test.skipIf(process.platform === "win32").each([0o002, 0o077])(
  "other accounts can read packs and never write them, with umask %o",
  async (umask) => {
    const { gitDir } = paths.main;
    for (const kind of ["pack", "clean"] as const) {
      await store(kind);
      await withUmask(umask, () => tidyHistories(context, id, kind));
      for (const [path, mode] of await permissionsUnder(gitDir)) {
        const readable = (await stat(path)).isDirectory() ? 0o755 : 0o444;
        expect([path, mode & readable, mode & 0o022]).toEqual([path, readable, 0]);
      }
    }
    // The folder around the histories is still closed.
    expect((await stat(join(gitDir, ".."))).mode & 0o777).toBe(0o700);
  },
);
