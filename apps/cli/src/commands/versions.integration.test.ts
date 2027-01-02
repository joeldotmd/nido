import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createId, type DaemonHealth } from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { type HistoryStatus, measureFirstVersion } from "@nido/core/versioning";
import { configureCliColor } from "../ui/style.js";
import {
  runVersions,
  type VersionsAction,
  type VersionsCommandDeps,
  type VersionsOptions,
} from "./versions.js";

const GB = 1024 ** 3;
const NOW = new Date("2026-11-10T09:30:00.000Z");
const MONITOR_STOPPED =
  "Version history paused: the background monitor isn't running. Run `nido daemon restart` to continue.";

let root: string;
let home: string;
let nest: string;
let nestId: string;
let env: Record<string, string>;
/** What each test changes about the computer. */
let deps: Partial<VersionsCommandDeps>;

const write = async (folder: string, path: string, content: string) => {
  const file = join(folder, ...path.split("/"));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
};
const nestFile = () => join(nest, ".nido", "nest.json");
const savedSettings = async () =>
  Object(JSON.parse(await readFile(nestFile(), "utf8"))).versionHistory;

async function useHistory(versionHistory: unknown): Promise<void> {
  const record = { version: 1, id: nestId, displayName: "Personal", purpose: "personal" };
  await write(nest, ".nido/nest.json", JSON.stringify({ ...record, versionHistory }, null, 2));
  await utimes(nestFile(), NOW, NOW);
}

const health = (pid: number, startedAt = NOW): DaemonHealth => ({
  schema: "nido.daemon-health.v1",
  homePath: home,
  pid,
  state: "running",
  startedAt: startedAt.toISOString(),
  updatedAt: startedAt.toISOString(),
  nests: [],
});
/** This process stands in for the monitor. */
const running = async () => ({ state: "running" as const, health: health(process.pid) });

const lock = (changes: Record<string, unknown>) =>
  write(
    home,
    ".nido/versioning/writer.lock",
    JSON.stringify({
      token: "one",
      pid: process.pid,
      startedAt: NOW.toISOString(),
      computer: new Bun.CryptoHasher("sha256")
        .update(`${process.platform}\0${hostname()}`)
        .digest("hex"),
      deviceId: createId(),
      deviceName: "studio",
      ...changes,
    }),
  );

const useStatus = (changes: Partial<HistoryStatus>) =>
  write(
    home,
    `.nido/versioning/status/${nestId}.json`,
    JSON.stringify({
      schema: "nido.history-status.v1",
      nestId,
      updatedAt: NOW.toISOString(),
      state: "saved",
      lastSavedAt: "2026-11-10T09:27:00.000Z",
      unsavedSince: null,
      nextSaveAt: null,
      pause: null,
      notices: [],
      ...changes,
    }),
  );

beforeEach(async () => {
  configureCliColor("never");
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-cli-versions-")));
  home = join(root, "home");
  nest = join(home, "nests", "personal");
  nestId = createId();
  const nests = [{ id: nestId, slug: "personal", path: "nests/personal" }];
  await write(home, ".nido/home.json", JSON.stringify({ version: 1, nests }));
  await useHistory(undefined);
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home);
  deps = {};
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function run(action: VersionsAction, options: Partial<VersionsOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runVersions(
    action,
    { yes: false, excluded: false, nest: null, ...options },
    {
      cwd: nest,
      env,
      print: (line) => out.push(line),
      printError: (line) => err.push(line),
      interactive: false,
      confirm: () => Promise.reject(new Error("It may not ask")),
      now: () => NOW,
      freeBytes: async () => 100 * GB,
      measure: async () => ({ files: 11_544, bytes: 1.4 * GB }),
      monitor: running,
      accountOf: async () => ({ id: process.getuid?.() ?? 0, name: "monitor" }),
      ...deps,
    },
  );
  return { ok, out, err };
}
const printed = (...out: string[]) => ({ ok: true, out, err: [] });
const refused = (...err: string[]) => ({ ok: false, out: [], err });

describe("nido versions on", () => {
  test("counts what a save would take, and turns it on", async () => {
    await write(nest, "a.txt", "one");
    await write(nest, "node_modules/b.txt", "two");
    deps.measure = measureFirstVersion;
    expect(await run("on")).toEqual(
      printed("Version history is on for `Personal`. Saving the first version: 2 files (1 KB)."),
    );
    expect(await savedSettings()).toEqual({ enabled: true });
    expect(await run("on")).toEqual(printed("Version history is already on for `Personal`."));
    deps.monitor = async () => ({ state: "stopped", health: null });
    expect(await run("on")).toEqual(
      printed("Version history is already on for `Personal`.", MONITOR_STOPPED),
    );
  });

  test("asks before a large first version, and No changes nothing", async () => {
    const asked: string[] = [];
    let answer = false;
    deps = {
      interactive: true,
      freeBytes: async () => 7.45 * GB,
      confirm: async (line) => {
        asked.push(line);
        return answer;
      },
    };
    expect(await run("on")).toEqual(printed());
    expect(await savedSettings()).toBeUndefined();
    answer = true;
    expect((await run("on")).out[0]).toBe(
      "Version history is on for `Personal`. Saving the first version: 11,544 files (1.4 GB).",
    );
    const question = "The first version needs up to 1.4 GB. You have 7.4 GB free. Continue?";
    expect(asked).toEqual([question, question]);
  });

  test("without a terminal it stops and names `--yes`, which works", async () => {
    expect(await run("on", { nest: "personal" })).toEqual(
      refused(
        "Unable to turn on version history: the first version needs up to 1.4 GB. Run `nido versions on --yes --nest personal` to continue.",
      ),
    );
    expect(await savedSettings()).toBeUndefined();
    expect((await run("on", { yes: true })).ok).toBe(true);
    expect(await savedSettings()).toEqual({ enabled: true });
  });

  test("without enough room it refuses, also with `--yes`", async () => {
    deps.freeBytes = async () => 1 * GB;
    expect(await run("on", { yes: true })).toEqual(
      refused(
        "Unable to turn on version history: not enough disk space. Free up at least 1.4 GB, then try again.",
      ),
    );
    expect(await savedSettings()).toBeUndefined();
  });

  test("says what keeps the first version waiting, and that the Nest's Git stays", async () => {
    await mkdir(join(nest, ".git"));
    deps.monitor = async () => ({ state: "stopped", health: null });
    expect(await run("on", { yes: true })).toEqual(
      printed(
        "Version history is on for `Personal`.",
        MONITOR_STOPPED,
        "`Personal` is also a Git repository. Your commits and branches won't be affected.",
      ),
    );
  });

  test("says that a private folder is missing, and not that it saves", async () => {
    await useHistory({ deviceOnlyFolders: ["diary"] });
    await lock({});
    expect(await run("on", { yes: true })).toEqual(
      printed(
        "Version history is on for `Personal`.",
        "Version history paused: private folder `diary` not found. Restore the folder, or update your private folders.",
      ),
    );
  });

  test("a Nest with versions from before isn't counted again", async () => {
    await useStatus({});
    deps.measure = () => Promise.reject(new Error("It may not count"));
    expect(await run("on")).toEqual(printed("Version history is on for `Personal`."));
  });

  test("settings with a mistake that could expose private files stay off", async () => {
    await useHistory({ enabled: false, deviceOnlyFolders: "private" });
    expect(await run("on", { yes: true })).toEqual(
      refused(
        "Unable to turn on version history: `.nido/nest.json` has an error on line 8 (`deviceOnlyFolders` has a value that can't be used). Fix the error and run the command again.",
      ),
    );
    expect(await savedSettings()).toMatchObject({ enabled: false });
  });
});

test("off keeps the settings, and the last status no longer counts", async () => {
  await useHistory({ enabled: true, warningLimitGB: 8 });
  await useStatus({});
  await lock({});
  expect(await run("off")).toEqual(
    printed("Version history is off for `Personal`. Your existing versions won't be deleted."),
  );
  expect(await savedSettings()).toEqual({ enabled: false, warningLimitGB: 8 });
  expect(await run("off")).toEqual(printed("Version history is already off for `Personal`."));
  expect(await run("status")).toEqual(printed("Version history is off for `Personal`."));
});

test("a folder that isn't in a Nest of the Home is refused", async () => {
  deps.cwd = root;
  expect(await run("status")).toEqual(
    refused(
      "Unable to check version history: this folder isn't in a Nest. Run `nido versions status` again inside your Nest's folder.",
    ),
  );
});

test("a Nest that isn't in the Home is refused, with how to add it", async () => {
  await write(home, ".nido/home.json", JSON.stringify({ version: 1, nests: [] }));
  expect(await run("on")).toEqual(
    refused(
      "Unable to turn on version history: this Nest isn't in your Home yet. Run `nido nest adopt` to add it, then run the command again.",
    ),
  );
});

test("a mistake in `nest.json` is named with its line", async () => {
  await write(nest, ".nido/nest.json", '{\n  "version": 1\n  "displayName": "Personal"\n}\n');
  expect(await run("status")).toEqual(
    refused(
      "Unable to check version history: `.nido/nest.json` has an error on line 2 (missing comma). Fix the error and run the command again.",
    ),
  );
});

describe("nido versions status", () => {
  beforeEach(async () => {
    await useHistory({ enabled: true });
    await lock({});
  });
  const status = async () => (await run("status")).out;

  test.each<[string, Partial<HistoryStatus>, string]>([
    ["saved", {}, "All changes saved 3 minutes ago."],
    [
      "waiting",
      { state: "unsaved", nextSaveAt: "2026-11-10T09:31:20.000Z" },
      "There are unsaved changes, saving in about 1 minute.",
    ],
    ["due", { state: "unsaved" }, "Currently saving any unsaved changes."],
    ["saving", { state: "saving" }, "Currently saving any unsaved changes."],
    [
      "the first version",
      {
        state: "saving",
        lastSavedAt: null,
        firstVersion: {
          files: 4200,
          totalFiles: 11_544,
          bytes: GB / 2,
          totalBytes: Math.round(1.4 * GB),
        },
      },
      "Saving the first version: 4,200 of 11,544 files (0.5 of 1.4 GB).",
    ],
    [
      "a pause",
      { state: "paused", pause: { code: "storage-full" } },
      "Version history paused: not enough disk space. Free up at least 500 MB to continue.",
    ],
    [
      "a failure",
      { state: "paused", pause: { code: "git-timeout" } },
      "Unable to save the latest changes. Trying again soon.",
    ],
  ])("says how it is: %s", async (_, changes, line) => {
    await useStatus(changes);
    expect(await status()).toEqual([line]);
  });

  test("names the missing private folder from the settings", async () => {
    await useHistory({ enabled: true, deviceOnlyFolders: ["kept", "diary"] });
    await mkdir(join(nest, "kept"));
    await useStatus({ state: "paused", pause: { code: "private-folder-missing" } });
    expect(await status()).toEqual([
      "Version history paused: private folder `diary` not found. Restore the folder, or update your private folders.",
    ]);
  });

  test("a status from before the settings changed isn't told as the current one", async () => {
    const before = new Date(NOW.getTime() - 60_000).toISOString();
    await useStatus({ updatedAt: before });
    expect(await status()).toEqual(["Currently saving any unsaved changes."]);
    // By then the monitor has seen the change, and had nothing new to say.
    deps.now = () => new Date(NOW.getTime() + 15_000);
    expect(await status()).toEqual(["All changes saved 3 minutes ago."]);
  });

  test("tells about sizes, pages that are left out and repositories", async () => {
    await useStatus({
      excludedPages: 41,
      repositories: 2,
      notices: [
        { code: "history-large", sizeBytes: Math.floor(5.2 * GB), limitBytes: 5 * GB },
        { code: "no-room-to-pack", neededBytes: 3 * GB, freeBytes: 1 * GB },
        { code: "history-set-aside", place: "nests/one.git.damaged-1" },
      ],
    });
    const lines = [
      "All changes saved 3 minutes ago.",
      "Saved versions of `Personal` are using 5.2 GB of disk space, more than your 5 GB warning limit.",
      "Unable to compress the saved versions of `Personal` because there's not enough disk space. Free up at least 2 GB.",
      "The saved versions of `Personal` were damaged, so they can't be shown anymore. New versions are being saved again.",
      `The damaged ones are in \`${join(home, ".nido", "versioning", "nests", "one.git.damaged-1")}\`.`,
      "41 pages aren't being saved because a `.gitignore` file excludes them. Run `nido versions status --excluded` to see them.",
      "2 folders aren't being saved because they have their own Git repositories.",
    ];
    expect(await status()).toEqual(lines);

    // An account that can open the histories also sees which folders.
    const state = { log: null, rules: "", lastWholeSaveAt: NOW.toISOString() };
    await write(
      home,
      `.nido/versioning/nests/${nestId}/state.json`,
      JSON.stringify({
        schema: "nido.history-state.v1",
        ...state,
        repositories: ["code/one", "code/two"],
      }),
    );
    const listed = lines.map((line) =>
      line.replace("own Git repositories.", "own Git repositories:"),
    );
    expect(await status()).toEqual([...listed, "  code/one", "  code/two"]);
  });

  test("names the account that can't read files, and the files", async () => {
    await useStatus({ notices: [{ code: "files-unreadable" }] });
    const saved = "All changes saved 3 minutes ago.";
    expect(await status()).toEqual([
      saved,
      "Some files aren't being saved because the `monitor` account can't read them. Check their permissions.",
    ]);
    const state = { log: null, rules: "", lastWholeSaveAt: NOW.toISOString(), repositories: [] };
    const useUnread = (...unread: string[]) =>
      write(
        home,
        `.nido/versioning/nests/${nestId}/state.json`,
        JSON.stringify({ schema: "nido.history-state.v1", ...state, unread }),
      );
    await write(nest, "notes/taxes.md", "one");
    await write(nest, "notes/budget.md", "two");
    await useUnread();
    expect(await status()).toEqual([saved]);
    await useUnread("notes/taxes.md", "notes/budget.md");
    expect(await status()).toEqual([
      saved,
      "2 files aren't being saved because the `monitor` account can't read them. Check their permissions:",
      "  notes/taxes.md",
      "  notes/budget.md",
    ]);

    // Nobody knows how many files a closed folder has, or how many didn't fit in the list.
    const some =
      "Some files aren't being saved because the `monitor` account can't read them. Check their permissions:";
    await useUnread("notes");
    expect(await status()).toEqual([saved, some, "  notes"]);
    await write(nest, "notes/.gitignore", "*.log");
    await useUnread("notes/.gitignore");
    expect(await status()).toEqual([saved, some, "  notes/.gitignore"]);
    await useUnread(...Array.from({ length: 300 }, () => "notes/taxes.md"));
    expect((await status())[1]).toBe(some);
    await useStatus({ state: "paused", pause: { code: "read-denied" } });
    expect(await status()).toEqual([
      "Version history paused: the `monitor` account can't open every folder in `Personal`. Check the permissions of your Nest's folder.",
    ]);
  });

  test("says who else saves, or that nobody does", async () => {
    await useStatus({});
    await lock({ computer: "another" });
    expect(await status()).toEqual([
      "Versions are already being saved on `studio`. To save them here instead, stop Nido on `studio`.",
      "No longer using `studio`? Delete `.nido/versioning/writer.lock`.",
    ]);
    await lock({ computer: "another", deviceName: null });
    expect(await status()).toEqual([
      "Versions are already being saved on another device. To save them here instead, stop Nido on that device.",
    ]);
    await write(home, ".nido/versioning/writer.lock", "{");
    expect(await status()).toEqual([
      `Version history paused: another device might be saving versions too. Stop Nido on your other devices, then delete \`${join(home, ".nido", "versioning", "writer.lock")}\`.`,
    ]);

    await lock({});
    deps.monitor = async () => ({ state: "stopped", health: null });
    expect(await status()).toEqual([
      "All changes saved 3 minutes ago.",
      "Versions are being saved by another account on this computer.",
    ]);
    await rm(join(home, ".nido", "versioning", "writer.lock"));
    expect(await status()).toEqual([MONITOR_STOPPED]);
    deps.monitor = async () => ({ state: "not-installed", health: null });
    expect((await status())[0]).toEndWith("Run `nido daemon install` to continue.");
  });

  test("a monitor that never starts saving isn't reported as about to", async () => {
    await rm(join(home, ".nido", "versioning"), { recursive: true });
    expect(await status()).toEqual([
      "Version history is on for `Personal`. The first version will start saving in a few seconds.",
    ]);
    deps.now = () => new Date(NOW.getTime() + 10 * 60_000);
    // A folder that isn't there has to be made for the monitor's account.
    const folder = join(home, ".nido", "versioning");
    const denied =
      "Version history paused: the background monitor doesn't have permission to save versions. Run this command to fix it:";
    const lines = await status();
    expect(lines[0]).toBe(denied);
    if (process.platform === "win32") return;
    expect(lines).toEqual([denied, `  sudo install -d -o monitor ${folder}`]);

    await mkdir(folder);
    expect(await status()).toEqual(["Unable to save the latest changes. Trying again soon."]);
    deps.freeBytes = async () => 0;
    expect(await status()).toEqual([
      "Version history paused: not enough disk space. Free up at least 500 MB to continue.",
    ]);
    delete deps.freeBytes;
    deps.accountOf = async () => ({ id: 4_000_000, name: "monitor" });
    expect(await status()).toEqual([denied, `  sudo chown -R monitor ${folder}`]);
  });

  test("a save that was denied names the command that fixes it", async () => {
    await useStatus({ state: "paused", pause: { code: "wrong-owner" } });
    expect((await status())[1]).toStartWith("  sudo chown -R monitor ");

    // The monitor that saves runs under another account than this one's.
    deps.monitor = async () => ({ state: "running", health: health(process.pid + 1) });
    deps.accountOf = async (pid) => ({ id: pid, name: pid === process.pid ? "alice" : "bob" });
    expect((await status())[1]).toStartWith("  sudo chown -R alice ");
  });

  test("a folder for the versions that was replaced is named", async () => {
    await useStatus({ state: "paused", pause: { code: "folder-invalid" } });
    // Someone may have fixed it since.
    expect(await status()).toEqual(["Unable to save the latest changes. Trying again soon."]);
    const nests = join(home, ".nido", "versioning", "nests");
    await writeFile(nests, "");
    expect(await status()).toEqual([
      `Version history paused: \`${nests}\` has to be a regular folder, but it's a file. Replace the file with the real folder to continue.`,
    ]);
    await rm(nests);
    await mkdir(join(root, "bigger"));
    await symlink(join(root, "bigger"), nests, "junction");
    expect(await status()).toEqual([
      `Version history paused: \`${nests}\` has to be a regular folder, but it's a link. Replace the link with the real folder to continue.`,
    ]);
  });

  test("an old status doesn't hide a full disk or a folder of another account", async () => {
    await useStatus({});
    deps.freeBytes = async () => 0;
    expect(await status()).toEqual([
      "Version history paused: not enough disk space. Free up at least 500 MB to continue.",
    ]);
    deps = { accountOf: async () => ({ id: 4_000_000, name: "monitor" }) };
    expect((await status())[1]).toStartWith("  sudo chown -R monitor ");
  });

  test("a replaced status folder is named, because the monitor can't tell about it", async () => {
    const folder = join(home, ".nido", "versioning", "status");
    await writeFile(folder, "");
    expect(await run("status")).toEqual(
      refused(
        `Unable to check version history: \`${folder}\` has to be a regular folder, but it's a file. Replace the file with the real folder, then run the command again.`,
      ),
    );
    await rm(folder);
    await mkdir(join(root, "other"));
    await symlink(join(root, "other"), folder, "junction");
    // The owner of the folder that the link leads to doesn't matter.
    deps.accountOf = async () => ({ id: 4_000_000, name: "monitor" });
    expect((await run("status")).err[0]).toContain("but it's a link.");
    // Versions are still saved, so turning it on says what it saves.
    await useHistory({ enabled: false });
    expect((await run("on", { yes: true })).out).toEqual([
      "Version history is on for `Personal`. Saving the first version: 11,544 files (1.4 GB).",
    ]);
  });

  test("`--excluded` lists each page under the file that excludes it", async () => {
    expect((await run("status", { excluded: true })).out).toEqual([
      "No pages in `Personal` are excluded by a `.gitignore` file.",
    ]);
    await write(nest, ".gitignore", "drafts/\n");
    await write(nest, "drafts/one.md", "1");
    await write(nest, "notes/.gitignore", "old*\n");
    await write(nest, "notes/old plan.md", "1");
    expect((await run("status", { excluded: true })).out).toEqual([
      "Excluded by `.gitignore`:",
      "  drafts/one.md",
      "Excluded by `notes/.gitignore`:",
      "  notes/old plan.md",
    ]);
  });
});
