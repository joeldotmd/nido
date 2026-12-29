import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces, type ChatsThreadPlaces } from "@nido/core";
import type { ChatsEvent } from "../../contract";
import { appendEvents, clearEvents, readEvents } from "./events";
import { readThreadState, writeThreadState, type ThreadStateFile } from "./state";
import { readSteps, saveStep, stepResponseMaxBytes, StepsFile, type StepInput } from "./steps";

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

  test("skips an incomplete line and saves the next step on a new line", async () => {
    await saveStep(places, step(`${turnId}:1`));
    const [line = ""] = (await readFile(places.steps, "utf8")).split("\n");
    // Interrupt the write in the version field, a step ID, or the response.
    for (const cut of [5, 40, line.indexOf('"response"') + 14]) {
      await rm(places.steps);
      await saveStep(places, step(`${turnId}:1`));
      const kept = new StepsFile(places);
      await appendFile(places.steps, line.slice(0, cut));
      expect((await kept.read()).map(({ id }) => id)).toEqual([`${turnId}:1`]);
      await saveStep(places, step(`${turnId}:2`));
      for (const file of [kept, new StepsFile(places)]) {
        const ids = (await file.read(new Set([turnId]))).map(({ id }) => id);
        expect(ids).toEqual([`${turnId}:1`, `${turnId}:2`]);
      }
    }
  });

  test("appends one line without replacing the file or changing earlier lines", async () => {
    // Validating earlier steps during a save would reject this newer version.
    const before = `${JSON.stringify({ version: 2, step: {} })}\n`;
    await mkdir(places.folder, { recursive: true });
    await writeFile(places.steps, before);
    const { ino } = await stat(places.steps);
    await saveStep(places, step(`${turnId}:1`));
    const text = await readFile(places.steps, "utf8");
    expect(text.startsWith(before)).toBe(true);
    expect(text.trimEnd().split("\n")).toHaveLength(2);
    expect((await stat(places.steps)).ino).toBe(ino);
  });

  test("reads new and updated steps from interleaved turns", async () => {
    const other = "0193a3f0-7c4e-7a10-8000-00000000abcd";
    const file = new StepsFile(places);
    const seen = async (...turns: string[]) =>
      (await file.read(new Set(turns))).map(({ id, response }) => [id, response]);
    expect(await seen(turnId)).toEqual([]);
    await saveStep(places, step(`${turnId}:1`, null));
    expect(await seen(turnId)).toEqual([[`${turnId}:1`, null]]);
    await saveStep(places, { ...step(`${other}:1`, "é"), turnId: other });
    await saveStep(places, step(`${turnId}:2`));
    await saveStep(places, step(`${turnId}:1`, "all passed"));
    // Concurrent reads share the index but request different turns.
    const [one, two, both] = await Promise.all([seen(turnId), seen(other), seen(turnId, other)]);
    expect(one).toEqual([
      [`${turnId}:1`, "all passed"],
      [`${turnId}:2`, "done"],
    ]);
    expect(two).toEqual([[`${other}:1`, "é"]]);
    expect(both).toEqual([
      [`${turnId}:1`, "all passed"],
      [`${other}:1`, "é"],
      [`${turnId}:2`, "done"],
    ]);
  });

  test("discards old steps when the file is deleted and recreated", async () => {
    const file = new StepsFile(places);
    await saveStep(places, step(`${turnId}:1`));
    await saveStep(places, step(`${turnId}:2`));
    expect(await file.read()).toHaveLength(2);
    await rm(places.steps);
    expect(await file.read()).toEqual([]);
    await saveStep(places, step(`${turnId}:3`));
    expect((await file.read()).map(({ id }) => id)).toEqual([`${turnId}:3`]);
  });

  test("discards old steps when the file is replaced or overwritten with more data", async () => {
    const other = "0193a3f0-7c4e-7a10-8000-00000000abcd";
    const larger = (count: number) => ({
      ...step(`${other}:${count}`, "x".repeat(500)),
      turnId: other,
    });
    const file = new StepsFile(places);
    const read = async (turn: string) => (await file.read(new Set([turn]))).map(({ id }) => id);
    await saveStep(places, step(`${turnId}:1`));
    expect(await read(turnId)).toEqual([`${turnId}:1`]);

    await rm(places.steps);
    for (const count of [1, 2, 3]) await saveStep(places, larger(count));
    expect(await read(turnId)).toEqual([]);
    expect(await read(other)).toEqual([1, 2, 3].map((count) => `${other}:${count}`));

    // Writing over a file keeps its inode.
    const text = await readFile(places.steps, "utf8");
    const lines = text.replaceAll(other, turnId).replaceAll("xx", "yy");
    await writeFile(places.steps, lines + lines);
    expect(await read(other)).toEqual([]);
    expect(await read(turnId)).toHaveLength(3);
  });

  test("reports each line of invalid JSON only once across repeated reads", async () => {
    const skipped: number[] = [];
    const file = new StepsFile(places, (line) => skipped.push(line));
    await saveStep(places, step(`${turnId}:1`));
    const line = await readFile(places.steps, "utf8");
    await appendFile(places.steps, `${line.slice(0, -10)}\nnot a step\n`);
    for (let read = 0; read < 2; read++) expect(await file.read()).toHaveLength(1);
    expect(skipped.toSorted()).toEqual([2, 3]);
  });

  test("refuses a line from a newer version, naming the line", async () => {
    await saveStep(places, step(`${turnId}:1`));
    const line = JSON.stringify({ version: 2, step: {} });
    await writeFile(places.steps, `${await readFile(places.steps, "utf8")}${line}\n`);
    const file = new StepsFile(places);
    for (let read = 0; read < 2; read++) {
      await expect(file.read()).rejects.toThrow("line 2 has version 2, from a newer Nido");
    }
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
