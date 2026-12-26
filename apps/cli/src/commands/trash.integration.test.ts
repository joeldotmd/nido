import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { listTrash, moveToTrash, updateSettings } from "@nido/core";
import {
  buildSampleHome,
  temporaryLocatorEnv,
  useTemporaryHome,
  type SampleNest,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import {
  formatTrashSize,
  runTrashAdd,
  runTrashList,
  runTrashRestore,
  type TrashRestoreChoice,
} from "./trash.js";

const CLI = resolve(import.meta.dir, "..", "index.ts");
const RED = "\u001B[31m";

let root = "";
let nest: SampleNest;
let env: Record<string, string> = {};
let homePath = "";

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-trash-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!;
  homePath = home.homePath;
  await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "x".repeat(184_000));
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  configureCliColor("never");
  await rm(root, { recursive: true, force: true });
});

/** The line after a restore, with the restore's own ID. */
const UNDO_LINE = expect.stringMatching(/^Run `nido undo [0-9a-f-]{36}` to undo it\.$/);

async function run(
  command: (deps: Parameters<typeof runTrashList>[0]) => Promise<boolean>,
  cwd = nest.path,
) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await command({
    cwd,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    iconMode: "ascii",
    platform: "linux",
    now: new Date("2026-12-09T12:00:00Z"),
    timeZone: "UTC",
    env,
  });
  return { ok, out, err };
}

describe("nido trash add", () => {
  test("moves the item and prints the path as typed", async () => {
    const result = await run((deps) => runTrashAdd("inbox/boarding-pass.pdf", deps));

    const [entry] = await listTrash(nest.path);
    expect(result).toEqual({
      ok: true,
      out: [
        "Moved `inbox/boarding-pass.pdf` to trash",
        `Run \`nido undo ${entry!.id}\` to undo it.`,
      ],
      err: [],
    });
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
    expect(entry).toMatchObject({ path: "inbox/boarding-pass.pdf" });
  });

  test("prints Core's sentence in red for a missing item", async () => {
    configureCliColor("always");
    const result = await run((deps) => runTrashAdd("inbox/gone.pdf", deps));

    expect(result.ok).toBe(false);
    expect(result.out).toEqual([]);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toStartWith(RED);
    expect(result.err[0]).toContain(
      "Unable to move `inbox/gone.pdf` to trash: it was moved or deleted.",
    );
  });

  test("refuses a path outside the Nest, naming it as typed", async () => {
    const result = await run((deps) => runTrashAdd("../outside.txt", deps));

    expect(result).toEqual({
      ok: false,
      out: [],
      err: ["Unable to move `../outside.txt` to trash: it's outside this Nest."],
    });
  });

  test("refuses, naming the path, outside every Nest", async () => {
    const outside = join(root, "elsewhere");
    await mkdir(outside);

    expect(await run((deps) => runTrashAdd("inbox/boarding-pass.pdf", deps), outside)).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to move `inbox/boarding-pass.pdf` to trash: the current path isn't inside a registered Nido Nest.",
      ],
    });
  });

  test("runs with no terminal, asking nothing, and exits 0, from --nest", async () => {
    const outside = join(root, "elsewhere");
    await mkdir(outside);
    const child = spawnSync(
      process.execPath,
      [CLI, "trash", "add", "inbox/boarding-pass.pdf", "--nest", nest.displayName],
      {
        cwd: outside,
        env: { ...process.env, ...env, NO_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      },
    );

    expect(child.stderr).toBe("");
    expect(child.stdout).toStartWith("Moved `inbox/boarding-pass.pdf` to trash\n");
    expect(child.status).toBe(0);
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
  });

  test("exits 1 with no terminal when the item is missing", async () => {
    const child = spawnSync(process.execPath, [CLI, "trash", "add", "inbox/gone.pdf"], {
      cwd: nest.path,
      env: { ...process.env, ...env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });

    expect(child.stderr.trim()).toBe(
      "Unable to move `inbox/gone.pdf` to trash: it was moved or deleted.",
    );
    expect(child.status).toBe(1);
  });
});

describe("nido trash list", () => {
  test("says the trash is empty", async () => {
    expect(await run(runTrashList)).toEqual({ ok: true, out: ["Trash is empty"], err: [] });
  });

  test("refuses outside every Nest", async () => {
    const outside = join(root, "elsewhere");
    await mkdir(outside);

    expect(await run(runTrashList, outside)).toEqual({
      ok: false,
      out: [],
      err: ["Unable to list trash: the current path is outside a registered Nido Nest."],
    });
  });

  test("prints a row for each item, newest first, with the Nest's top as the current path and a damaged one's location unknown", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", {
      authority: "local-cli",
      now: () => new Date("2026-12-09T09:14:03Z"),
    });
    const folder = await moveToTrash(nest.path, "inbox", {
      authority: "local-cli",
      now: () => new Date("2026-12-06T10:00:00Z"),
    });
    const damaged = await moveToTrash(nest.path, "resources", {
      authority: "local-cli",
      now: () => new Date("2026-11-30T10:00:00Z"),
    });
    await writeFile(join(nest.path, ".nido/trash", damaged.id, "entry.json"), "damaged");

    const { ok, out, err } = await run(runTrashList);

    expect(ok).toBe(true);
    expect(err).toEqual([]);
    expect(out).toEqual([
      `[F]  boarding-pass.pdf  (File)       inbox             Today, 9:14 AM  30d  184 kB`,
      `[D]  inbox              (Directory)  . (Current path)  Dec 6, 2026     27d  ${formatTrashSize(folder.size)}`,
      "[D]  resources          (Directory)  Unknown           —               —    —",
    ]);
  });

  test("shows the time left in its compact form, rounded up: days, hours, minutes, less than a minute, overdue", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const ago = (ms: number) => () => new Date(now.getTime() - ms);
    const day = 24 * 60 * 60 * 1000;
    for (const [name, left] of [
      ["a.txt", 23 * 60 * 60 * 1000 + 30 * 60 * 1000],
      ["b.txt", 4 * 60 * 60 * 1000 + 60 * 1000],
      ["c.txt", 59 * 60 * 1000 + 30 * 1000],
      ["d.txt", 39 * 60 * 1000 + 1000],
      ["e.txt", 30 * 1000],
      ["f.txt", -1000],
    ] as const) {
      await writeFile(join(nest.path, name), name);
      await moveToTrash(nest.path, name, { authority: "local-cli", now: ago(7 * day - left) });
    }
    await updateSettings(homePath, { set: { "trash.retention": "7-days" } });

    const { out } = await run(runTrashList);

    expect(out.map((line) => line.split(/\s{2,}/)[5])).toEqual([
      "1d",
      "5h",
      "1h",
      "40m",
      "<1m",
      "Overdue",
    ]);
  });

  test("leaves out the Time left cell when items stay until deleted", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", {
      authority: "local-cli",
      now: () => new Date("2026-12-09T09:14:03Z"),
    });
    await updateSettings(homePath, { set: { "trash.retention": "never" } });

    expect((await run(runTrashList)).out).toEqual([
      "[F]  boarding-pass.pdf  (File)  inbox  Today, 9:14 AM  184 kB",
    ]);
  });
});

describe("nido trash list -t", () => {
  test("lists only what that list's Trash shows, and names the list when it has nothing", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", { authority: "local-cli" });
    expect(await run((deps) => runTrashList(deps, "pages"))).toEqual({
      ok: true,
      out: ["No Pages in the trash"],
      err: [],
    });

    await moveToTrash(nest.path, "areas/health", { authority: "local-cli" });
    await moveToTrash(nest.path, "projects/general-project", { authority: "local-cli" });
    const pages = await run((deps) => runTrashList(deps, "pages"));
    expect(pages.out.map((line) => line.split(/\s+/)[1])).toEqual(["general-project", "health"]);
    const projects = await run((deps) => runTrashList(deps, "projects"));
    expect(projects.out.map((line) => line.split(/\s+/)[1])).toEqual(["general-project"]);
  });
});

describe("nido trash restore", () => {
  const trashDraft = async () => {
    await writeFile(join(nest.path, "inbox/draft-letter"), "draft");
    await moveToTrash(nest.path, "inbox/draft-letter", { authority: "local-cli" });
    await writeFile(join(nest.path, "inbox/draft-letter"), "another draft");
  };
  const restore = (
    path: string,
    ifTaken?: TrashRestoreChoice,
    answer?: TrashRestoreChoice | null,
  ) => {
    const asked: string[] = [];
    const result = run((deps) =>
      runTrashRestore(path, ifTaken, {
        ...deps,
        interactive: answer !== undefined,
        askIfTaken: async (line) => {
          asked.push(line);
          return answer ?? null;
        },
      }),
    );
    return result.then((value) => ({ ...value, asked }));
  };
  const draft = () => readFile(join(nest.path, "inbox/draft-letter"), "utf8");

  test("restores the item and prints its path", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", { authority: "local-cli" });

    const result = await restore("inbox/boarding-pass.pdf");

    expect(result).toMatchObject({
      ok: true,
      out: ["Restored `inbox/boarding-pass.pdf`", UNDO_LINE],
      err: [],
      asked: [],
    });
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("with --keep-both, prints where it came back", async () => {
    await trashDraft();
    const result = await restore("inbox/draft-letter", "keep-both");
    expect(result.out).toEqual(["Restored as `inbox/draft-letter (restored)`", UNDO_LINE]);
    expect(await draft()).toBe("another draft");
  });

  test("with --replace, prints both things that happened", async () => {
    await trashDraft();
    const result = await restore("inbox/draft-letter", "replace");
    expect(result.out).toEqual([
      "Moved `inbox/draft-letter` to trash",
      "Restored `inbox/draft-letter`",
      UNDO_LINE,
    ]);
    expect(await draft()).toBe("draft");
  });

  test("in a terminal, asks under the taken name and does what is chosen", async () => {
    await trashDraft();
    const kept = await restore("inbox/draft-letter", undefined, "keep-both");
    expect(kept.asked).toEqual(["“draft-letter” already exists in `inbox`."]);
    expect(kept.out).toEqual(["Restored as `inbox/draft-letter (restored)`", UNDO_LINE]);

    await trashDraft();
    const replaced = await restore("inbox/draft-letter", undefined, "replace");
    expect(replaced.out).toEqual([
      "Moved `inbox/draft-letter` to trash",
      "Restored `inbox/draft-letter`",
      UNDO_LINE,
    ]);
    expect(await draft()).toBe("draft");
  });

  test("under the Duplicate names setting's Keep both, comes back beside the other without asking", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
    await trashDraft();
    const inTerminal = await restore("inbox/draft-letter", undefined, null);
    expect(inTerminal).toMatchObject({
      ok: true,
      out: ["Restored as `inbox/draft-letter (restored)`", UNDO_LINE],
      asked: [],
    });

    await trashDraft();
    const child = spawnSync(process.execPath, [CLI, "trash", "restore", "inbox/draft-letter"], {
      cwd: nest.path,
      env: { ...process.env, ...env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    expect(child.stdout.trim().split("\n")).toEqual([
      "Restored as `inbox/draft-letter (restored 2)`",
      UNDO_LINE,
    ]);
    expect(child.status).toBe(0);
    expect(await draft()).toBe("another draft");
  });

  test("under the Duplicate names setting's Replace, sends the other to trash without asking", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
    await trashDraft();
    const inTerminal = await restore("inbox/draft-letter", undefined, null);
    expect(inTerminal).toMatchObject({
      ok: true,
      out: ["Moved `inbox/draft-letter` to trash", "Restored `inbox/draft-letter`", UNDO_LINE],
      asked: [],
    });
    expect(await draft()).toBe("draft");

    await trashDraft();
    const child = spawnSync(process.execPath, [CLI, "trash", "restore", "inbox/draft-letter"], {
      cwd: nest.path,
      env: { ...process.env, ...env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    expect(child.stdout.trim().split("\n")).toEqual([
      "Moved `inbox/draft-letter` to trash",
      "Restored `inbox/draft-letter`",
      UNDO_LINE,
    ]);
    expect(child.status).toBe(0);
    expect(await draft()).toBe("draft");
  });

  test("a flag wins over the setting's Keep both", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
    await trashDraft();
    const result = await restore("inbox/draft-letter", "replace");
    expect(result.out).toEqual([
      "Moved `inbox/draft-letter` to trash",
      "Restored `inbox/draft-letter`",
      UNDO_LINE,
    ]);
  });

  test("in a terminal, Cancel changes nothing, prints nothing, and succeeds", async () => {
    await trashDraft();
    const before = await listTrash(nest.path);

    const result = await restore("inbox/draft-letter", undefined, null);

    expect(result).toMatchObject({ ok: true, out: [], err: [] });
    expect(result.asked).toHaveLength(1);
    expect(await draft()).toBe("another draft");
    expect(await listTrash(nest.path)).toEqual(before);
  });

  test("with no terminal and a taken name, prints two red lines, exits 1 and changes nothing", async () => {
    await trashDraft();
    const before = await listTrash(nest.path);
    const child = spawnSync(process.execPath, [CLI, "trash", "restore", "inbox/draft-letter"], {
      cwd: nest.path,
      env: { ...process.env, ...env, FORCE_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });

    const lines = child.stderr.trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toContain(RED);
    expect(child.stderr).toContain(
      "Unable to restore `inbox/draft-letter`: “draft-letter” already exists in `inbox`.",
    );
    expect(child.stderr).toContain("Add `--keep-both` or `--replace`.");
    expect(child.stdout).toBe("");
    expect(child.status).toBe(1);
    expect(await draft()).toBe("another draft");
    expect(await listTrash(nest.path)).toEqual(before);
  });

  test("prints Core's sentence in red when nothing came from the path", async () => {
    configureCliColor("always");
    const result = await restore("inbox/gone.pdf");

    expect(result.ok).toBe(false);
    expect(result.err[0]).toStartWith(RED);
    expect(result.err[0]).toContain("Unable to restore `inbox/gone.pdf`: not found in trash");
  });

  test("says the current path is outside a Nest when no Nest holds it", async () => {
    const outside = join(root, "elsewhere");
    await mkdir(outside);
    const err: string[] = [];

    const ok = await runTrashRestore("inbox/gone.pdf", undefined, {
      cwd: outside,
      print: () => {},
      printError: (line) => err.push(line),
      interactive: false,
      askIfTaken: async () => null,
    });

    expect(ok).toBe(false);
    expect(err).toEqual([
      "Unable to restore `inbox/gone.pdf`: the current path is outside a registered Nido Nest.",
    ]);
  });
});
