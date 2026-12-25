import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  handoverRecordPath,
  isHandoverRecord,
  isPausedRecord,
  isTakenOverNote,
  pausedRecordPath,
  readHandoverRecord,
  readPausedRecord,
  takenOverNotePath,
  readTakenOverNote,
  type HandoverRecord,
  type PausedRecord,
} from "./daemon-handover.js";
import { readDaemonState } from "./daemon-state.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const handover: HandoverRecord = {
  schema: "nido.daemon-handover.v1",
  pid: 4242,
  startedAt: "2026-11-22T10:00:00.000Z",
  copy: { folder: "/home/user/nido/.worktrees/editor", installed: false },
  starter: { pid: 4200, startedAt: "2026-11-22T10:00:00.000Z" },
};

const paused: PausedRecord = {
  schema: "nido.daemon-paused.v1",
  pid: 77,
  startedAt: "2026-11-22T10:00:01.000Z",
  copy: { folder: "/opt/nido/abc123", installed: true },
  since: "2026-11-22T10:00:01.000Z",
};

describe("handover records", () => {
  test("each kind reads back only in its own shape", () => {
    expect(isHandoverRecord(handover)).toBe(true);
    expect(isHandoverRecord({ ...handover, starter: null })).toBe(true);
    expect(isHandoverRecord({ ...handover, starter: { pid: "4200" } })).toBe(false);
    expect(isHandoverRecord({ ...handover, copy: "/home/user/nido" })).toBe(false);
    expect(isHandoverRecord(paused)).toBe(false);
    expect(isPausedRecord(paused)).toBe(true);
    expect(isPausedRecord({ ...paused, since: 5 })).toBe(false);
    const note = { schema: "nido.daemon-taken-over.v1", pid: 1, startedAt: "x", by: "/b" };
    expect(isTakenOverNote(note)).toBe(true);
    expect(isTakenOverNote({ ...note, by: null })).toBe(false);
  });

  test("a missing, broken or foreign file reads as none", async () => {
    const stateFolder = await mkdtemp(join(tmpdir(), "nido-handover-"));
    roots.push(stateFolder);
    expect(await readHandoverRecord(stateFolder)).toBeNull();
    await writeFile(handoverRecordPath(stateFolder), "{not json");
    expect(await readHandoverRecord(stateFolder)).toBeNull();
    await writeFile(pausedRecordPath(stateFolder), JSON.stringify(handover));
    expect(await readPausedRecord(stateFolder)).toBeNull();
    await mkdir(join(stateFolder, "taken-over"));
    await writeFile(takenOverNotePath(stateFolder, 1), JSON.stringify(paused));
    expect(await readTakenOverNote(stateFolder, 1)).toBeNull();
  });

  test("the monitor's state carries the handover and the paused monitor", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-handover-"));
    roots.push(root);
    const stateFolder = join(root, "state");
    await mkdir(stateFolder);
    await writeFile(handoverRecordPath(stateFolder), JSON.stringify(handover));
    await writeFile(pausedRecordPath(stateFolder), JSON.stringify(paused));
    const state = await readDaemonState(root, {
      stateFolder,
      service: { platform: "aix" },
      olderMonitor: false,
    });
    expect(state.handover).toEqual(handover);
    expect(state.paused).toEqual(paused);
  });
});
