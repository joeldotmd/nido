import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { refreshNestCatalog } from "../content/catalog.js";
import { HISTORY_RELATIVE_PATH } from "../content/catalog-state.js";
import { executeContentTransfer, planContentTransfer } from "../content/transfer.js";
import { writeGitRepository } from "../testing/git-repository.js";
import {
  activityLogEnd,
  changedPaths,
  LIMITED_SAVE_MAX_PATHS,
  RECORD_PATHS,
} from "./changed-paths.js";
import { type HistoryState, saveRulesMark } from "./history-state.js";
import { HISTORY_BRANCH } from "./history-store.js";
import { saveNestHistory } from "./save-nest.js";
import {
  createTestHome,
  createTestNest,
  removeFolder,
  tempFolder,
  testDevice,
  writeTestFile,
} from "./test-helpers.js";
import { parseVersionHistorySettings } from "./version-history-settings.js";
import { openVersioning, type VersioningContext } from "./versioning-context.js";
import { nestHistoryPaths } from "./versioning-paths.js";

setDefaultTimeout(180_000);

let root: string;
let nest: { root: string; id: string };
let context: VersioningContext;
let state: HistoryState;
const versionHistory = { deviceOnlyFolders: ["Private"] };
const { settings } = parseVersionHistorySettings(versionHistory);

const write = (path: string, content: string) => writeTestFile(nest.root, path, content);

/** What changed since `state`, after the refresh that the monitor makes. */
async function look() {
  await refreshNestCatalog(nest.root);
  const { gitDir } = nestHistoryPaths(context.homePath, nest.id).main;
  return changedPaths({ git: context.git, gitDir, nestRoot: nest.root, settings, state });
}

async function lookAtPaths(): Promise<string[]> {
  const changed = await look();
  if (changed.kind === "whole") throw new Error("Expected paths, not the whole Nest");
  return changed.paths.sort();
}

async function saveWhole(to: VersioningContext) {
  const log = await activityLogEnd(nest.root);
  const result = await saveNestHistory(to, { nestRoot: nest.root, reason: "startup" });
  if (result.status !== "done") throw new Error(result.status);
  state = {
    log,
    rules: saveRulesMark(settings),
    lastWholeSaveAt: "2026-11-10T09:30:00.000Z",
    repositories: result.repositories.map(({ path }) => path),
    unread: [],
    packedAt: null,
    cleanedAt: null,
    turns: [],
  };
}

beforeEach(async () => {
  root = await tempFolder("changed-paths");
  const home = await createTestHome(root);
  context = await openVersioning(home, { device: testDevice() });
  nest = await createTestNest(home, "Personal", versionHistory);
  await write("Private/diary.md", "private\n");
  await write(".gitignore", "build/\n");
  await write("Plan/page.md", "plan\n");
  await write("Plan/map.txt", "map\n");
  await write("a.txt", "a\n");
  await refreshNestCatalog(nest.root);
  await saveWhole(context);
});
afterEach(() => removeFolder(root));

describe("changed paths", () => {
  test("lists what changed, and nothing that no version contains", async () => {
    await write("a.txt", "changed\n");
    await write("Plan/page.md", "changed\n");
    await write("build/out.js", "ignored\n");
    await write("node_modules/pkg/index.js", "excluded\n");
    await write("node_modules/pkg/.gitignore", "excluded too\n");
    expect(await lookAtPaths()).toEqual(["Plan/page.md", "a.txt"]);
  });

  test("keeps an ignored file that the Nest's own repository tracks", async () => {
    await writeGitRepository(nest.root);
    await write("build/kept.js", "one\n");
    await write("build/out.js", "one\n");
    const git = Bun.spawn(["git", "add", "-f", "build/kept.js"], { cwd: nest.root });
    expect(await git.exited).toBe(0);
    await refreshNestCatalog(nest.root);
    await saveWhole(context);
    await write("build/kept.js", "two!\n");
    await write("build/out.js", "two!\n");
    expect(await lookAtPaths()).toEqual(["build/kept.js"]);
  });

  test("gives the same paths again until the new place is stored", async () => {
    await write("a.txt", "changed\n");
    const first = await look();
    expect(await look()).toEqual(first);
    if (first.kind === "limited") state = { ...state, log: first.place };
    expect(await lookAtPaths()).toEqual([]);
  });

  test.each<[string, () => Promise<unknown>]>([
    ["a .gitignore changed", () => write(".gitignore", "other/\n")],
    [
      "a .gitignore became a Page folder",
      async () => {
        await rm(join(nest.root, ".gitignore"));
        await write(".gitignore/page.md", "page\n");
      },
    ],
    [
      "a .gitignore became an empty folder",
      async () => {
        await rm(join(nest.root, ".gitignore"));
        await mkdir(join(nest.root, ".gitignore"));
      },
    ],
    ["a repository appeared", () => writeGitRepository(join(nest.root, "Code"))],
    [
      "too many paths changed",
      async () => {
        for (let count = 0; count <= LIMITED_SAVE_MAX_PATHS; count += 1) {
          await write(`many/${count}.txt`, "x");
        }
      },
    ],
    [
      "the log was replaced",
      async () => {
        const file = join(nest.root, HISTORY_RELATIVE_PATH);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.new`, "\n".repeat(5000));
        await rename(`${file}.new`, file);
      },
    ],
    [
      "a setting changed",
      async () => {
        state = { ...state, rules: "other" };
      },
    ],
  ])("needs the whole Nest when %s", async (_, change) => {
    // So the log exists and its place says which file it is.
    await write("b.txt", "b\n");
    await refreshNestCatalog(nest.root);
    await saveWhole(context);
    await change();
    expect(await look()).toEqual({ kind: "whole" });
  });
});

describe("a moved file", () => {
  const move = async (from: string, to: string) => {
    const at = (path: string) => join(nest.root, ...path.split("/"));
    await mkdir(dirname(at(to)), { recursive: true });
    await rename(at(from), at(to));
  };
  const savePaths = async () => {
    const changed = await look();
    if (changed.kind === "whole") throw new Error("Expected paths, not the whole Nest");
    const paths = [...changed.paths, ...RECORD_PATHS];
    const saved = await saveNestHistory(context, { nestRoot: nest.root, reason: "delay", paths });
    expect(saved.status).toBe("done");
    state = { ...state, log: changed.place };
  };
  /** The Nest's own files in the last version, without Nido's records. */
  const savedFiles = async (of = nest) => {
    const { gitDir } = nestHistoryPaths(context.homePath, of.id).main;
    const list = ["ls-tree", "-r", "--name-only", HISTORY_BRANCH];
    const { stdout } = await context.git.run(list, { gitDir });
    return stdout
      .toString("utf8")
      .split("\n")
      .filter((path) => path !== "" && !path.startsWith(".nido/"));
  };

  test.each([
    ["a file", "a.txt", "Plan/b.txt"],
    ["a file that becomes a Page", "a.txt", "a.md"],
    ["a file that becomes a Page folder", "a.txt", "New/page.md"],
    ["a Page that becomes a file", "Page.md", "Page.txt"],
    ["a Page that becomes a Page folder", "Page.md", "Page/page.md"],
    ["a Page folder's file that becomes a file", "Plan/page.md", "plan.txt"],
    ["a folder", "Plan", "Moved"],
    ["a folder without a Page", "Files", "Moved/Files"],
  ])("leaves its old place and is in its new one: %s", async (_, from, to) => {
    await write("Page.md", "page\n");
    await write("Files/one.txt", "one\n");
    await refreshNestCatalog(nest.root);
    await saveWhole(context);
    const before = await savedFiles();
    await move(from, to);
    await savePaths();
    const moved = (path: string) =>
      path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
    expect(await savedFiles()).toEqual(before.map(moved).sort());
  });

  test("is in one place when a save reads only some of a move's lines", async () => {
    await write("Files/one.txt", "one\n");
    await write("Files/two.txt", "two\n");
    await refreshNestCatalog(nest.root);
    await saveWhole(context);
    await move("Files", "Moved");
    await refreshNestCatalog(nest.root);
    const file = join(nest.root, HISTORY_RELATIVE_PATH);
    const log = await readFile(file);
    const start = state.log?.offset ?? 0;
    const ends = [...log.entries()].flatMap(([at, byte]) =>
      byte === 0x0a && at >= start ? [at + 1] : [],
    );
    expect(ends.length).toBeGreaterThan(2);
    const { gitDir } = nestHistoryPaths(context.homePath, nest.id).main;
    for (const end of ends) {
      // As if the rest of the lines were still being written.
      await writeFile(file, log.subarray(0, end - 5));
      const changed = await changedPaths({
        git: context.git,
        gitDir,
        nestRoot: nest.root,
        settings,
        state,
      });
      if (changed.kind === "whole") throw new Error("Expected paths, not the whole Nest");
      const paths = [...changed.paths, ...RECORD_PATHS];
      await saveNestHistory(context, { nestRoot: nest.root, reason: "delay", paths });
      state = { ...state, log: changed.place };
      const saved = await savedFiles();
      for (const name of ["one.txt", "two.txt"]) {
        expect(saved.filter((path) => path.endsWith(`/${name}`))).toHaveLength(1);
      }
    }
    await writeFile(file, log);
    await savePaths();
    expect(await savedFiles()).toEqual(expect.arrayContaining(["Moved/one.txt", "Moved/two.txt"]));
    expect((await savedFiles()).some((path) => path.startsWith("Files/"))).toBe(false);
  });

  test("leaves one Nest's version and is in the other's", async () => {
    const work = await createTestNest(context.homePath, "Work");
    await writeTestFile(work.root, "w.txt", "w\n");
    await refreshNestCatalog(work.root);
    await saveNestHistory(context, { nestRoot: work.root, reason: "startup" });
    const workLog = await activityLogEnd(work.root);
    const plan = await planContentTransfer("move", nest.root, "Plan", work.root, "Plan");
    const result = await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-scripted",
    });
    expect(result.status).toBe("complete");
    await savePaths();
    expect((await savedFiles()).filter((path) => path.startsWith("Plan/"))).toEqual([]);

    await refreshNestCatalog(work.root);
    const inWork = parseVersionHistorySettings(undefined).settings;
    const changed = await changedPaths({
      git: context.git,
      gitDir: nestHistoryPaths(context.homePath, work.id).main.gitDir,
      nestRoot: work.root,
      settings: inWork,
      state: { ...state, log: workLog, rules: saveRulesMark(inWork), repositories: [] },
    });
    expect(changed).toMatchObject({ kind: "limited" });
    if (changed.kind === "whole") return;
    const paths = [...changed.paths, ...RECORD_PATHS];
    await saveNestHistory(context, { nestRoot: work.root, reason: "delay", paths });
    expect(await savedFiles(work)).toEqual(["Plan/map.txt", "Plan/page.md", "w.txt"]);
  });
});

/** Always the same numbers, so a failure can be repeated. */
function numbers(seed: number): (below: number) => number {
  let value = seed;
  return (below) => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((value / 2_147_483_648) * below);
  };
}

async function versionFiles(of: VersioningContext): Promise<string[]> {
  const { main, deviceOnly } = nestHistoryPaths(of.homePath, nest.id);
  const lists = [main, deviceOnly].map(async ({ gitDir }) => {
    const { stdout } = await of.git.run(["ls-tree", "-r", HISTORY_BRANCH], { gitDir });
    return stdout.toString("utf8").split("\n");
  });
  return (await Promise.all(lists)).flat();
}

test.each([1, 2, 3])("limited saves give the same files as whole ones (%d)", async (seed) => {
  const other = await openVersioning(await createTestHome(join(root, "other")), {
    device: testDevice(),
  });
  const random = numbers(seed);
  const pick = <Item>(items: readonly Item[]): Item | undefined => items[random(items.length)];
  const inNest = (path: string) => join(nest.root, ...path.split("/"));
  const folders = ["Plan", "Notes", "Notes/Old", "Private", "build", "node_modules/pkg"];
  let count = 0;

  const files = async () => {
    const entries = await readdir(nest.root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !file.startsWith(join(nest.root, ".nido")));
  };
  const steps = [
    async () => write(`${pick(folders)}/${pick(["page.md", "x.txt", "y.md"])}`, `${count}\n`),
    async () => {
      const file = pick(await files());
      if (file) await writeFile(file, `${await readFile(file, "utf8")}${count}\n`);
    },
    async () => {
      const file = pick(await files());
      if (file) await rm(file);
    },
    async () => rm(inNest("Plan/page.md"), { force: true }),
    async () => {
      // A Page becomes a file, or the other way around.
      const file = pick(await files());
      if (!file) return;
      await rename(file, file.endsWith(".md") ? `${file.slice(0, -3)}.txt` : `${file}.md`);
    },
    async () => {
      // A file becomes a Page folder.
      const file = pick(await files());
      if (!file) return;
      await rename(file, `${file}.moving`);
      await mkdir(file);
      await rename(`${file}.moving`, join(file, "page.md"));
      // Without a change to the text too, the log has no line for this.
      await writeFile(join(file, "page.md"), `${count} in a Page folder\n`);
    },
    async () => {
      const file = pick(await files());
      if (file) await rename(file, inNest(`moved-${count}.txt`));
    },
    async () => {
      const folder = pick(["Plan", "Notes", "Notes/Old"]) ?? "Plan";
      const target = pick([`Moved-${count}`, `Private/Moved-${count}`]) ?? "Moved";
      await rename(inNest(folder), inNest(target)).catch(() => undefined);
    },
    async () => {
      // A file becomes a folder.
      const file = pick(await files());
      if (!file) return;
      await rm(file);
      await mkdir(file);
      if (random(2) === 0) await writeFile(join(file, "inside.txt"), `${count}\n`);
    },
  ];

  for (let round = 0; round < 6; round += 1) {
    for (let step = 0; step < 6; step += 1) {
      count += 1;
      // Some steps don't fit what the Nest holds by then.
      await pick(steps)?.().catch(() => undefined);
    }
    await mkdir(inNest("Private"), { recursive: true });
    const changed = await look();
    if (changed.kind === "whole") {
      await saveWhole(context);
    } else {
      const paths = [...changed.paths, ...RECORD_PATHS];
      const result = await saveNestHistory(context, {
        nestRoot: nest.root,
        reason: "delay",
        paths,
      });
      expect(result.status).toBe("done");
      state = { ...state, log: changed.place };
    }
    const reference = await saveNestHistory(other, { nestRoot: nest.root, reason: "startup" });
    expect(reference.status).toBe("done");
    expect(await versionFiles(context)).toEqual(await versionFiles(other));
  }
});
