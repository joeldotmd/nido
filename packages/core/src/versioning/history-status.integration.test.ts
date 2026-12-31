import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createId } from "../utils/id.js";
import { readHistoryState } from "./history-state.js";
import { type HistoryStatus, readHistoryStatus, writeHistoryStatus } from "./history-status.js";
import {
  createTestHome,
  removeFolder,
  tempFolder,
  testDevice,
  withUmask,
  writeTestFile,
} from "./test-helpers.js";
import { openVersioning } from "./versioning-context.js";
import { nestHistoryPaths, versioningRoot } from "./versioning-paths.js";

let root: string;
let home: string;
const nestId = createId();
const time = "2026-11-10T09:30:00.000Z";
const status: Omit<HistoryStatus, "schema"> = {
  nestId,
  updatedAt: time,
  state: "saved",
  lastSavedAt: time,
  unsavedSince: null,
  nextSaveAt: null,
  sizeBytes: null,
  firstVersion: null,
  excludedPages: 0,
  repositories: 0,
  pause: null,
  notices: [],
};

beforeEach(async () => {
  root = await tempFolder("history-status");
  home = await createTestHome(root);
  await openVersioning(home, { device: testDevice() });
});
afterEach(() => removeFolder(root));

test("a status is replaced as a whole, and every account can read it", async () => {
  expect(await readHistoryStatus(home, nestId)).toBeNull();
  await withUmask(0o077, () => writeHistoryStatus(home, status));
  await writeHistoryStatus(home, { ...status, state: "paused", pause: { code: "git-failed" } });
  expect(await readHistoryStatus(home, nestId)).toMatchObject({
    state: "paused",
    pause: { code: "git-failed" },
  });
  const folder = join(versioningRoot(home), "status");
  expect(await readdir(folder)).toEqual([`${nestId}.json`]);
  if (process.platform === "win32") return;
  expect((await stat(folder)).mode & 0o777).toBe(0o755);
  expect((await stat(join(folder, `${nestId}.json`))).mode & 0o777).toBe(0o644);
});

test("a damaged status reads as none", async () => {
  await writeTestFile(home, `.nido/versioning/status/${nestId}.json`, '{"schema":');
  expect(await readHistoryStatus(home, nestId)).toBeNull();
});

test("a status and a state of an older monitor stay valid", async () => {
  const { sizeBytes: _, firstVersion: _1, excludedPages: _2, repositories: _3, ...older } = status;
  const record = { schema: "nido.history-status.v1" as const, ...older };
  await writeTestFile(home, `.nido/versioning/status/${nestId}.json`, JSON.stringify(record));
  expect(await readHistoryStatus(home, nestId)).toEqual({ ...record, ...status });

  const state = { log: null, rules: "", lastWholeSaveAt: time, repositories: [] };
  const { stateDir } = nestHistoryPaths(home, nestId).lock;
  const text = JSON.stringify({ schema: "nido.history-state.v1", ...state });
  await writeTestFile(stateDir, "state.json", text);
  expect(await readHistoryState(home, nestId)).toMatchObject({
    ...state,
    unread: [],
    packedAt: null,
    cleanedAt: null,
    turns: [],
  });
});
