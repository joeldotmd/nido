import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createNidoPageDocument } from "../content/page-metadata.js";
import type { GitRunner } from "../git/git-runner.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { HISTORY_BRANCH, withHistoryLock } from "./history-store.js";
import { tidyHistories } from "./housekeeping.js";
import { repairLookups } from "./lookup-file.js";
import type { SavedFile } from "./read/saved-version.js";
import { readNestVersions } from "./read/version-lookup.js";
import { saveNestHistory, type SaveNestInput } from "./save-nest.js";
import {
  createTestHome,
  createTestNest,
  gitText,
  rejection,
  removeFolder,
  tempFolder,
  testDevice,
  writeTestFile,
} from "./test-helpers.js";
import { openVersioning, type VersioningContext } from "./versioning-context.js";
import { nestHistoryPaths, type NestHistoryPaths } from "./versioning-paths.js";

// Each save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(120_000);

let root: string;
let home: string;
let nest: { root: string; id: string };
let context: VersioningContext;
let paths: NestHistoryPaths;
let minute: number;

beforeEach(async () => {
  root = await tempFolder("lookup");
  home = await createTestHome(root);
  minute = 0;
  context = await openVersioning(home, {
    device: testDevice(),
    now: () => new Date(Date.UTC(2026, 10, 10, 9, minute)),
    freeBytes: async () => null,
  });
  nest = await createTestNest(home, "Personal");
  paths = nestHistoryPaths(home, nest.id);
});

afterEach(() => removeFolder(root));

const write = (path: string, content: string) => writeTestFile(nest.root, path, content);
const page = (id: string, text: string) => createNidoPageDocument(id, `\n${text}\n`);
const writeRecord = (id: string, kind: string, path: string) =>
  write(
    `.nido/content/${id}.json`,
    JSON.stringify({ schema: "nido.item-identity.v1", id, kind, path, status: "active" }),
  );

async function move(from: string, to: string): Promise<void> {
  const target = join(nest.root, ...to.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await rename(join(nest.root, ...from.split("/")), target);
}

/** Saves the whole Nest a minute after the last save, and gives the main version's ID. */
async function save(input: Partial<SaveNestInput> = {}, git = context.git): Promise<string> {
  minute += 1;
  const result = await saveNestHistory(
    { ...context, git },
    { nestRoot: nest.root, reason: "manual", ...input },
  );
  if (result.status !== "done" || result.main.status !== "saved") {
    throw new Error(`Nothing was saved: ${result.status}`);
  }
  return result.main.version;
}

const versions = (git = context.git) => readNestVersions({ homePath: home, git }, nest.id);
const lookup = () => readFile(paths.main.lookupFile, "utf8");
const git = async (args: string[], input = "") =>
  gitText(await context.git.run(args, { gitDir: paths.main.gitDir, input, env: IDENTITY }));

const IDENTITY = {
  GIT_AUTHOR_NAME: "Sample",
  GIT_AUTHOR_EMAIL: "sample@nido.invalid",
  GIT_COMMITTER_NAME: "Sample",
  GIT_COMMITTER_EMAIL: "sample@nido.invalid",
};

/** The files outside `.nido/` that the newest version changed. */
async function newestFiles(): Promise<Partial<SavedFile>[]> {
  const { main } = await versions();
  return (main.at(-1)?.files ?? [])
    .filter(({ path }) => !path.startsWith(".nido/"))
    .map(({ object: _object, size: _size, ...file }) => file);
}

/** Counts how many versions a reader takes from Git. */
function countingReads(): { git: GitRunner; count: () => number } {
  let reads = 0;
  const run: GitRunner["run"] = (args, options) => {
    if (args[0] === "diff-tree") reads += String(options?.input).trim().split("\n").length;
    return context.git.run(args, options);
  };
  return { git: { program: context.git.program, run }, count: () => reads };
}

/** Builds the main lookup file from nothing. */
async function rebuild(): Promise<string> {
  await rm(paths.main.lookupFile);
  await repairLookups(context, nest.id);
  return lookup();
}

test("a file built again equals the one that saves wrote line by line", async () => {
  const [plan, photo, folder] = [createId(), createId(), createId()];
  await write("Plan.md", page(plan, "One"));
  await write("photo.png", "pixels");
  await write("Trips/list.txt", "Oslo");
  await save();
  await move("Plan.md", "Work/Plan.md");
  await writeRecord(photo, "file", "photo.png");
  await save();
  expect(await newestFiles()).toEqual([
    { path: "Work/Plan.md", what: "changed", id: plan, from: "Plan.md" },
  ]);

  // Moved a second time, renamed and rewritten, so only the ID can tell.
  await move("Work/Plan.md", "Archive/Old plan.md");
  await write("Archive/Old plan.md", page(plan, "Something else entirely. ".repeat(40)));
  await move("photo.png", "Trips/photo.png");
  await writeRecord(photo, "file", "Trips/photo.png");
  await writeRecord(folder, "container", "Trips");
  await save();
  expect(await newestFiles()).toEqual([
    { path: "Archive/Old plan.md", what: "changed", id: plan, from: "Work/Plan.md" },
    { path: "Trips/photo.png", what: "changed", id: photo, from: "photo.png" },
  ]);

  await move("Trips", "Journeys");
  await writeRecord(folder, "container", "Journeys");
  await writeRecord(photo, "file", "Journeys/photo.png");
  await rm(join(nest.root, "Archive", "Old plan.md"));
  await save({ note: "Cleaned up", client: "cli" });
  const { main } = await versions();
  expect(main.at(-1)).toMatchObject({
    name: "Saved changes",
    reason: "manual",
    client: "cli",
    note: "Cleaned up",
    deviceName: "studio",
    time: "2026-11-10T09:04:00.000Z",
  });
  expect(await newestFiles()).toEqual([
    { path: "Archive/Old plan.md", what: "deleted", id: plan },
    { path: "Journeys/list.txt", what: "changed", from: "Trips/list.txt" },
    { path: "Journeys/photo.png", what: "changed", id: photo, from: "Trips/photo.png" },
  ]);
  const records = main.at(-1)?.files.flatMap(({ record }) => record ?? []);
  expect(records).toContainEqual({ id: folder, path: "Journeys", from: "Trips" });

  const written = await lookup();
  expect(written.split("\n")).toHaveLength(5);
  expect(await rebuild()).toBe(written);
});

test("files that a rule leaves out aren't told as deleted", async () => {
  await write("cache/a.txt", "a");
  await write("gone.txt", "gone");
  await write("Journal/day.md", "Today");
  await save();
  const useSettings = (versionHistory: unknown) =>
    write(
      ".nido/nest.json",
      JSON.stringify({
        version: 1,
        id: nest.id,
        displayName: "Personal",
        purpose: "personal",
        versionHistory,
      }),
    );
  await useSettings({ excludePatterns: ["cache"], deviceOnlyFolders: ["Journal"] });
  await rm(join(nest.root, "gone.txt"));
  await save();
  expect(await newestFiles()).toEqual([
    { path: "Journal/day.md", what: "deleted", left: "moved-to-device-only" },
    { path: "cache/a.txt", what: "deleted", left: "excluded-pattern" },
    { path: "gone.txt", what: "deleted" },
  ]);
  // The main history itself doesn't name what's private now.
  expect(await lookup()).not.toContain("moved-to-device-only");
  const { main, "device-only": deviceOnly } = await versions();
  expect(deviceOnly).toHaveLength(1);
  expect(deviceOnly[0]?.save).toBe(main.at(-1)?.save);
  expect(deviceOnly[0]?.files.map(({ path }) => path)).toContain("Journal/day.md");
});

describe("a lookup file that can't be used as it is", () => {
  beforeEach(async () => {
    for (const text of ["one", "two", "three"]) {
      await write("a.txt", text);
      await save();
    }
  });

  test("readers take what's missing from Git and write nothing", async () => {
    const written = await lookup();
    const expected = await versions();
    const lines = written.split("\n");
    const cases: [string, string | null, number][] = [
      ["complete", written, 0],
      ["missing", null, 3],
      ["behind", `${lines[0]}\n`, 2],
      ["cut short", written.slice(0, -20), 1],
      ["damaged", `${lines[0]}\n{}\n${lines[2]}\n`, 3],
      ["without a line in the middle", `${lines[0]}\n${lines[2]}\n`, 3],
      ["from a newer Nido", written.replaceAll('{"v":1,', '{"v":2,'), 3],
    ];
    for (const [name, text, reads] of cases) {
      if (text === null) await rm(paths.main.lookupFile);
      else await writeFile(paths.main.lookupFile, text);
      const counting = countingReads();
      expect([name, await versions(counting.git)]).toEqual([name, expected]);
      expect([name, counting.count()]).toEqual([name, reads]);
      expect(existsSync(paths.main.lookupFile)).toBe(text !== null);
      if (text !== null) expect(await lookup()).toBe(text);

      await repairLookups(context, nest.id);
      expect([name, await lookup()]).toEqual([name, written]);
    }
  });

  test("the next save adds missing lines, or starts again after a set back branch", async () => {
    const [first = ""] = (await lookup()).split("\n");
    await writeFile(paths.main.lookupFile, `${first}\n`);
    await write("a.txt", "four");
    await save();
    const { main } = await versions();
    expect(main).toHaveLength(4);
    expect(await rebuild()).toBe(main.map((one) => `${JSON.stringify(one)}\n`).join(""));

    await git(["update-ref", HISTORY_BRANCH, main[0]?.id ?? ""]);
    await write("a.txt", "five");
    const newest = await save();
    const ids = (await lookup()).split("\n").filter(Boolean);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toContain(newest);
  });

  test("a line that can't be written never fails the save", async () => {
    await rm(paths.main.lookupFile);
    await mkdir(join(paths.main.lookupFile, "in the way"), { recursive: true });
    await write("a.txt", "four");
    const result = await saveNestHistory(context, { nestRoot: nest.root, reason: "manual" });
    expect(result).toMatchObject({ main: { status: "saved" }, isLookupBehind: true });
    expect((await versions()).main).toHaveLength(4);
  });

  test("a canceled build leaves the old file, and lets go of the lock", async () => {
    const old = `${(await lookup()).split("\n")[0]}\n`;
    await writeFile(paths.main.lookupFile, old);
    const cancel = new AbortController();
    const run: GitRunner["run"] = (args, options) => {
      if (args[0] === "diff-tree") cancel.abort(new Error("canceled"));
      return context.git.run(args, options);
    };
    const canceling = { ...context, git: { program: context.git.program, run } };
    const repair = repairLookups(canceling, nest.id, cancel.signal);
    expect(await rejection(repair)).toMatchObject({ message: "canceled" });
    expect(await lookup()).toBe(old);
    expect(existsSync(`${paths.main.lookupFile}.new`)).toBe(false);
    // Windows can take a moment to remove the lock file. A lock that is kept would never be free.
    await withHistoryLock(paths.lock, { timeoutMs: 5000 }, async () => undefined);
  });

  test("versions can be read while it packs, saves and builds", async () => {
    let isBusy = true;
    const work = (async () => {
      await tidyHistories(context, nest.id, "clean");
      await write("a.txt", "four");
      await save();
      await rebuild();
    })().finally(() => {
      isBusy = false;
    });
    let reads = 0;
    while (isBusy || reads === 0) {
      const { main } = await versions();
      expect([3, 4]).toContain(main.length);
      reads += 1;
    }
    await work;
    expect((await versions()).main).toHaveLength(4);
  });

  test("a reader looks once more when Git just moved an object", async () => {
    await rm(paths.main.lookupFile);
    let isMissing = true;
    const run: GitRunner["run"] = async (args, options) => {
      const result = await context.git.run(args, options);
      if (!isMissing || !args.includes("--batch-check")) return result;
      isMissing = false;
      return { ...result, stdout: Buffer.from(`${"a".repeat(40)} missing\n`) };
    };
    expect((await versions({ program: context.git.program, run })).main).toHaveLength(3);
  });
});

test("reads a history that was joined with one Nido didn't write", async () => {
  const id = createId();
  await write("Plan.md", page(id, "One"));
  await save();
  const blob = async (text: string) => git(["hash-object", "-w", "--stdin"], text);
  const tree = async (path: string, text: string) =>
    git(["mktree"], `100644 blob ${await blob(text)}\t${path}\n`);
  const commit = (files: string, message: string, ...parents: string[]) =>
    git(["commit-tree", files, ...parents.flatMap((parent) => ["-p", parent])], message);
  // Git accepts a time that no calendar has.
  const oldest = await tree("Draft.md", page(id, "Zero"));
  const older = await git(
    ["hash-object", "-t", "commit", "-w", "--stdin"],
    `tree ${oldest}\nauthor A <a@nido.invalid> 0 +0000\ncommitter A <a@nido.invalid> 999999999999999 +0000\n\nSnapshot\n\nBy a job\n`,
  );
  const old = await commit(await tree("Plan.md", page(id, "Zero")), "", older);
  const newest = await git(["rev-parse", HISTORY_BRANCH]);
  const files = await git(["rev-parse", `${HISTORY_BRANCH}^{tree}`]);
  const joined = await commit(files, "Joined\n\nNido-Reason: import", newest, old);
  await git(["update-ref", HISTORY_BRANCH, joined]);

  const { main } = await versions();
  expect(main).toHaveLength(4);
  const byId = new Map(main.map((version) => [version.id, version]));
  expect(byId.get(older)).toMatchObject({
    name: "Snapshot",
    imported: true,
    parents: [],
    time: "9999-12-31T23:59:59.000Z",
  });
  expect(byId.get(old)).toMatchObject({
    name: "",
    imported: true,
    files: [{ path: "Plan.md", what: "changed", id, from: "Draft.md" }],
  });
  // Compared with Nido's own version, joining changed nothing.
  expect(main.at(-1)).toMatchObject({ id: joined, parents: [newest, old], files: [] });
  expect(main.at(-1)?.imported).toBeUndefined();

  await write("Plan.md", page(id, "Two"));
  await save();
  const written = await lookup();
  expect(written.split("\n")).toHaveLength(6);
  expect(await rebuild()).toBe(written);
});

test("a Nest that was never saved has no versions, and a Home without histories says so", async () => {
  expect(await versions()).toEqual({ main: [], "device-only": [] });
  await rm(join(home, ".nido", "versioning"), { recursive: true });
  expect(await rejection(versions())).toMatchObject({ code: "versions-missing" });
});

test.skipIf(!canLockFolders)("tells when this account can't open the histories", async () => {
  await write("a.txt", "one");
  await save();
  const folder = dirname(paths.main.gitDir);
  await chmod(folder, 0o000);
  try {
    expect(await rejection(versions())).toMatchObject({ code: "versions-private", path: folder });
  } finally {
    await chmod(folder, 0o700);
  }
});

test.skipIf(process.platform === "win32")("other accounts can only read the file", async () => {
  await write("a.txt", "one");
  await save();
  await write("a.txt", "two");
  await save();
  expect((await stat(paths.main.lookupFile)).mode & 0o777).toBe(0o644);
  await rebuild();
  expect((await stat(paths.main.lookupFile)).mode & 0o777).toBe(0o644);
});
