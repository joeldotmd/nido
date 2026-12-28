import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces, type ChatsThreadPlaces } from "@nido/core";
import type { ChatsEvent } from "../../contract";
import { appendEvents, clearEvents, readEvents } from "./events";
import { readThreadState, writeThreadState, type ThreadStateFile } from "./state";
import { readSteps, saveStep, stepResponseMaxBytes, type StepInput } from "./steps";

const conversationId = "CONV-0123456789abcdef01234567";
const turnId = "0193a3f0-7c4e-7a10-8000-000000000001";

const state: ThreadStateFile = {
  version: 1,
  sessions: [
    {
      agent: "claude-code",
      sessionId: "session-1",
      protocolVersion: 1,
      syncedThrough: turnId,
    },
  ],
  folder: "/work/project",
  next: { agent: "claude-code", model: null, effort: "high", mode: null },
  riskyModesAllowed: true,
  sent: [{ key: "message-key-1", turnId, queued: false }],
  queue: [],
};

const step = (id: string, response: string | null = "done"): StepInput => ({
  id,
  turnId,
  kind: "execute",
  title: "bun test",
  request: '{"command":"bun test"}',
  response,
  locations: [{ path: "/work/project/src/a.ts", line: 3 }],
  status: "finished",
  startedAt: "2026-12-04T10:00:00Z",
  endedAt: "2026-12-04T10:00:02Z",
});

const textEvent = (seq: number): ChatsEvent => ({
  thread: conversationId,
  seq,
  type: "text",
  itemId: `${turnId}:1`,
  append: `piece ${seq}`,
});

// Stops a write after its temporary file is written and before the rename, as a crash would.
const crash = {
  beforeRename: async () => {
    throw new Error("crashed");
  },
};

let folder: string;
let places: ChatsThreadPlaces;

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-thread-state-"));
  places = chatsStatePlaces(folder).thread("nest-1", conversationId);
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("state.json", () => {
  test("is missing until written, then reads back", async () => {
    expect(await readThreadState(places)).toBeNull();
    await writeThreadState(places, state);
    expect(await readThreadState(places)).toEqual(state);
    expect(JSON.parse(await readFile(places.state, "utf8")).version).toBe(1);
  });

  test("reads a file with no sent keys or queue as having none", async () => {
    const { sent: _, queue: __, ...older } = state;
    await writeThreadState(places, older);
    expect(await readThreadState(places)).toEqual({ ...state, sent: [] });
  });

  test("keeps the chat's folder private on Linux and macOS", async () => {
    await writeThreadState(places, state);
    if (process.platform !== "win32") {
      expect((await stat(places.folder)).mode & 0o777).toBe(0o700);
    }
  });

  test("a crash half-way leaves the old file", async () => {
    await writeThreadState(places, state);
    const changed = { ...state, folder: "/work/other" };
    await expect(writeThreadState(places, changed, crash)).rejects.toThrow("crashed");
    expect(await readThreadState(places)).toEqual(state);
    expect(await readdir(places.folder)).toEqual(["state.json"]);
  });

  test("refuses a state that doesn't match the schema, and writes nothing", async () => {
    const twice = { ...state, sessions: [...state.sessions, ...state.sessions] };
    expect(() => writeThreadState(places, twice)).toThrow();
    expect(await readThreadState(places)).toBeNull();
  });

  test("refuses a file from a newer version", async () => {
    await writeThreadState(places, state);
    await writeFile(places.state, JSON.stringify({ ...state, version: 2 }));
    await expect(readThreadState(places)).rejects.toThrow("from a newer Nido");
  });
});

describe("steps.jsonl", () => {
  test("saves steps in order, and replaces a step saved again", async () => {
    expect(await readSteps(places)).toEqual([]);
    await saveStep(places, { ...step(`${turnId}:1`), status: "running", endedAt: null });
    await saveStep(places, step(`${turnId}:2`));
    await saveStep(places, step(`${turnId}:1`, "all passed"));
    const saved = await readSteps(places);
    expect(saved.map(({ id, response }) => [id, response])).toEqual([
      [`${turnId}:1`, "all passed"],
      [`${turnId}:2`, "done"],
    ]);
    expect(saved[0]).toEqual({ ...step(`${turnId}:1`, "all passed"), responseCut: null });
  });

  test("reads only the steps of the turns asked for, and still refuses a newer file", async () => {
    const other = "0193a3f0-7c4e-7a10-8000-00000000abcd";
    await saveStep(places, step(`${turnId}:1`));
    // The other turn mentions the requested ID in both its title and its request.
    await saveStep(places, {
      ...step(`${other}:1`),
      turnId: other,
      title: `,"turnId":"${turnId}"`,
      request: `{"a":1,"turnId":"${turnId}"}`,
    });
    const ids = async (asked: string) =>
      (await readSteps(places, new Set([asked]))).map(({ id }) => id);
    expect(await ids(other)).toEqual([`${other}:1`]);
    expect(await ids(turnId)).toEqual([`${turnId}:1`]);
    await writeFile(places.steps, `${JSON.stringify({ version: 2, step: {} })}\n`);
    await expect(ids(other)).rejects.toThrow("from a newer Nido");
  });

  test("saves at once without losing a step", async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `${turnId}:${index}`);
    await Promise.all(ids.map((id) => saveStep(places, step(id))));
    expect((await readSteps(places)).map(({ id }) => id)).toEqual(ids);
  });

  test("cuts a response over 1 MiB, and says so", async () => {
    const response = "x".repeat(stepResponseMaxBytes + 10);
    const saved = await saveStep(places, step(`${turnId}:1`, response));
    expect(saved.response).toHaveLength(stepResponseMaxBytes);
    expect(saved.responseCut).toEqual({ bytes: stepResponseMaxBytes + 10 });
    expect(await readSteps(places)).toEqual([saved]);
  });

  test("a crash half-way leaves the old file", async () => {
    await saveStep(places, step(`${turnId}:1`));
    const before = await readFile(places.steps, "utf8");
    await expect(saveStep(places, step(`${turnId}:2`), crash)).rejects.toThrow("crashed");
    expect(await readFile(places.steps, "utf8")).toBe(before);
    expect(await readdir(places.folder)).toEqual(["steps.jsonl"]);
  });

  test("refuses a line from a newer version, naming the line", async () => {
    await saveStep(places, step(`${turnId}:1`));
    const line = JSON.stringify({ version: 2, step: {} });
    await writeFile(places.steps, `${await readFile(places.steps, "utf8")}${line}\n`);
    await expect(readSteps(places)).rejects.toThrow("line 2 has version 2, from a newer Nido");
  });
});

describe("events.jsonl", () => {
  test("adds events after the saved ones, and clears them", async () => {
    expect(await readEvents(places)).toEqual([]);
    await appendEvents(places, [textEvent(1), textEvent(2)]);
    await appendEvents(places, [textEvent(3)]);
    expect(await readEvents(places)).toEqual([textEvent(1), textEvent(2), textEvent(3)]);
    await clearEvents(places);
    expect(await readEvents(places)).toEqual([]);
  });

  test("a crash half-way leaves the old file", async () => {
    await appendEvents(places, [textEvent(1)]);
    await expect(appendEvents(places, [textEvent(2)], crash)).rejects.toThrow("crashed");
    expect(await readEvents(places)).toEqual([textEvent(1)]);
    expect(await readdir(places.folder)).toEqual(["events.jsonl"]);
  });

  test("refuses an event that doesn't match the contract", async () => {
    const bad = { ...textEvent(1), append: "" };
    expect(() => appendEvents(places, [bad])).toThrow();
    expect(await readEvents(places)).toEqual([]);
  });
});
