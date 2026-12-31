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
      "data 12\nSave changes",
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

/** Gives a file an older time. Windows refuses that for read-only files. */
async function makeOld(file: string, days = 21): Promise<void> {
  const time = new Date(Date.now() - days * 24 * 60 * 60_000);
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

test("cleaning removes old leftovers, packed or not, and keeps new ones", async () => {
  const { gitDir } = paths.main;
  const packs = join(gitDir, "objects", "pack");
  const [old, packed, recent] = [await store("old"), await store("packed"), await store("new")];
  await makeOld(objectFile(old));
  const args = ["pack-objects", "-q", join(packs, "pack")];
  const pack = gitText(await git.run(args, { gitDir, input: `${packed}\n` }));
  await git.run(["prune-packed"], { gitDir });
  await makeOld(join(packs, `pack-${pack}.pack`));
  const unfinished = (age: string) => [`tmp_pack_${age}`, `.tmp-1-pack-${age}.pack`];
  for (const name of [...unfinished("old"), ...unfinished("new")]) {
    await writeFile(join(packs, name), "half");
  }
  for (const name of unfinished("old")) await makeOld(join(packs, name));

  await tidyHistories(context, id, "clean");
  expect(await Promise.all([old, packed, recent].map(hasObject))).toEqual([false, false, true]);
  const names = await readdir(packs);
  for (const name of unfinished("old")) expect(names).not.toContain(name);
  for (const name of unfinished("new")) expect(names).toContain(name);
});

test("cleaning keeps versions that the branch no longer leads to", async () => {
  const { gitDir } = paths.main;
  const versions = await versionsOf(gitDir);
  const [newest = ""] = versions[0]?.split(" ") ?? [];
  // As if the branch was lost, and the next save began again.
  const tree = gitText(await git.run(["mktree"], { gitDir, input: "" }));
  const first = gitText(
    await git.run(["commit-tree", tree], { gitDir, input: "Save changes", env: IDENTITY }),
  );
  await git.run(["update-ref", HISTORY_BRANCH, first], { gitDir });
  for (const name of await readdir(join(gitDir, "objects"))) {
    if (!/^[0-9a-f]{2}$/.test(name)) continue;
    const folder = join(gitDir, "objects", name);
    for (const file of await readdir(folder)) await makeOld(join(folder, file));
  }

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
  await withHistoryLock(paths.lock, { timeoutMs: 0 }, async () => undefined);
  expect(await tidyHistories(context, id, "pack")).toEqual({ status: "done" });
});

test("packs nothing without room for a second copy", async () => {
  const before = await measureHistories(context, id);
  const full = { ...context, freeBytes: async () => 1000 };
  const result = await tidyHistories(full, id, "pack");
  expect(result).toEqual({
    status: "no-room",
    neededBytes: before.totalBytes / 2,
    freeBytes: 1000,
  });
  expect(await measureHistories(context, id)).toEqual(before);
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
