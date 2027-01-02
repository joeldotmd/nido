import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  createNidoPageDocument,
  nestChangesPath,
  promoteProjectRoot,
  takeNestTurn,
  type NestTurn,
} from "@nido/core";
import { buildSampleHome, killedUndo } from "@nido/core/testing";
import {
  runCreateField,
  runCreateView,
  runDeleteSetting,
  runRenameSetting,
} from "./commands/collection-setup.js";
import { runIdentifyCommand } from "./commands/content-catalog.js";
import { runCreateFilesystemCommand } from "./commands/content-filesystem.js";
import {
  runConvertContentCommand,
  runCreateChildPageCommand,
  runCreatePageCommand,
} from "./commands/content-page.js";
import { runCreateProjectCommand } from "./commands/content-project.js";
import { runContentTransferCommand } from "./commands/content-transfer.js";
import { runDelete } from "./commands/delete.js";
import { runSetCommand, runUnsetCommand } from "./commands/fields.js";
import { runRenameCommand } from "./commands/rename.js";
import { runRecoverCommand } from "./commands/transfer-recover.js";
import { runTrashAdd, runTrashEmpty, runTrashRestore } from "./commands/trash.js";
import { runUndoCommand } from "./commands/undo.js";
import { turnsIn } from "./nest-turn.js";
import { configureCliColor } from "./ui/style.js";

let root = "";
let home = "";
let nest = "";
let other = "";
let out: string[] = [];
let err: string[] = [];

const print = (line: string) => void out.push(line);
const printError = (line: string) => void err.push(line);

beforeEach(async () => {
  configureCliColor("never");
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-cli-turns-")));
  const sample = await buildSampleHome(join(root, "sample"), { variant: "full" });
  home = sample.homePath;
  nest = sample.nests[0]!.path;
  other = sample.nests[1]!.path;
  out = [];
  err = [];
  await mkdir(join(nest, "turns"));
  for (const name of ["a", "b", "c", "d", "e", "f"]) {
    await writeFile(join(nest, `turns/${name}.txt`), name);
  }
  await mkdir(join(nest, "turns/note"));
  await writeFile(join(nest, "turns/note/page.md"), createNidoPageDocument(createId(), "# Note\n"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const hold = (nestRoot: string, turn: NestTurn = { kind: "alone" }) =>
  takeNestTurn(nestRoot, turn, { what: turn.kind === "receive" ? "upload" : "change" });

/** Return true when the waiting ticket appears, or false if the command finishes first. */
async function waits(nestRoot: string, command: Promise<unknown>): Promise<boolean> {
  let finished = false;
  const settled = () => (finished = true);
  command.then(settled, settled);
  while (!finished) {
    const names = await readdir(nestChangesPath(nestRoot));
    if (names.some((name) => name.endsWith(".waiting.json"))) return true;
    await Bun.sleep(10);
  }
  return false;
}

const changeId = () => /nido undo ([0-9a-f-]{36})/u.exec(out.join("\n"))![1]!;

test("every command that runs an action waits for its turn in the Nest", async () => {
  const io = { print, printError };
  const inNest = { ...io, cwd: nest, rootPath: nest, nestRootPath: nest, homePath: home };
  const asks = { interactive: true, confirm: async () => true, askIfTaken: async () => null };
  const transfer = (kind: "move" | "copy", from: string, to: string) =>
    runContentTransferCommand(kind, from, to, { ...inNest, sourceCwd: nest }, { yes: true });

  await transfer("move", "turns/b.txt", "turns/moved-b.txt");
  const undoId = changeId();
  out = [];
  await transfer("move", "turns/c.txt", "turns/moved-c.txt");
  const undo = { homePath: home, at: "copyFileExclusive" } as const;
  const recoverId = await killedUndo(nest, changeId(), undo);

  const commands: [string, () => Promise<boolean>][] = [
    ["move", () => transfer("move", "turns/a.txt", "turns/moved-a.txt")],
    ["copy", () => transfer("copy", "turns/d.txt", "turns/copied-d.txt")],
    ["rename", () => runRenameCommand("turns/note", "Renamed", inNest)],
    ["undo", () => runUndoCommand(undoId, inNest)],
    ["recover", () => runRecoverCommand(recoverId, inNest)],
    ["trash add", () => runTrashAdd("turns/e.txt", inNest)],
    ["trash restore", () => runTrashRestore("turns/e.txt", undefined, { ...inNest, ...asks })],
    ["trash add again", () => runTrashAdd("turns/e.txt", inNest)],
    ["trash empty", () => runTrashEmpty({ ...inNest, ...asks })],
    ["delete", () => runDelete("turns/f.txt", { trashed: false }, { ...inNest, ...asks })],
    ["create folder", () => runCreateFilesystemCommand("container", "turns/new", inNest)],
    ["create page", () => runCreatePageCommand("turns/New page", inNest)],
    ["create child page", () => runCreateChildPageCommand("turns/moved.md", "Child", inNest)],
    ["create project", () => runCreateProjectCommand("turns/New project", "general", inNest)],
    // Even when the command runs from the Home, it needs a turn in the Nest where it
    // creates the file.
    ["create from Home", () => runCreateFilesystemCommand("file", fromHome, atHome)],
  ];
  const atHome = { ...io, rootPath: home };
  const fromHome = join(nest.slice(home.length + 1), "turns/from-home.txt");
  await writeFile(join(nest, "turns/moved.md"), "# Moved\n");

  for (const [name, run] of commands) {
    err = [];
    const held = await hold(nest);
    const command = run();
    const waited = await waits(nest, command).finally(() => held.release());
    expect([name, waited, await command, err]).toEqual([name, true, true, []]);
  }
}, 60_000);

test("identify, convert, set, unset, and the field and view commands wait for their turn in the Nest", async () => {
  const deps = { print, printError, cwd: nest, rootPath: nest };
  const yes = { yes: true };
  await mkdir(join(nest, "turns/plain"));
  await mkdir(join(nest, "turns/work"));
  const place = "turns/note";
  const commands: [string, () => Promise<boolean>][] = [
    ["identify", () => runIdentifyCommand("turns/a.txt", deps)],
    ["convert to page", () => runConvertContentCommand("turns/plain", "page", deps)],
    ["convert to project", () => runConvertContentCommand("turns/work", "project", deps)],
    ["convert a page", () => runConvertContentCommand("turns/plain", "project", deps)],
    ["create field", () => runCreateField(place, "Stage", "text", [], {}, deps)],
    ["rename field", () => runRenameSetting("field", place, "Stage", "Step", yes, deps)],
    ["delete field", () => runDeleteSetting("field", place, "Step", yes, deps)],
    ["create view", () => runCreateView(place, "Board", "table", {}, deps)],
    ["rename view", () => runRenameSetting("view", place, "Board", "Plan", yes, deps)],
    ["delete view", () => runDeleteSetting("view", place, "Plan", yes, deps)],
    ["set", () => runSetCommand(`${place}/page.md`, "Owner", ["Ada"], deps)],
    ["unset", () => runUnsetCommand(`${place}/page.md`, "Owner", deps)],
  ];
  await mkdir(join(nest, place, "inside"));
  await writeFile(
    join(nest, place, "inside/page.md"),
    createNidoPageDocument(createId(), "# Inside\n"),
  );
  for (const [name, run] of commands) {
    err = [];
    const held = await hold(nest);
    const command = run();
    const waited = await waits(nest, command).finally(() => held.release());
    expect([name, waited, await command, err]).toEqual([name, true, true, []]);
  }
}, 60_000);

test("set keeps edits made while the command waits for its turn", async () => {
  const page = join(nest, "turns/note/page.md");
  const held = await hold(nest);
  const command = runSetCommand("turns/note", "Owner", ["Ada"], { cwd: nest, print, printError });
  const waited = await waits(nest, command);
  await writeFile(page, `${await readFile(page, "utf8")}Added meanwhile\n`);
  await held.release();
  expect([waited, await command, err]).toEqual([true, true, []]);
  const text = await readFile(page, "utf8");
  expect(text).toContain("Owner: Ada");
  expect(text).toContain("Added meanwhile");
});

test("convert blocks saves until it finishes, but not uploads", async () => {
  const page = join(nest, "turns/note/page.md");
  const converting = Promise.withResolvers<void>();
  const save = async () => {
    const turn = await takeNestTurn(nest, { kind: "together" }, { what: "save" });
    await writeFile(page, `${await readFile(page, "utf8")}Saved meanwhile\n`);
    await turn.release();
  };
  let saving: Promise<void> | undefined;
  const saveWaited = converting.promise.then(async () => {
    const upload = await hold(nest, { kind: "receive", folder: "turns/note" });
    await upload.release();
    saving = save();
    return waits(nest, saving);
  });
  const converted = await runConvertContentCommand("turns/note", "project", {
    rootPath: nest,
    print,
    printError,
    convertProject: async (...args) => {
      converting.resolve();
      await saveWaited;
      return promoteProjectRoot(...args);
    },
  });
  expect([converted, await saveWaited, err]).toEqual([true, true, []]);
  await saving;
  const text = await readFile(page, "utf8");
  expect(text).toContain("role: project");
  expect(text).toContain("Saved meanwhile");
});

test("reports the wait once and times out before the action starts", async () => {
  const limits = { maxWaitMs: 300, quietWaitMs: 0, printError };
  let ran = false;
  const task = async () => void (ran = true);
  const held = await hold(nest);
  const inTurn = turnsIn({ nestRoot: nest, doing: "undo", ...limits });
  await expect(inTurn({ kind: "together" }, task)).rejects.toThrow(
    "Unable to undo: another change is still running in this Nest. Try again in a moment.",
  );
  await held.release();
  expect(err).toEqual(["Waiting for other changes to finish."]);

  // The action names `trip` relative to `turns`. It must wait for the upload into
  // `turns/trip/photos`.
  const upload = await hold(nest, { kind: "receive", folder: "turns/trip/photos" });
  const fromFolder = turnsIn({
    nestRoot: nest,
    folder: join(nest, "turns"),
    doing: "create `Day 1`",
    ...limits,
  });
  await expect(fromFolder({ kind: "alone", paths: () => ["trip"] }, task)).rejects.toThrow(
    "Unable to create `Day 1`: an upload is still running in this Nest. Try again in a moment.",
  );
  expect(ran).toBe(false);
  await fromFolder({ kind: "alone", paths: () => ["elsewhere"] }, task);
  await upload.release();
  expect(ran).toBe(true);
});

test("waits for both Nests and releases both turns after the change", async () => {
  const limits = { maxWaitMs: 300, quietWaitMs: 0, printError };
  const inTurn = turnsIn({ nestRoot: nest, doing: "move `a.txt`", ...limits });
  const turn = {
    kind: "alone" as const,
    paths: () => ["a.txt"],
    other: { nestRoot: other, paths: () => ["a.txt"] },
  };
  for (const busy of [nest, other]) {
    const held = await hold(busy);
    await expect(inTurn(turn, async () => undefined)).rejects.toThrow(
      "Unable to move `a.txt`: another change is still running in one of these Nests. Try again in a moment.",
    );
    await held.release();
  }
  expect(await inTurn(turn, async () => "ran")).toBe("ran");
  for (const path of [nest, other]) {
    const names = await readdir(nestChangesPath(path));
    expect(names.filter((name) => name.endsWith(".json"))).toEqual([]);
  }
});

test("runs the task only once if Core can't write a turn ticket and the task fails", async () => {
  await rm(join(nest, ".nido/catalog"), { recursive: true, force: true });
  await writeFile(join(nest, ".nido/catalog"), "");
  const inTurn = turnsIn({ nestRoot: nest, doing: "undo", printError });
  let runs = 0;
  const failing = inTurn({ kind: "together" }, async () => {
    runs += 1;
    throw new Error("failed");
  });
  await expect(failing).rejects.toThrow("failed");
  expect(runs).toBe(1);
  expect(existsSync(join(nest, ".nido/catalog/changes"))).toBe(false);
});
