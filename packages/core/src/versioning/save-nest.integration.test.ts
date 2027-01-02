import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeContentTransfer, planContentTransfer } from "../content/transfer.js";
import type { TransferFileSystem } from "../content/transfer-types.js";
import { undoChange } from "../content/undo/undo.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { GitRunner } from "../git/git-runner.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { HISTORY_BRANCH } from "./history-store.js";
import { saveNestHistory, type SaveNestInput, type SaveNestResult } from "./save-nest.js";
import { savePauseText } from "./save-pause.js";
import {
  checkHistory,
  createTestHome,
  createTestNest,
  registerTestNests,
  gitText,
  rejection,
  removeFolder,
  tempFolder,
  testDevice,
  writeTestFile,
} from "./test-helpers.js";
import { openVersioning, type VersioningContext } from "./versioning-context.js";
import { nestHistoryPaths, versioningRoot, type HistoryPaths } from "./versioning-paths.js";

// A save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(60_000);

const isWindows = process.platform === "win32";

let root: string;
let home: string;
let nest: { root: string; id: string };
let context: VersioningContext;
let main: HistoryPaths;
let deviceOnly: HistoryPaths;

beforeEach(async () => {
  root = await tempFolder("save-nest");
  home = await createTestHome(root);
  context = await openVersioning(home, {
    device: testDevice(),
    now: () => new Date("2026-11-10T09:30:00.000Z"),
  });
  nest = await createTestNest(home, "Personal");
  ({ main, deviceOnly } = nestHistoryPaths(home, nest.id));
});

afterEach(async () => {
  try {
    for (const { gitDir } of [main, deviceOnly]) {
      if (existsSync(gitDir)) await checkHistory(context.git, gitDir);
    }
  } finally {
    await removeFolder(root);
  }
});

const write = (path: string, content: string | Uint8Array) =>
  writeTestFile(nest.root, path, content);

async function useSettings(versionHistory: unknown): Promise<void> {
  const file = join(nest.root, ".nido", "nest.json");
  const record: unknown = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, `${JSON.stringify({ ...Object(record), versionHistory }, null, 2)}\n`);
}

function save(input: Partial<SaveNestInput> = {}, git = context.git): Promise<SaveNestResult> {
  return saveNestHistory({ ...context, git }, { nestRoot: nest.root, reason: "manual", ...input });
}

/** The statuses of both histories, or of the whole save when it wasn't done. */
const statuses = (result: SaveNestResult) =>
  result.status === "done" ? [result.main.status, result.deviceOnly.status] : result.status;

async function savedPaths({ gitDir }: HistoryPaths): Promise<string[]> {
  const args = ["ls-tree", "-r", "-z", "--name-only", HISTORY_BRANCH];
  const files = await context.git.run(args, { gitDir });
  return files.stdout.toString("utf8").split("\0").filter(Boolean).sort();
}

/** Every saved path outside `.nido/`, with its text. */
async function savedNotes(history: HistoryPaths): Promise<Record<string, string>> {
  const notes: Record<string, string> = {};
  for (const path of await savedPaths(history)) {
    if (!path.startsWith(".nido/")) notes[path] = (await savedBytes(history, path)).toString();
  }
  return notes;
}

async function savedBytes({ gitDir }: HistoryPaths, path: string): Promise<Buffer> {
  return (await context.git.run(["cat-file", "blob", `${HISTORY_BRANCH}:${path}`], { gitDir }))
    .stdout;
}

async function versionCount({ gitDir }: HistoryPaths): Promise<number> {
  return Number(
    gitText(await context.git.run(["rev-list", "--count", HISTORY_BRANCH], { gitDir })),
  );
}

async function newestMessage({ gitDir }: HistoryPaths): Promise<string> {
  return gitText(await context.git.run(["log", "-1", "--format=%B", HISTORY_BRANCH], { gitDir }));
}

/** Everything stored in a history, also what no version uses. */
async function everything({ gitDir }: HistoryPaths): Promise<Buffer> {
  return (await context.git.run(["cat-file", "--batch-all-objects", "--batch"], { gitDir })).stdout;
}

/** Runs `before` once for each time a save starts to read the files of a history. */
function beforeReading(before: () => Promise<unknown>, history = main): GitRunner {
  const seen = new Set<string | undefined>();
  return {
    program: context.git.program,
    run: async (args, options) => {
      const isReading = args.includes("--add") && options?.gitDir === history.gitDir;
      // Each start works on an index of its own.
      if (isReading && !seen.has(options.indexFile)) {
        seen.add(options.indexFile);
        await before();
      }
      return context.git.run(args, options);
    },
  };
}

/** Runs `before` each time a Git command starts on a history. */
function beforeCommand(command: string, gitDir: string, before: () => unknown): GitRunner {
  return {
    program: context.git.program,
    run: async (args, options) => {
      if (args.includes(command) && options?.gitDir === gitDir) await before();
      return context.git.run(args, options);
    },
  };
}

async function move(from: string, to: string, fs: TransferFileSystem = nodeFileSystem) {
  const plan = await planContentTransfer("move", nest.root, from, nest.root, to);
  const approval = { confirmed: true, planId: plan.id, authority: "local-scripted" } as const;
  const result = await executeContentTransfer(plan, approval, { fs });
  if (result.status !== "complete") throw new Error(JSON.stringify(result));
}

const record = (id: string, path: string) =>
  write(
    `.nido/content/${id}.json`,
    `${JSON.stringify({ schema: "nido.item-identity.v1", id, kind: "file", path, status: "active" })}\n`,
  );

describe("a whole save", () => {
  test("saves every file byte for byte, and hides nothing behind a .gitattributes file", async () => {
    const files: Record<string, Buffer> = {
      ".gitattributes": Buffer.from("*.txt text eol=lf\n*.md ident\n*.bin filter=lfs\n"),
      "notes/windows.txt": Buffer.from("line one\r\nline two\r\n"),
      "notes/ident.md": Buffer.from("$Id$\n"),
      "media/image.bin": Buffer.from([0x00, 0xff, 0x0d, 0x0a, 0x00, 0x1a, 0x89, 0x50]),
      "empty.md": Buffer.alloc(0),
      "-dash.md": Buffer.from("dash\n"),
      "Über uns/メモ 🪺.md": Buffer.from("name\n"),
    };
    for (const [path, bytes] of Object.entries(files)) await write(path, bytes);
    expect(await save()).toMatchObject({
      status: "done",
      main: { status: "saved" },
      deviceOnly: { status: "absent" },
      heldBack: [],
      warnings: [],
      setAside: [],
    });
    expect(await savedPaths(main)).toEqual([".nido/nest.json", ...Object.keys(files)].sort());
    for (const [path, bytes] of Object.entries(files)) {
      expect((await savedBytes(main, path)).equals(bytes)).toBe(true);
    }
  });

  test("records changed, deleted and renamed files, and no version when nothing changed", async () => {
    await write("keep.md", "one\n");
    await write("gone.md", "gone\n");
    await write("Notes.md", "notes\n");
    await save();
    expect(statuses(await save())).toEqual(["unchanged", "absent"]);
    await write("keep.md", "two\n");
    await rm(join(nest.root, "gone.md"));
    // Only the case of the name changes.
    await rename(join(nest.root, "Notes.md"), join(nest.root, "notes.md"));
    expect(statuses(await save())).toEqual(["saved", "absent"]);
    expect(await savedNotes(main)).toEqual({ "keep.md": "two\n", "notes.md": "notes\n" });
    expect(await versionCount(main)).toBe(2);
    expect(await newestMessage(main)).not.toContain("Nido-Left");
  });

  test("writes a version for a note, also when no file changed", async () => {
    await write("a.md", "one\n");
    await save();
    expect(statuses(await save({ note: "Before the trip", client: "cli" }))).toEqual([
      "saved",
      "absent",
    ]);
    const message = await newestMessage(main);
    expect(message).toStartWith("Saved changes\n\nNido-Reason: manual\nNido-Save: ");
    expect(message).toEndWith("Nido-Client: cli\nNido-Note: Before the trip");
  });

  test("leaves out what the rules exclude, and records why a saved file left", async () => {
    await write("a.md", "one\n");
    await write("drafts/a.md", "draft\n");
    await write("today.log", "log\n");
    await write("big.bin", Buffer.alloc(1024 * 1024 + 1));
    await write("site/node_modules/x.js", "x\n");
    await write("code/app/.git/HEAD", "ref: refs/heads/main\n");
    await write("code/app/index.ts", "export {};\n");
    const first = await save();
    if (first.status !== "done") throw new Error(first.status);
    expect(first.repositories).toEqual([{ path: "code/app", choice: "own-git" }]);
    expect(first.skipped.get("site/node_modules")).toBe("excluded-pattern");
    await write(".gitignore", "*.log\n");
    await useSettings({ sizeLimitMB: 1, excludePatterns: ["drafts"] });

    await save();

    expect(await savedPaths(main)).toEqual([
      ".gitignore",
      ".nido/nest.json",
      "a.md",
      "site/node_modules/x.js",
    ]);
    const left = (await newestMessage(main)).split("\n").filter((line) => line.includes("Left"));
    expect(left.sort()).toEqual([
      'Nido-Left: {"rule":"excluded-pattern","path":"drafts"}',
      'Nido-Left: {"rule":"git-ignored","path":"today.log"}',
      'Nido-Left: {"rule":"size-limit","path":"big.bin"}',
    ]);
  });

  test.skipIf(isWindows)("saves a symlink as a link and never follows it", async () => {
    await writeTestFile(join(root, "outside"), "secret.md", "outside the Nest\n");
    await symlink(join(root, "outside"), join(nest.root, "link"));
    await save();
    expect(await savedNotes(main)).toEqual({ link: join(root, "outside") });
    expect((await everything(main)).includes("outside the Nest")).toBe(false);
  });

  test.skipIf(!canLockFolders)("keeps the last saved copy of what it can't read", async () => {
    await write("a.md", "one\n");
    await write("locked.md", "readable\n");
    await write("closed/inside.md", "inside\n");
    await save();
    await write("a.md", "two\n");
    await chmod(join(nest.root, "locked.md"), 0o000);
    await chmod(join(nest.root, "closed"), 0o000);
    try {
      expect(await save()).toMatchObject({
        warnings: [
          { path: "closed", reason: "unreadable" },
          { path: "locked.md", reason: "unreadable" },
        ],
      });
    } finally {
      await chmod(join(nest.root, "locked.md"), 0o644);
      await chmod(join(nest.root, "closed"), 0o755);
    }
    expect(await savedNotes(main)).toEqual({
      "a.md": "two\n",
      "closed/inside.md": "inside\n",
      "locked.md": "readable\n",
    });
  });

  test("sets a damaged history aside, starts a new one and says so", async () => {
    await write("a.md", "one\n");
    await save();
    await rm(join(main.gitDir, "HEAD"));
    const setAside = `${main.gitDir}.damaged-20261110T093000Z`;
    const told: string[] = [];
    // The rest of the Nest can't be taken from a history that's gone.
    expect(await save({ paths: ["a.md"], onSetAside: (path) => told.push(path) })).toEqual({
      status: "whole-save-needed",
      setAside: [setAside],
    });
    expect(statuses(await save())).toEqual(["saved", "absent"]);
    expect(told).toEqual([setAside]);
    expect(existsSync(join(setAside, "objects"))).toBe(true);
  });

  test("lets two saves at once finish one after the other, and writes nothing in the Nest", async () => {
    await write("a.md", "one\n");
    const before = (await readdir(nest.root, { recursive: true })).sort();
    const results = await Promise.all([save(), save()]);
    expect(results.map((result) => statuses(result)[0]).sort()).toEqual(["saved", "unchanged"]);
    expect((await readdir(nest.root, { recursive: true })).sort()).toEqual(before);
  });

  test("refuses a folder that isn't a Nest", async () => {
    await writeFile(join(nest.root, ".nido", "nest.json"), "{ damaged");
    expect(await rejection(save())).toMatchObject({ code: "nest-invalid" });
  });
});

describe("a limited save", () => {
  test("needs a first version to take the rest from", async () => {
    await write("a.md", "one\n");
    expect(statuses(await save({ paths: ["a.md"] }))).toBe("whole-save-needed");
    await save();
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["unchanged", "absent"]);
  });

  test("leaves other changed files at their last saved copy", async () => {
    for (const path of ["a.md", "b.md", "deleted.md", "folder/x.md", "folder/deep/y.md"]) {
      await write(path, "old\n");
    }
    await save();
    for (const path of ["a.md", "b.md", "new.md", "folder/x.md", "folder/new.md"]) {
      await write(path, "new\n");
    }
    await rm(join(nest.root, "deleted.md"));
    await rm(join(nest.root, "folder", "deep"), { recursive: true });

    await save({ paths: ["a.md", "folder"] });
    const limited = { "a.md": "new\n", "folder/new.md": "new\n", "folder/x.md": "new\n" };
    expect(await savedNotes(main)).toEqual({ ...limited, "b.md": "old\n", "deleted.md": "old\n" });

    // A path that's gone is deleted in the version.
    await save({ paths: ["deleted.md"] });
    expect(await savedNotes(main)).toEqual({ ...limited, "b.md": "old\n" });
  });

  test("needs a whole save after a folder with other files became private", async () => {
    await write("a.md", "one\n");
    await write("Journal/old.md", "old\n");
    await write("Journal/today.md", "one\n");
    await save();
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    await write("Journal/today.md", "two\n");
    for (const path of ["Journal/today.md", "a.md"]) {
      expect(statuses(await save({ paths: [path] }))).toBe("whole-save-needed");
    }
    expect(await versionCount(main)).toBe(1);
    expect(existsSync(deviceOnly.gitDir)).toBe(false);

    expect(statuses(await save())).toEqual(["saved", "saved"]);
    expect(await savedNotes(main)).toEqual({ "a.md": "one\n" });
    expect(await savedNotes(deviceOnly)).toEqual({
      "Journal/old.md": "old\n",
      "Journal/today.md": "two\n",
    });
    await write("a.md", "two\n");
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["saved", "unchanged"]);
  });

  test("leaves the other files of a folder that became public where they are", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    await write("a.md", "one\n");
    await write("Journal/old.md", "old\n");
    await write("Journal/today.md", "one\n");
    await save();
    await useSettings(undefined);
    await write("a.md", "two\n");
    await write("Journal/today.md", "two\n");
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["saved", "unchanged"]);
    expect(statuses(await save({ paths: ["Journal/today.md"] }))).toEqual(["saved", "saved"]);
    expect(await savedNotes(main)).toEqual({ "a.md": "two\n", "Journal/today.md": "two\n" });
    expect(await savedNotes(deviceOnly)).toEqual({
      "Journal/old.md": "old\n",
      "Journal/today.md": "two\n",
    });

    // The first save adds them to the main history, and the next one takes them out of the other.
    await save();
    await save();
    expect(await savedNotes(main)).toEqual({
      "a.md": "two\n",
      "Journal/old.md": "old\n",
      "Journal/today.md": "two\n",
    });
    expect(await savedNotes(deviceOnly)).toEqual({});
    expect(await newestMessage(deviceOnly)).toContain('"rule":"moved-to-main"');
    expect(statuses(await save())).toEqual(["unchanged", "unchanged"]);
  });

  test.skipIf(!canLockFolders)("works while a file that became public can't be read", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    await write("Journal/b.md", "old\n");
    await save();
    await useSettings(undefined);
    const file = join(nest.root, "Journal/b.md");
    await chmod(file, 0o000);
    try {
      for (const text of ["one\n", "two\n"]) {
        expect((await save()).status).toBe("done");
        await write("a.md", text);
        expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["saved", "unchanged"]);
        expect(await savedNotes(main)).toEqual({ "a.md": text });
        expect(await savedNotes(deviceOnly)).toEqual({ "Journal/b.md": "old\n" });
      }
    } finally {
      await chmod(file, 0o644);
    }
    await save();
    await save();
    expect(await savedNotes(main)).toEqual({ "Journal/b.md": "old\n", "a.md": "two\n" });
    expect(await savedNotes(deviceOnly)).toEqual({});
  });

  test.each(["cancel", "move"])(
    "works after a %s stopped the first save of a private file",
    async (stop) => {
      await write("a.md", "one\n");
      await useSettings({ deviceOnlyFolders: ["Journal"] });
      await mkdir(join(nest.root, "Journal"));
      await save();
      expect(existsSync(deviceOnly.gitDir)).toBe(false);

      await write("Journal/b.md", "private\n");
      await write("a.md", "two\n");
      const controller = new AbortController();
      const git = beforeReading(async () => {
        if (stop === "cancel") controller.abort(new Error("cancelled"));
        else if (existsSync(join(nest.root, "a.md"))) await move("a.md", "moved.md");
      }, deviceOnly);
      const first = save({ paths: ["Journal/b.md"], signal: controller.signal }, git);
      if (stop === "cancel") {
        expect(await rejection(first)).toEqual(new Error("cancelled"));
        expect(existsSync(deviceOnly.gitDir)).toBe(false);
      } else {
        expect(statuses(await first)).toEqual(["unchanged", "saved"]);
      }
      const next = await save({ paths: ["a.md", "moved.md", "Journal/b.md"] });
      expect(next.status).toBe("done");
      expect(await savedNotes(deviceOnly)).toEqual({ "Journal/b.md": "private\n" });
    },
  );

  test("works after a folder became private whose saved files are gone", async () => {
    await write("a.md", "one\n");
    await write("Journal/b.md", "gone\n");
    await save();
    await rm(join(nest.root, "Journal/b.md"));
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    expect(statuses(await save())).toEqual(["saved", "absent"]);
    expect(existsSync(deviceOnly.gitDir)).toBe(false);
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["unchanged", "absent"]);
  });

  test("works after a save that couldn't read the only private file", async () => {
    await write("Journal/b.md", "new\n");
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    const git = beforeCommand("update-index", deviceOnly.gitDir, () =>
      rm(join(nest.root, "Journal/b.md"), { force: true }),
    );
    expect(statuses(await save({}, git))).toEqual(["saved", "saved"]);
    await write("a.md", "one\n");
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["saved", "unchanged"]);
  });

  test("moves the files it names when their folder has no others", async () => {
    await write("Journal/today.md", "one\n");
    await save();
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    expect(statuses(await save({ paths: ["Journal"] }))).toEqual(["saved", "saved"]);
    expect(await savedNotes(main)).toEqual({});
    expect(await savedNotes(deviceOnly)).toEqual({ "Journal/today.md": "one\n" });
  });

  test("keeps the device-only history's other files, ID records included", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    const [open, secret] = [createId(), createId()];
    await write("a.md", "one\n");
    await write("Journal/x.md", "x\n");
    await record(open, "a.md");
    await record(secret, "Journal/x.md");
    await save();
    const before = await savedPaths(deviceOnly);
    expect(before).toEqual([`.nido/content/${secret}.json`, "Journal/x.md"]);

    await write("a.md", "two\n");
    expect(statuses(await save({ paths: ["a.md"] }))).toEqual(["saved", "unchanged"]);
    await write("Journal/y.md", "y\n");
    expect(statuses(await save({ paths: ["Journal/y.md"] }))).toEqual(["unchanged", "saved"]);
    expect(await savedPaths(deviceOnly)).toEqual([...before, "Journal/y.md"]);
    expect(await savedPaths(main)).toEqual([
      `.nido/content/${open}.json`,
      ".nido/nest.json",
      "a.md",
    ]);
  });
});

describe("device-only files", () => {
  test("never reach the main history, not even as an unused object", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    const id = createId();
    await write("a.md", "shared\n");
    await write("Journal/today.md", "private diary\n");
    await write(".nido/brain/memory/facts.md", "private memory\n");
    await write(".nido/audit/content/events.jsonl", '{"path":"Journal/today.md"}\n');
    await record(id, "Journal/today.md");
    expect(statuses(await save({ note: "Wrote Journal/today.md" }))).toEqual(["saved", "saved"]);

    expect(await savedPaths(main)).toEqual([".nido/nest.json", "a.md"]);
    expect(await savedPaths(deviceOnly)).toEqual([
      ".nido/audit/content/events.jsonl",
      ".nido/brain/memory/facts.md",
      `.nido/content/${id}.json`,
      "Journal/today.md",
    ]);
    const stored = await everything(main);
    for (const secret of ["private diary", "private memory", "today.md", id]) {
      expect(stored.includes(secret)).toBe(false);
    }
    expect(await newestMessage(deviceOnly)).toContain("Nido-Note: Wrote Journal/today.md");
    const saveId = /Nido-Save: (.*)/;
    expect(saveId.exec(await newestMessage(main))?.[1]).toBe(
      saveId.exec(await newestMessage(deviceOnly))?.[1] ?? "missing",
    );
  });

  test("leave the main history when their folder becomes device-only, without their names", async () => {
    await write("Journal/today.md", "x\n");
    await write("Journal/later.md", "y\n");
    await save();
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    expect(statuses(await save({ name: "Moved `today.md`", reason: "change" }))).toEqual([
      "saved",
      "saved",
    ]);
    expect(await savedNotes(main)).toEqual({});
    const message = await newestMessage(main);
    expect(message).toStartWith("Saved changes\n");
    expect(message).toContain('Nido-Left: {"rule":"moved-to-device-only","count":2}');
    expect(message).not.toMatch(/Journal|today|later/);
    expect(await newestMessage(deviceOnly)).toStartWith("Moved `today.md`\n");
  });

  test.skipIf(!canLockFolders)(
    "stay in their history while an ID record can't be read",
    async () => {
      await useSettings({ deviceOnlyFolders: ["Journal"] });
      const id = createId();
      const file = `.nido/content/${id}.json`;
      await write("Journal/x.md", "x\n");
      await record(id, "Journal/x.md");
      await save();
      await write("Journal/x.md", "x2\n");
      await chmod(join(nest.root, file), 0o000);
      try {
        expect(statuses(await save())).toEqual(["unchanged", "saved"]);
      } finally {
        await chmod(join(nest.root, file), 0o644);
      }
      expect(await savedPaths(deviceOnly)).toEqual([file, "Journal/x.md"]);
      expect(await savedPaths(main)).toEqual([".nido/nest.json"]);
    },
  );

  test("get their own version when only they changed", async () => {
    await write("a.md", "one\n");
    await write(".nido/brain/profile/me.md", "one\n");
    await save();
    await write(".nido/brain/profile/me.md", "two\n");
    expect(statuses(await save())).toEqual(["unchanged", "saved"]);
  });

  test("lists the files again when an ID record starts to name a private item", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    const id = createId();
    await write("Journal/x.md", "x\n");
    await write("plan.md", "plan\n");
    await record(id, "plan.md");
    let reads = 0;
    const git = beforeReading(async () => {
      reads += 1;
      if (reads === 1) await record(id, "Journal/plan.md");
    });
    expect(statuses(await save({}, git))).toEqual(["saved", "saved"]);
    expect(reads).toBe(2);
    expect(await savedPaths(main)).toEqual([".nido/nest.json", "plan.md"]);
    expect(await savedPaths(deviceOnly)).toContain(`.nido/content/${id}.json`);
  });

  test("keep an ID record's last saved copy when it never stops changing", async () => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    const id = createId();
    await write("Journal/x.md", "x\n");
    await record(id, "plan.md");
    await save();
    let reads = 0;
    const git = beforeReading(async () => {
      reads += 1;
      await record(id, `${reads % 2 === 0 ? "Journal" : "Notes"}/${"x".repeat(reads)}.md`);
    });
    await write("a.md", "one\n");
    // The last time the files were listed, it named a private item.
    const result = await save({}, git);
    expect(statuses(result)).toEqual(["saved", "saved"]);
    expect(result).toMatchObject({
      warnings: [{ path: `.nido/content/${id}.json`, reason: "changing" }],
    });
    const saved = (await savedBytes(deviceOnly, `.nido/content/${id}.json`)).toString();
    expect(JSON.parse(saved)).toMatchObject({ path: "plan.md" });
    expect(await savedPaths(main)).toEqual([".nido/nest.json", "a.md"]);
  });
});

describe("a file that can't be read into the history it belongs to now", () => {
  const isPrivate = { deviceOnlyFolders: ["Journal"] };

  beforeEach(async () => {
    await write("Journal/a.md", "old a\n");
    await write("Journal/b.md", "old b\n");
  });

  /** Moves of `a.md` that get in between every try. */
  function movesInBetween(): GitRunner {
    let moves = 0;
    return beforeReading(async () => {
      moves += 1;
      const places = ["Journal/a.md", "Journal/c.md"] as const;
      await (moves % 2 === 1 ? move(places[0], places[1]) : move(places[1], places[0]));
    });
  }

  test("moves to the device-only history with its last saved copy when it's held back", async () => {
    await save();
    await useSettings(isPrivate);
    await write("Journal/a.md", "new a\n");
    await write("Journal/b.md", "new b\n");
    expect(statuses(await save({}, movesInBetween()))).toEqual(["saved", "saved"]);
    expect(await savedNotes(main)).toEqual({});
    expect(await savedNotes(deviceOnly)).toEqual({
      "Journal/a.md": "old a\n",
      "Journal/b.md": "new b\n",
    });
    expect(await newestMessage(main)).toContain('{"rule":"moved-to-device-only","count":2}');
    // Only what belongs there was copied from the main history.
    expect((await everything(deviceOnly)).includes('"displayName"')).toBe(false);

    await save();
    expect(await savedNotes(deviceOnly)).toEqual({
      "Journal/b.md": "new b\n",
      "Journal/c.md": "new a\n",
    });
  });

  test("stays in the device-only history until it can be read, once it's public", async () => {
    await useSettings(isPrivate);
    await save();
    await useSettings(undefined);
    await write("Journal/a.md", "new a\n");
    expect(statuses(await save({}, movesInBetween()))).toEqual(["saved", "unchanged"]);
    expect(await savedNotes(main)).toEqual({ "Journal/b.md": "old b\n" });
    expect(await savedNotes(deviceOnly)).toEqual({
      "Journal/a.md": "old a\n",
      "Journal/b.md": "old b\n",
    });

    await save();
    await save();
    expect(await savedNotes(main)).toEqual({
      "Journal/b.md": "old b\n",
      "Journal/c.md": "new a\n",
    });
    expect(await savedNotes(deviceOnly)).toEqual({});
  });

  test.skipIf(!canLockFolders)(
    "keeps the newest copy when its folder was public for a while",
    async () => {
      await useSettings(isPrivate);
      await save();
      await useSettings(undefined);
      await write("Journal/a.md", "new a\n");
      await save();
      expect((await savedNotes(main))["Journal/a.md"]).toBe("new a\n");

      await useSettings(isPrivate);
      const file = join(nest.root, "Journal/a.md");
      await chmod(file, 0o000);
      try {
        await save();
        expect(await savedNotes(main)).toEqual({});
        expect(await savedNotes(deviceOnly)).toEqual({
          "Journal/a.md": "new a\n",
          "Journal/b.md": "old b\n",
        });
      } finally {
        await chmod(file, 0o644);
      }
    },
  );

  test.skipIf(!canLockFolders).each([
    ["file", "Journal/a.md", 0o644],
    ["folder", "Journal", 0o755],
  ])("isn't lost when its %s is unreadable", async (_, path, mode) => {
    const all = { "Journal/a.md": "old a\n", "Journal/b.md": "old b\n" };
    await save();
    await useSettings(isPrivate);
    await chmod(join(nest.root, path), 0o000);
    try {
      await save();
      expect(await savedNotes(main)).toEqual({});
      expect(await savedNotes(deviceOnly)).toEqual(all);
      await useSettings(undefined);
      await save();
      expect({ ...(await savedNotes(deviceOnly)), ...(await savedNotes(main)) }).toEqual(all);
    } finally {
      await chmod(join(nest.root, path), mode);
    }
    await save();
    await save();
    expect(await savedNotes(main)).toEqual(all);
    expect(await savedNotes(deviceOnly)).toEqual({});
  });

  test.skipIf(!canLockFolders)(
    "isn't lost when it becomes unreadable during the save",
    async () => {
      await save();
      await useSettings(isPrivate);
      const file = join(nest.root, "Journal/a.md");
      const git = beforeCommand("update-index", deviceOnly.gitDir, () => chmod(file, 0o000));
      try {
        expect(await save({}, git)).toMatchObject({
          warnings: [{ path: "Journal/a.md", reason: "unreadable" }],
        });
      } finally {
        await chmod(file, 0o644);
      }
      expect(await savedNotes(main)).toEqual({});
      expect(await savedNotes(deviceOnly)).toEqual({
        "Journal/a.md": "old a\n",
        "Journal/b.md": "old b\n",
      });
    },
  );

  test.each([1, 2])("isn't lost when writing version %d of the two fails", async (failing) => {
    await write("Plans/c.md", "old c\n");
    await write("Plans/d.md", "old d\n");
    await useSettings({ deviceOnlyFolders: ["Plans"] });
    await save();
    // Files go both ways in one save, and `a.md` has only its last saved copy.
    await useSettings(isPrivate);
    const moves = movesInBetween();
    let writes = 0;
    const git: GitRunner = {
      program: moves.program,
      run: async (args, options) => {
        if (args.includes("commit-tree") && ++writes === failing) throw new Error("simulated stop");
        return moves.run(args, options);
      },
    };
    await rejection(save({}, git));
    expect({ ...(await savedNotes(deviceOnly)), ...(await savedNotes(main)) }).toEqual({
      "Journal/a.md": "old a\n",
      "Journal/b.md": "old b\n",
      "Plans/c.md": "old c\n",
      "Plans/d.md": "old d\n",
    });
    await save();
    await save();
    expect(Object.keys(await savedNotes(main))).toEqual(["Plans/c.md", "Plans/d.md"]);
    expect(Object.keys(await savedNotes(deviceOnly))).toEqual(["Journal/b.md", "Journal/c.md"]);
  });
});

describe("a save that would expose private files", () => {
  const mistake =
    "Version history paused: `versionHistory` in `.nido/nest.json` has errors. Fix them to continue.";

  test.each([
    ["a wrong private folder", { deviceOnlyFolders: ["../Journal"] }, mistake],
    ["a wrong list of private folders", { deviceOnlyFolders: "Journal" }, mistake],
    ["settings that can't be read", ["Journal"], mistake],
    [
      "a private folder that's missing",
      { deviceOnlyFolders: ["Journal"] },
      "Version history paused: private folder `Journal` not found. Restore the folder, or update your private folders.",
    ],
  ])("saves nothing with %s", async (_, versionHistory, sentence) => {
    await write("journal/today.md", "private\n");
    await save({ paths: undefined });
    await write("a.md", "one\n");
    await useSettings(versionHistory);
    for (const paths of [undefined, ["a.md"]]) {
      const result = await save({ paths });
      if (result.status !== "paused") throw new Error(result.status);
      expect(savePauseText(result.pause)).toBe(sentence);
    }
    expect(await versionCount(main)).toBe(1);
  });

  test("goes on when only another setting is wrong", async () => {
    await useSettings({ sizeLimitMB: "big" });
    expect(statuses(await save())).toEqual(["saved", "absent"]);
  });
});

describe("a move during a save", () => {
  const id = createId();

  beforeEach(async () => {
    await write("tree/a.md", "a\n");
    await write("tree/b.txt", "b\n");
    await write("links.md", "[a](tree/a.md)\n");
    await write("other.md", "old\n");
    await record(id, "tree/b.txt");
    await save();
    await write("other.md", "new\n");
  });

  const beforeMove = {
    "links.md": "[a](tree/a.md)\n",
    "other.md": "new\n",
    "tree/a.md": "a\n",
    "tree/b.txt": "b\n",
  };
  const afterMove = {
    "links.md": "[a](moved/a.md)\n",
    "moved/a.md": "a\n",
    "moved/b.txt": "b\n",
    "other.md": "new\n",
  };
  const savedRecord = async (): Promise<unknown> =>
    JSON.parse((await savedBytes(main, `.nido/content/${id}.json`)).toString());

  test("is in the version as a whole when it ends in time", async () => {
    let moved = false;
    const git = beforeReading(async () => {
      if (!moved) await move("tree", "moved");
      moved = true;
    });
    expect(await save({}, git)).toMatchObject({ status: "done", heldBack: [] });
    expect(await savedNotes(main)).toEqual(afterMove);
    expect(await savedRecord()).toMatchObject({ path: "moved/b.txt" });
  });

  test("is left out as a whole when moves keep getting in between", async () => {
    let moves = 0;
    const git = beforeReading(async () => {
      moves += 1;
      await (moves % 2 === 1 ? move("tree", "moved") : move("moved", "tree"));
    });
    const result = await save({}, git);
    expect(moves).toBe(3);
    if (result.status !== "done") throw new Error(result.status);
    expect(result.heldBack.flatMap(({ paths }) => [...(paths ?? [])]).sort()).toEqual([
      "links.md",
      "moved",
      "tree",
    ]);
    expect(await savedNotes(main)).toEqual(beforeMove);
    expect(await savedRecord()).toMatchObject({ path: "tree/b.txt" });

    // The fourth move in a row gets in between the next save too, which then has it as a whole.
    let fourth = false;
    const once = beforeReading(async () => {
      if (!fourth) await move("moved", "tree");
      fourth = true;
    });
    await save({}, once);
    expect(await savedNotes(main)).toEqual(beforeMove);
    await move("tree", "moved");
    await save();
    expect(await savedNotes(main)).toEqual(afterMove);
  });

  /** A move that waits, with the copy made and the original still there, until `finish`. */
  async function pausedMove(): Promise<{ finish: () => Promise<void> }> {
    let go = () => {};
    let reached = () => {};
    const blocked = new Promise<void>((resolve) => (go = resolve));
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const fs: TransferFileSystem = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        if (/[ab]\.(md|txt)$/.test(path)) {
          reached();
          await blocked;
        }
        await nodeFileSystem.removeFile?.(path);
      },
    };
    const moving = move("tree", "moved", fs);
    await Promise.race([waiting, moving]);
    return {
      finish: async () => {
        go();
        await moving;
      },
    };
  }

  test("stops the save while it runs, also when it started during the save", async () => {
    let paused: Awaited<ReturnType<typeof pausedMove>> | undefined;
    const git = beforeReading(async () => {
      paused ??= await pausedMove();
    });
    try {
      const during = await save({}, git);
      if (during.status !== "change-running") throw new Error(during.status);
      expect(during.changes.map(({ paths }) => [...(paths ?? [])].sort())).toEqual([
        ["links.md", "moved", "tree"],
      ]);
      expect(statuses(await save({ paths: ["other.md"] }))).toBe("change-running");
      expect(await versionCount(main)).toBe(1);
    } finally {
      await paused?.finish();
    }
    await save();
    expect(await savedNotes(main)).toEqual(afterMove);
  });

  test("keeps only its own paths back once it counts as overdue", async () => {
    const paused = await pausedMove();
    try {
      const refused = await save();
      if (refused.status !== "change-running") throw new Error(refused.status);
      const overdueChanges = new Set(refused.changes.map((change) => change.id));
      const result = await save({ overdueChanges });
      expect(result).toMatchObject({ status: "done", heldBack: refused.changes });
      expect(await savedNotes(main)).toEqual(beforeMove);
      expect(await savedRecord()).toMatchObject({ path: "tree/b.txt" });
      expect((await savedPaths(main)).some((path) => path.startsWith(".nido/audit/"))).toBe(false);
    } finally {
      await paused.finish();
    }
    await save();
    expect(await savedNotes(main)).toEqual(afterMove);
  });

  test("saves nothing when a change that got in between doesn't name its paths", async () => {
    const git = beforeReading(() => write(`.nido/audit/deletes/${createId()}.json`, "{ damaged"));
    const result = await save({}, git);
    expect(result).toMatchObject({ status: "change-running", changes: [{ paths: null }] });
    expect(await versionCount(main)).toBe(1);
  });
});

describe("a change that no Nest turn shows", () => {
  const approve = (id: string) =>
    ({ confirmed: true, planId: id, authority: "local-scripted" }) as const;

  /** Nothing of the change is saved while it runs, also not once it counts as overdue. */
  async function expectNothingOfItSaved(
    nestRoot: string,
    history: HistoryPaths,
    before: Record<string, string>,
  ): Promise<void> {
    const versions = await versionCount(history);
    const refused = await save({ nestRoot });
    if (refused.status !== "change-running") throw new Error(refused.status);
    expect(await versionCount(history)).toBe(versions);
    await writeTestFile(nestRoot, "other.md", "new\n");
    const overdueChanges = new Set(refused.changes.map(({ id }) => id));
    expect((await save({ nestRoot, overdueChanges })).status).toBe("done");
    expect(await savedNotes(history)).toEqual({ ...before, "other.md": "new\n" });
  }

  test("a move between two Nests is in the versions of both as a whole", async () => {
    const work = await createTestNest(home, "Work");
    const workMain = nestHistoryPaths(home, work.id).main;
    await write("tree/a.md", "a\n");
    await write("tree/b.md", "b\n");
    await writeTestFile(work.root, "here.md", "here\n");
    const saveBoth = async () => {
      for (const nestRoot of [nest.root, work.root]) {
        expect((await save({ nestRoot })).status).toBe("done");
      }
    };
    await saveBoth();
    const plan = await planContentTransfer("move", nest.root, "tree", work.root, "arrived");
    let removed = 0;
    const fs: TransferFileSystem = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        // One original is gone and the other isn't.
        if (/[ab]\.md$/.test(path) && ++removed === 2) {
          await expectNothingOfItSaved(nest.root, main, {
            "tree/a.md": "a\n",
            "tree/b.md": "b\n",
          });
          await expectNothingOfItSaved(work.root, workMain, { "here.md": "here\n" });
        }
        await nodeFileSystem.removeFile?.(path);
      },
    };
    const moved = await executeContentTransfer(plan, approve(plan.id), { fs });
    if (moved.status !== "complete") throw new Error(JSON.stringify(moved));
    expect(removed).toBe(2);
    await saveBoth();
    expect(await savedNotes(main)).toEqual({ "other.md": "new\n" });
    expect(await savedNotes(workMain)).toEqual({
      "arrived/a.md": "a\n",
      "arrived/b.md": "b\n",
      "here.md": "here\n",
      "other.md": "new\n",
    });
    await checkHistory(context.git, workMain.gitDir);
  });

  test.each(["Personal", "Work"])(
    "an undo and a redo between two Nests, started in %s, are in both as a whole",
    async (from) => {
      const personal = await createTestNest(home, "personal");
      const work = await createTestNest(home, "work");
      await registerTestNests(home, [personal, work]);
      const both = [personal, work].map(({ root: nestRoot, id }) => ({
        nestRoot,
        history: nestHistoryPaths(home, id).main,
      }));
      const saveBoth = async () => {
        for (const { nestRoot } of both) {
          expect((await save({ nestRoot })).status).toBe("done");
        }
      };
      const notes = async () => Promise.all(both.map(({ history }) => savedNotes(history)));
      await writeTestFile(personal.root, "a.md", "new\n");
      await writeTestFile(personal.root, "links.md", "[a](a.md)\n");
      await writeTestFile(work.root, "b.md", "old\n");
      await saveBoth();
      const before = await notes();
      const plan = await planContentTransfer("move", personal.root, "a.md", work.root, "b.md", {
        ifTaken: "replace",
      });
      const moved = await executeContentTransfer(plan, approve(plan.id));
      if (moved.status !== "complete") throw new Error(JSON.stringify(moved));
      await saveBoth();
      const after = await notes();

      const nestRoot = from === "Personal" ? personal.root : work.root;
      const run = async (id: string) => {
        const saved = await notes();
        let steps = 0;
        const done = await undoChange(nestRoot, id, {
          authority: "local-scripted",
          homePath: home,
          aroundStep: async (_, runStep) => {
            steps += 1;
            if (steps === 2) {
              for (const [index, { nestRoot, history }] of both.entries()) {
                await expectNothingOfItSaved(nestRoot, history, saved[index] ?? {});
              }
            }
            return runStep();
          },
        });
        expect(steps).toBe(2);
        await saveBoth();
        return done.id;
      };
      const other = { "other.md": "new\n" };
      const undone = await run(plan.id);
      expect(await notes()).toEqual(before.map((files) => ({ ...files, ...other })));
      await run(undone);
      expect(await notes()).toEqual(after.map((files) => ({ ...files, ...other })));
      for (const { history } of both) await checkHistory(context.git, history.gitDir);
    },
  );

  test("an undo is in the version as a whole, also between two of its steps", async () => {
    await write("a.md", "new\n");
    await write("b.md", "old\n");
    await write("links.md", "[a](a.md)\n");
    const plan = await planContentTransfer("move", nest.root, "a.md", nest.root, "b.md", {
      ifTaken: "replace",
    });
    const moved = await executeContentTransfer(plan, approve(plan.id));
    if (moved.status !== "complete") throw new Error(JSON.stringify(moved));
    await save();
    const before = { "b.md": "new\n", "links.md": "[a](b.md)\n" };
    expect(await savedNotes(main)).toEqual(before);
    let steps = 0;
    await undoChange(nest.root, plan.id, {
      authority: "local-scripted",
      aroundStep: async (_, run) => {
        steps += 1;
        if (steps === 2) await expectNothingOfItSaved(nest.root, main, before);
        return run();
      },
    });
    expect(steps).toBe(2);
    await save();
    expect(await savedNotes(main)).toEqual({
      "a.md": "new\n",
      "b.md": "old\n",
      "links.md": "[a](a.md)\n",
      "other.md": "new\n",
    });
  });
});

describe("a cancelled save", () => {
  test.each(
    ["write-tree", "commit-tree", "update-ref"].flatMap((command) => [
      { command, history: "main" },
      { command, history: "device-only" },
    ]),
  )("still writes both versions once $command runs in the $history history", async (at) => {
    await useSettings({ deviceOnlyFolders: ["Journal"] });
    await write("a.md", "one\n");
    await write("Journal/x.md", "one\n");
    await save();
    await write("a.md", "two\n");
    await write("Journal/x.md", "two\n");
    const stop = new AbortController();
    const { gitDir } = at.history === "main" ? main : deviceOnly;
    const git = beforeCommand(at.command, gitDir, () => stop.abort(new Error("stop now")));
    expect(statuses(await save({ signal: stop.signal }, git))).toEqual(["saved", "saved"]);
    expect(stop.signal.aborted).toBe(true);
    expect(await savedNotes(main)).toEqual({ "a.md": "two\n" });
    expect(await savedNotes(deviceOnly)).toEqual({ "Journal/x.md": "two\n" });
  });

  test.each(["init", "update-index"])(
    "has already told where a damaged history went, also during %s",
    async (command) => {
      await write("a.md", "one\n");
      await save();
      await rm(join(main.gitDir, "HEAD"));
      const told: string[] = [];
      const stop = new AbortController();
      // `init` runs in a folder beside the history.
      const git: GitRunner = {
        program: context.git.program,
        run: (args, options) => {
          if (args.includes(command)) stop.abort(new Error("stop now"));
          return context.git.run(args, options);
        },
      };
      const onSetAside = (path: string) => told.push(path);
      const failed = save({ signal: stop.signal, onSetAside }, git);
      expect(String(await rejection(failed))).toContain("stop now");
      expect(told).toEqual([`${main.gitDir}.damaged-20261110T093000Z`]);
      expect(await save({ onSetAside })).toMatchObject({ status: "done", setAside: [] });
      expect(told).toHaveLength(1);
    },
  );

  test("leaves the last version as it was, and nothing of it is in the next one", async () => {
    await write("a.md", "one\n");
    await write("b.md", "one\n");
    await save();
    await write("b.md", "cancelled\n");
    const stop = new AbortController();
    const git = beforeReading(async () => stop.abort(new Error("stop now")));
    expect(await rejection(save({ signal: stop.signal }, git))).toEqual(new Error("stop now"));
    expect(await versionCount(main)).toBe(1);

    await write("a.md", "two\n");
    await save({ paths: ["a.md"] });
    expect(await savedNotes(main)).toEqual({ "a.md": "two\n", "b.md": "one\n" });
  });

  test("stops at a time limit, also while it waits for another save", async () => {
    await write("a.md", "one\n");
    let limited: Promise<unknown> | undefined;
    const git = beforeReading(async () => {
      limited ??= rejection(save({ signal: AbortSignal.timeout(50) }));
      expect(await limited).toMatchObject({ name: "TimeoutError" });
    });
    expect(statuses(await save({}, git))).toEqual(["saved", "absent"]);
    expect(existsSync(join(versioningRoot(home), "nests", nest.id, "history.lock"))).toBe(false);
  });
});

describe("the free space on the disk", () => {
  const KEEP = 500 * 1024 ** 2;
  const useFreeBytes = (free: number | null) => {
    context = { ...context, freeBytes: async () => free };
  };
  const looseObjects = async () =>
    /^count: \d+/m.exec(
      (await context.git.run(["count-objects", "-v"], { gitDir: main.gitDir })).stdout.toString(),
    )?.[0];

  test("needs room for new and changed files plus 500 MB, before it writes anything", async () => {
    await write("large.txt", "x".repeat(100_000));
    await write("a.txt", "one");
    await save();
    const before = await looseObjects();

    // Files that didn't change don't count, in a whole and in a limited save.
    useFreeBytes(KEEP + 5000);
    await write("a.txt", "x".repeat(5000));
    expect(statuses(await save())).toEqual(["saved", "absent"]);
    await write("a.txt", "y".repeat(5000));
    expect(statuses(await save({ paths: ["a.txt", "large.txt"] }))).toEqual(["saved", "absent"]);

    const saved = await looseObjects();
    expect(saved).not.toBe(before);
    await write("a.txt", "z".repeat(5001));
    for (const paths of [undefined, ["a.txt"]]) {
      expect(await rejection(save({ paths }))).toMatchObject({ code: "storage-full" });
    }
    expect(await looseObjects()).toBe(saved);
    expect(await versionCount(main)).toBe(3);

    useFreeBytes(null);
    expect(statuses(await save())).toEqual(["saved", "absent"]);
  });

  test("many files that fit one by one can be too much together", async () => {
    for (let count = 0; count < 20; count += 1) await write(`${count}.txt`, "x".repeat(1000));
    useFreeBytes(KEEP + 15_000);
    expect(await rejection(save())).toMatchObject({ code: "storage-full" });
    expect(await looseObjects()).toBe("count: 0");
  });

  test("doesn't count saved files again when the index is lost", async () => {
    await write("large.txt", "x".repeat(100_000));
    await save();
    const folder = join(main.indexBase, "..");
    for (const name of await readdir(folder)) {
      if (name.startsWith("main.index.")) await rm(join(folder, name));
    }
    await write("a.txt", "one");
    useFreeBytes(KEEP + 5000);
    expect(statuses(await save())).toEqual(["saved", "absent"]);
  });
});
