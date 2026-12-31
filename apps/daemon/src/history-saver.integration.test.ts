import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createId,
  executeContentTransfer,
  planContentTransfer,
  refreshNestCatalog,
  type RegisteredNest,
  takeNestTurn,
  undoChange,
  updateSettings,
} from "@nido/core";
import { nodeFileSystem } from "@nido/core/testing";
import {
  HISTORY_BRANCH,
  nestHistoryPaths,
  openVersioningForReading,
  readHistoryStatus,
  VersioningError,
} from "@nido/core/versioning";
import {
  saveNestHistory,
  type SaveNestInput,
  type SaveNestResult,
} from "@nido/core/versioning-write";
import { createHistorySaver, HISTORY_CHECK_MS, type HistorySaver } from "./history-saver.js";

// A save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(90_000);

const MINUTE = 60_000;
const NIDO_HISTORY = { mode: "nido" };

let base: string;
let home: string;
let nests: RegisteredNest[];
let saver: HistorySaver;
/** The saver's clock, in milliseconds. Only the tests move it. */
let time: number;
/** How far the computer's own time is off. */
let shift: number;
/** What each save was asked for. */
let saves: SaveNestInput[];
/** What each save says once it ended, in place of its own result. */
let answer: ((input: SaveNestInput) => SaveNestResult | null) | null;
/** Changes what a real save says. */
let adjust: (result: SaveNestResult) => SaveNestResult;
/** Runs before each save, and can make it wait or fail. */
let beforeSave: (input: SaveNestInput) => Promise<void> | void;
/** Runs before each refresh that a save asks for, and can make it fail. */
let beforeRefresh: () => void;

const now = () => new Date(Date.UTC(2026, 10, 10, 9) + time + shift);
const nest = (index = 0) => {
  const found = nests[index];
  if (!found) throw new Error(`There's no Nest ${index}`);
  return found;
};

function createSaver(stateFolder = join(base, "state")): HistorySaver {
  const created = createHistorySaver({
    homePath: home,
    stateFolder,
    now,
    clock: () => time,
    catchUp: async (one) => {
      beforeRefresh();
      created.noteRefresh(one.id, await refreshNestCatalog(one.rootPath));
    },
    save: async (context, input) => {
      saves.push(input);
      await beforeSave(input);
      input.signal?.throwIfAborted();
      return answer?.(input) ?? adjust(await saveNestHistory(context, input));
    },
  });
  created.setNests(nests);
  return created;
}

async function write(path: string, text: string, index = 0): Promise<void> {
  const file = join(nest(index).rootPath, ...path.split("/"));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

/** Writes a file as an editor would, and gives the signal that the watcher gives. */
async function change(path: string, text: string, index = 0): Promise<void> {
  await write(path, text, index);
  saver.noteChange(nest(index).id);
}

const useHistory = (versionHistory: unknown, index = 0) =>
  write(
    ".nido/nest.json",
    JSON.stringify({
      version: 1,
      id: nest(index).id,
      displayName: nest(index).slug,
      purpose: "personal",
      versionHistory,
    }),
    index,
  );

async function addNest(slug: string, versionHistory: unknown = NIDO_HISTORY): Promise<void> {
  const path = `nests/${slug}`;
  nests.push({ id: createId(), slug, path, rootPath: join(home, path) });
  await useHistory(versionHistory, nests.length - 1);
}

/** Moves the clock and does what's due, without waiting for saves that a test holds back. */
async function pass(ms: number): Promise<void> {
  time += ms;
  await saver.check();
}

async function passAndSave(ms: number): Promise<void> {
  await pass(ms);
  await saver.idle();
}

const git = async (index: number, args: string[]) => {
  const { git } = await openVersioningForReading(home);
  const { gitDir } = nestHistoryPaths(home, nest(index).id).main;
  return (await git.run(args, { gitDir })).stdout.toString("utf8").trim();
};

/** Why each version was saved, the oldest first. */
async function reasons(index = 0): Promise<string[]> {
  const log = await git(index, ["log", "--reverse", "--format=%B", HISTORY_BRANCH]);
  return [...log.matchAll(/^Nido-Reason: (.*)$/gmu)].map((match) => match[1] ?? "");
}

const saved = (path: string, index = 0) => git(index, ["show", `${HISTORY_BRANCH}:${path}`]);
const status = (index = 0) => readHistoryStatus(home, nest(index).id);

/** Something a test holds back until it says so. */
function gate() {
  const reached = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    open: opened.resolve,
    wait: () => {
      reached.resolve();
      return opened.promise;
    },
  };
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "nido-history-saver-")));
  home = join(base, "home");
  nests = [];
  time = 0;
  shift = 0;
  saves = [];
  answer = null;
  adjust = (result) => result;
  beforeSave = () => undefined;
  beforeRefresh = () => undefined;
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  await addNest("personal");
  await write("a.txt", "one");
  saver = createSaver();
});

afterEach(async () => {
  await saver.stop(null);
  await rm(base, { recursive: true, force: true });
});

describe("when versions are saved", () => {
  test("nothing is created while no Nest has version history on", async () => {
    await useHistory(undefined);
    await change("a.txt", "two");
    await passAndSave(20 * MINUTE);
    expect(saves).toEqual([]);
    expect(existsSync(join(home, ".nido", "versioning"))).toBe(false);
    expect(await saver.saveNow(nest().id)).toEqual({ outcome: "failed", code: "off" });
  });

  test("one version at the start, then one after the delay", async () => {
    await passAndSave(0);
    expect(await reasons()).toEqual(["startup"]);
    expect(await status()).toMatchObject({ state: "saved", pause: null, nextSaveAt: null });

    await change("a.txt", "two");
    await pass(MINUTE);
    expect(await status()).toMatchObject({
      state: "unsaved",
      unsavedSince: "2026-11-10T09:00:00.000Z",
      nextSaveAt: "2026-11-10T09:02:00.000Z",
    });
    expect(saves).toHaveLength(1);
    await passAndSave(MINUTE);
    expect(await reasons()).toEqual(["startup", "delay"]);
    expect(await saved("a.txt")).toBe("two");
    // A timed save doesn't look at the whole Nest.
    expect(saves[1]?.paths).toEqual(["a.txt", ".nido/nest.json", ".nido/content", ".nido/audit"]);
    await passAndSave(20 * MINUTE);
    expect(saves).toHaveLength(2);
  });

  test("steady typing gives one version per maximum delay", async () => {
    await passAndSave(0);
    for (let minute = 1; minute <= 20; minute += 1) {
      await change("a.txt", `minute ${minute}`);
      await passAndSave(MINUTE);
    }
    expect(await reasons()).toEqual(["startup", "max-delay", "max-delay"]);
  });

  test("a changed system time delays nothing", async () => {
    await passAndSave(0);
    await change("a.txt", "two");
    shift = -5 * 60 * MINUTE;
    await passAndSave(2 * MINUTE);
    expect(await saved("a.txt")).toBe("two");
  });

  test("changes that no version contains save nothing", async () => {
    await write(".gitignore", "build/\n");
    await passAndSave(0);
    await change("build/out.js", "ignored");
    await change("node_modules/pkg/index.js", "excluded");
    await passAndSave(2 * MINUTE);
    expect(saves).toHaveLength(1);
    expect(await status()).toMatchObject({ state: "saved", unsavedSince: null });
  });

  test("a change that only the refresh found is saved too", async () => {
    await passAndSave(0);
    await write("a.txt", "two");
    saver.noteRefresh(nest().id, await refreshNestCatalog(nest().rootPath));
    await passAndSave(2 * MINUTE);
    expect(await saved("a.txt")).toBe("two");
  });

  test("a changed rule or a cut log needs one whole save, and so does each day", async () => {
    await passAndSave(0);
    await useHistory({ ...NIDO_HISTORY, excludePatterns: ["**/*.txt"] });
    await passAndSave(HISTORY_CHECK_MS);
    await passAndSave(2 * MINUTE);
    expect(await git(0, ["ls-tree", "-r", "--name-only", HISTORY_BRANCH])).not.toContain("a.txt");

    await change("a longer name.md", "b");
    await passAndSave(2 * MINUTE);
    await writeFile(join(nest().rootPath, ".nido", "audit", "content", "events.jsonl"), "");
    await change("c.md", "c");
    await passAndSave(2 * MINUTE);
    await passAndSave(24 * 60 * MINUTE);
    expect(saves.map(({ paths, reason }) => [paths ? "limited" : "whole", reason])).toEqual([
      ["whole", "startup"],
      ["whole", "delay"],
      ["limited", "delay"],
      ["whole", "delay"],
      ["whole", "daily"],
    ]);
  });
});

describe("a stop", () => {
  const never = () => new AbortController().signal;

  test("saves the last changes, and the next start what came after", async () => {
    await passAndSave(0);
    await change("a.txt", "two");
    saver.beginStop();
    await saver.stop(never());
    expect(await reasons()).toEqual(["startup", "shutdown"]);
    expect(existsSync(join(home, ".nido", "versioning", "writer.lock"))).toBe(false);

    await write("a.txt", "while it was off");
    saver = createSaver();
    await passAndSave(0);
    expect(await saved("a.txt")).toBe("while it was off");
    // Nothing differs, so this start makes no version.
    await saver.stop(never());
    saver = createSaver();
    await passAndSave(0);
    expect(await reasons()).toEqual(["startup", "shutdown", "startup"]);
  });

  test("leaves more than 100 changed files to the next start", async () => {
    await passAndSave(0);
    for (let count = 0; count <= 100; count += 1) await change(`${count}.txt`, "x");
    saver.beginStop();
    await saver.stop(never());
    expect(await reasons()).toEqual(["startup"]);
  });

  test("cancels everything for a dev build, and keeps the last version", async () => {
    await passAndSave(0);
    await change("a.txt", "two");
    const held = gate();
    beforeSave = held.wait;
    await pass(2 * MINUTE);
    await held.reached;
    saver.beginStop();
    const stopped = saver.stop(null);
    held.open();
    await stopped;
    expect(await reasons()).toEqual(["startup"]);
    expect(existsSync(join(home, ".nido", "versioning", "writer.lock"))).toBe(false);
  });
});

describe("several saves", () => {
  test("a first version in one Nest doesn't hold up another", async () => {
    await passAndSave(0);
    await addNest("work");
    saver.setNests(nests);
    const first = gate();
    beforeSave = ({ nestRoot }) => (nestRoot === nest(1).rootPath ? first.wait() : undefined);
    await pass(HISTORY_CHECK_MS);
    await first.reached;
    const asked = saver.saveNow(nest(1).id);
    await change("a.txt", "two");
    const limited = Promise.withResolvers<void>();
    beforeSave = () => limited.resolve();
    await pass(2 * MINUTE);
    await limited.promise;
    // The request didn't interrupt the first version.
    expect(saves[1]?.signal?.aborted).toBe(false);
    first.open();
    await saver.idle();
    expect(await reasons()).toEqual(["startup", "delay"]);
    expect(await reasons(1)).toEqual(["startup"]);
    expect(await asked).toEqual({ outcome: "unchanged" });
  });

  test("a request interrupts a whole save once, then lets it finish", async () => {
    await passAndSave(0);
    await saver.stop(null);
    await write("a.txt", "two");
    saver = createSaver();
    const whole = [gate(), gate()];
    const waiting = [...whole];
    beforeSave = ({ paths }) => (paths ? undefined : waiting.shift()?.wait());
    await pass(0);
    await whole[0]?.reached;
    const first = saver.saveNow(nest().id, { client: "cli", note: "Before the trip" });
    expect(saves[1]?.signal?.aborted).toBe(true);
    whole[0]?.open();
    expect(await first).toEqual({ outcome: "saved" });
    expect(await git(0, ["log", "-1", "--format=%B", HISTORY_BRANCH])).toContain(
      "Nido-Reason: manual",
    );

    await whole[1]?.reached;
    const second = saver.saveNow(nest().id);
    expect(saves.at(-1)?.signal?.aborted).toBe(false);
    whole[1]?.open();
    expect(await second).toEqual({ outcome: "unchanged" });
    expect(saves.map(({ paths }) => (paths ? "limited" : "whole"))).toEqual([
      "whole",
      "whole",
      "limited",
      "whole",
      "limited",
    ]);
  });

  test.each<[string, () => Promise<unknown>]>([
    ["is turned off", () => useHistory({ mode: "off" })],
    ["leaves the Home", async () => saver.setNests([])],
  ])("a save finishes when its Nest %s, and then there are no more", async (_, end) => {
    await passAndSave(0);
    await change("a.txt", "two");
    const held = gate();
    beforeSave = held.wait;
    await pass(2 * MINUTE);
    await held.reached;
    await end();
    await pass(HISTORY_CHECK_MS);
    held.open();
    await saver.idle();
    expect(await saved("a.txt")).toBe("two");
    await change("a.txt", "three");
    await passAndSave(20 * MINUTE);
    expect(await saved("a.txt")).toBe("two");
  });
});

describe("when a save can't be made", () => {
  test("it's tried again later, with the same changes", async () => {
    await passAndSave(0);
    await change("a.txt", "two");
    beforeSave = () => {
      throw new VersioningError("storage-full", { path: home });
    };
    await passAndSave(2 * MINUTE);
    expect(await status()).toMatchObject({
      state: "paused",
      pause: { code: "storage-full" },
      nextSaveAt: "2026-11-10T09:03:00.000Z",
    });
    await passAndSave(MINUTE - 1);
    expect(saves).toHaveLength(2);
    await passAndSave(1);
    await passAndSave(2 * MINUTE - 1);
    expect(saves).toHaveLength(3);
    beforeSave = () => undefined;
    await passAndSave(1);
    expect(saves.slice(1).map(({ paths }) => paths?.[0])).toEqual(["a.txt", "a.txt", "a.txt"]);
    expect(await saved("a.txt")).toBe("two");
    expect(await status()).toMatchObject({ state: "saved", pause: null });
  });

  test("a failed request is answered at once, and still tried again", async () => {
    await passAndSave(0);
    beforeSave = () => {
      throw new VersioningError("storage-full", { path: home });
    };
    expect(await saver.saveNow(nest().id)).toEqual({ outcome: "failed", code: "storage-full" });
    beforeSave = () => undefined;
    await passAndSave(2 * MINUTE);
    expect(await status()).toMatchObject({ state: "saved", pause: null });
  });

  test("a damaged history's new place is told at once, and after a restart", async () => {
    await passAndSave(0);
    const { gitDir } = nestHistoryPaths(home, nest().id).main;
    await rm(join(gitDir, "HEAD"));
    await change("a.txt", "two");
    // The save at the stop needs a whole one, so nothing is saved, but the history was moved.
    saver.beginStop();
    await saver.stop(new AbortController().signal);
    const folders = await readdir(dirname(gitDir));
    const place = `nests/${folders.find((name) => name.includes(".damaged-")) ?? ""}`;
    const notices = [{ code: "history-set-aside", place }];
    expect((await status())?.notices).toEqual(notices);

    saver = createSaver();
    await passAndSave(0);
    expect(await saved("a.txt")).toBe("two");
    expect((await status())?.notices).toEqual(notices);
    await saver.stop(null);
    await rm(join(home, ".nido", "versioning", place), { recursive: true });
    saver = createSaver();
    await passAndSave(0);
    expect((await status())?.notices).toEqual([]);
  });

  test("records that kept changing during a save are saved after the next delay", async () => {
    await passAndSave(0);
    const record = { path: ".nido/content/record.json", reason: "changing" } as const;
    adjust = (result) =>
      result.status === "done" ? { ...result, warnings: [...result.warnings, record] } : result;
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    adjust = (result) => result;
    await passAndSave(2 * MINUTE);
    expect(saves).toHaveLength(3);
    // No file changed, so it's only about the records.
    expect(saves[2]?.paths).toEqual([".nido/nest.json", ".nido/content", ".nido/audit"]);
    await passAndSave(20 * MINUTE);
    expect(saves).toHaveLength(3);
  });

  test("a file that couldn't be read is tried again without a new change", async () => {
    await passAndSave(0);
    adjust = (result) =>
      result.status === "done"
        ? { ...result, warnings: [...result.warnings, { path: "a.txt", reason: "unreadable" }] }
        : result;
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    const notices = [{ code: "files-unreadable" }];
    expect(await status()).toMatchObject({ state: "saved", pause: null, notices });

    // The next monitor still knows it, and its whole save tries the file too.
    await saver.stop(null);
    saver = createSaver();
    await passAndSave(0);
    expect((await status())?.notices).toEqual(notices);
    const before = saves.length;
    adjust = (result) => result;
    await passAndSave(MINUTE);
    await passAndSave(2 * MINUTE);
    expect(saves.slice(before).map(({ paths }) => paths?.[0])).toEqual(["a.txt"]);
    expect((await status())?.notices).toEqual([]);
    await passAndSave(60 * MINUTE);
    expect(saves).toHaveLength(before + 1);
  });

  test("a change in the way doesn't make it forget a file that couldn't be read", async () => {
    await passAndSave(0);
    const unreadable = { path: "a.txt", reason: "unreadable" } as const;
    adjust = (result) =>
      result.status === "done" ? { ...result, warnings: [unreadable] } : result;
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    adjust = (result) =>
      result.status === "done"
        ? { ...result, heldBack: [{ id: createId(), paths: ["a.txt"] }] }
        : result;
    await change("b.txt", "one");
    await passAndSave(2 * MINUTE);
    const notices = [{ code: "files-unreadable" }];
    expect((await status())?.notices).toEqual(notices);
    adjust = (result) => result;
    const before = saves.length;
    await passAndSave(MINUTE);
    await passAndSave(2 * MINUTE);
    expect(saves[before]?.paths).toContain("a.txt");
    expect((await status())?.notices).toEqual([]);
  });

  test("a failed refresh keeps the changes, and the third one brings a whole save", async () => {
    await passAndSave(0);
    beforeRefresh = () => {
      throw new Error("The catalog can't be refreshed");
    };
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    expect(await status()).toMatchObject({ state: "unsaved" });
    expect(saves).toHaveLength(1);
    await passAndSave(MINUTE);
    expect(saves).toHaveLength(1);
    await passAndSave(2 * MINUTE);
    expect(saves).toHaveLength(2);
    expect(saves[1]?.paths).toBeUndefined();
    expect(await saved("a.txt")).toBe("two");
    expect(await status()).toMatchObject({ state: "saved" });
  });

  test("a request whose refresh fails saves the whole Nest", async () => {
    await passAndSave(0);
    beforeRefresh = () => {
      throw new Error("The catalog can't be refreshed");
    };
    await change("a.txt", "two");
    expect(await saver.saveNow(nest().id)).toEqual({ outcome: "saved" });
    expect(await saved("a.txt")).toBe("two");
  });

  test("a Nest that's turned off during a save doesn't stay at saving", async () => {
    await passAndSave(0);
    const held = gate();
    beforeSave = held.wait;
    await change("a.txt", "two");
    await pass(2 * MINUTE);
    await held.reached;
    // A check waits until the status is written.
    await pass(HISTORY_CHECK_MS);
    expect((await status())?.state).toBe("saving");
    await useHistory({ mode: "off" });
    await pass(HISTORY_CHECK_MS);
    held.open();
    await saver.idle();
    expect((await status())?.state).toBe("saved");
  });

  test("whole saves that limited ones keep asking for wait 30m, but not for a request", async () => {
    await passAndSave(0);
    answer = ({ paths }) => (paths ? { status: "whole-save-needed", setAside: [] } : null);
    const wholeSaves = () => saves.filter(({ paths }) => !paths).length;
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    expect(wholeSaves()).toBe(2);
    // From here on, each change would ask for another one.
    for (let minute = 1; minute < 30; minute += 1) {
      await change("a.txt", `minute ${minute}`);
      await passAndSave(MINUTE);
    }
    expect(wholeSaves()).toBe(2);
    expect(await status()).toMatchObject({
      state: "unsaved",
      nextSaveAt: "2026-11-10T09:32:00.000Z",
    });
    await passAndSave(MINUTE);
    expect(wholeSaves()).toBe(3);
    expect(await saved("a.txt")).toBe("minute 29");

    await change("a.txt", "asked");
    expect(await saver.saveNow(nest().id)).toEqual({ outcome: "saved" });
    expect(await saved("a.txt")).toBe("asked");

    // Once a limited save works again, the next whole one doesn't wait.
    answer = null;
    await change("a.txt", "works");
    await passAndSave(2 * MINUTE);
    answer = ({ paths }) => (paths ? { status: "whole-save-needed", setAside: [] } : null);
    await change("a.txt", "again");
    await passAndSave(2 * MINUTE);
    expect(await saved("a.txt")).toBe("again");
  });

  test("a mistake in the settings pauses it until they change", async () => {
    await useHistory({ ...NIDO_HISTORY, deviceOnlyFolders: [""] });
    await passAndSave(0);
    expect(await status()).toMatchObject({ pause: { code: "settings-mistake" } });
    await useHistory(NIDO_HISTORY);
    await passAndSave(HISTORY_CHECK_MS);
    expect(await reasons()).toEqual(["startup"]);
  });

  test("settings that can't be read keep the last ones, with a notice", async () => {
    await passAndSave(0);
    const file = join(nest().rootPath, ".nido", "nest.json");
    const text = await readFile(file, "utf8");
    await writeFile(file, "{ damaged");
    await passAndSave(HISTORY_CHECK_MS);
    expect((await status())?.notices).toEqual([{ code: "settings-unreadable" }]);
    await writeFile(file, text);
    await passAndSave(HISTORY_CHECK_MS);
    expect((await status())?.notices).toEqual([]);
  });

  test("another computer's monitor is left alone until it lets go", async () => {
    const lockFile = join(home, ".nido", "versioning", "writer.lock");
    await mkdir(dirname(lockFile), { recursive: true });
    const lock = {
      token: "other",
      pid: 1,
      startedAt: "2026-11-10T08:00:00.000Z",
      computer: "another",
      deviceId: createId(),
      deviceName: "studio",
    };
    await writeFile(lockFile, JSON.stringify(lock));
    await passAndSave(0);
    expect(await status()).toBeNull();
    await rm(lockFile);
    await passAndSave(MINUTE - 1);
    expect(saves).toEqual([]);
    await passAndSave(1);
    expect(await reasons()).toEqual(["startup"]);
  });
});

describe("while a big change runs", () => {
  test("nothing is saved until it ends", async () => {
    await passAndSave(0);
    await change("a.txt", "two");
    const turn = await takeNestTurn(
      nest().rootPath,
      { kind: "alone", paths: ["b"] },
      { what: "change" },
    );
    await passAndSave(2 * MINUTE);
    await passAndSave(HISTORY_CHECK_MS);
    expect(saves).toHaveLength(1);
    expect(await status()).toMatchObject({ state: "unsaved", nextSaveAt: null, pause: null });
    await turn.release();
    await passAndSave(HISTORY_CHECK_MS);
    expect(await saved("a.txt")).toBe("two");
  });

  test("an undo that was started in another Nest holds back saves too", async () => {
    await addNest("work");
    await writeFile(
      join(home, ".nido", "home.json"),
      JSON.stringify({
        version: 1,
        nests: nests.map(({ id, slug, path }) => ({ id, slug, path })),
      }),
    );
    saver.setNests(nests);
    await write("b.txt", "old", 1);
    const [from, to] = [nest(0).rootPath, nest(1).rootPath];
    const plan = await planContentTransfer("move", from, "a.txt", to, "b.txt", {
      ifTaken: "replace",
    });
    const authority = "local-scripted";
    await executeContentTransfer(plan, { confirmed: true, planId: plan.id, authority });
    await passAndSave(0);
    await passAndSave(0);
    expect(await saved("b.txt", 1)).toBe("one");

    let steps = 0;
    await undoChange(from, plan.id, {
      authority,
      homePath: home,
      aroundStep: async (_, run) => {
        steps += 1;
        if (steps === 2) {
          // The file has left this Nest, and the one it replaced isn't back yet.
          saver.noteChange(nest(1).id);
          await passAndSave(2 * MINUTE);
          expect(await saved("b.txt", 1)).toBe("one");
        }
        return run();
      },
    });
    expect(steps).toBe(2);
    await passAndSave(HISTORY_CHECK_MS);
    expect(await saved("b.txt", 1)).toBe("old");
    expect(await reasons(1)).toEqual(["startup", "delay"]);
  });

  test("after 30m the rest is saved, and the change's files once it ended", async () => {
    await write("Plan/map.txt", "map");
    await passAndSave(0);
    const held = gate();
    const fs = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        await held.wait();
        await nodeFileSystem.removeFile?.(path);
      },
    };
    const { rootPath } = nest();
    const plan = await planContentTransfer("move", rootPath, "Plan", rootPath, "Moved");
    const moving = executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-scripted" },
      { fs },
    );
    await held.reached;
    await change("a.txt", "two");
    await passAndSave(2 * MINUTE);
    await passAndSave(30 * MINUTE - 1);
    expect(saves).toHaveLength(1);
    await passAndSave(HISTORY_CHECK_MS);
    expect(await saved("a.txt")).toBe("two");
    const files = () => git(0, ["ls-tree", "-r", "--name-only", HISTORY_BRANCH]);
    expect(await files()).toContain("Plan/map.txt");
    expect(await files()).not.toContain("Moved/map.txt");
    expect((await status())?.notices).toEqual([{ code: "move-stuck" }]);

    held.open();
    expect((await moving).status).toBe("complete");
    await passAndSave(MINUTE);
    await passAndSave(2 * MINUTE);
    expect(await files()).toContain("Moved/map.txt");
    expect(await files()).not.toContain("Plan/map.txt");
    expect((await status())?.notices).toEqual([]);
  });
});

test.skipIf(process.platform === "win32")(
  "the Home's setting opens both folders to other accounts, and closes them again",
  async () => {
    const modes = () =>
      Promise.all(
        ["nests", "home"].map(
          async (name) => (await stat(join(home, ".nido", "versioning", name))).mode & 0o777,
        ),
      );
    const allow = (value: boolean) =>
      updateSettings(home, { set: { "versionHistory.readableByOtherAccounts": value } });
    await passAndSave(0);
    expect(await modes()).toEqual([0o700, 0o700]);
    await allow(true);
    await passAndSave(HISTORY_CHECK_MS);
    expect(await modes()).toEqual([0o755, 0o755]);
    await writeFile(join(home, ".nido", "settings", "settings.json"), "{ damaged");
    await passAndSave(HISTORY_CHECK_MS);
    expect(await modes()).toEqual([0o755, 0o755]);
    await rm(join(home, ".nido", "settings", "settings.json"));
    await passAndSave(HISTORY_CHECK_MS);
    expect(await modes()).toEqual([0o700, 0o700]);

    // Older versions stay after version history is turned off, also for the next monitor.
    await allow(true);
    await passAndSave(HISTORY_CHECK_MS);
    await useHistory({ mode: "off" });
    await passAndSave(HISTORY_CHECK_MS);
    await allow(false);
    await passAndSave(HISTORY_CHECK_MS);
    expect(await modes()).toEqual([0o700, 0o700]);
    await saver.stop(null);
    await allow(true);
    saver = createSaver();
    await passAndSave(0);
    expect(await modes()).toEqual([0o755, 0o755]);
  },
);
