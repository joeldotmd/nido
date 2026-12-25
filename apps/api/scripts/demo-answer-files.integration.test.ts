import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differences, type Recorded, writeRecorded } from "./demo-answer-files.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-demo-answer-files-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const recorded = (threads: string[]): Recorded => ({
  answers: { nest: { id: "nest" } },
  chats: { threads: { threads: threads.map((title) => ({ title })) } },
  raw: new Map([["photo.png", Buffer.from([1, 2, 3])]]),
});

test("finds no difference between two copies of the same recording", async () => {
  await writeRecorded(join(dir, "fresh"), recorded(["Say pong"]));
  await writeRecorded(join(dir, "committed"), recorded(["Say pong"]));
  expect(await differences(join(dir, "fresh"), join(dir, "committed"))).toEqual([]);
});

test("names the Chats answers when a route answers differently from the recording", async () => {
  await writeRecorded(join(dir, "fresh"), recorded(["Say pong, please"]));
  await writeRecorded(join(dir, "committed"), recorded(["Say pong"]));
  expect(await differences(join(dir, "fresh"), join(dir, "committed"))).toEqual([
    "chats-answers.json",
  ]);
});

test("names a recording that's missing from the committed copy", async () => {
  const fresh = recorded(["Say pong"]);
  await writeRecorded(join(dir, "fresh"), fresh);
  await writeRecorded(join(dir, "committed"), { ...fresh, raw: new Map() });
  expect(await differences(join(dir, "fresh"), join(dir, "committed"))).toEqual(["raw/photo.png"]);
});
