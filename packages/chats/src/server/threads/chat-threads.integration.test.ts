import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces, writeTranscript } from "@nido/core";
import { removeFolder } from "../../testing";
import { longChat, writeLongChat, type LongChat } from "../../testing/long-chat";
import { clientInfo } from "../acp/test-agents";
import { Uploads } from "../attachments/uploads";
import { ChatsEngine } from "../engine/engine";
import { ChatIndex } from "../index/chat-index";
import { readThreadState, writeThreadState } from "../thread-state/state";
import { transcriptPath } from "../transcript/place";
import { readTranscript } from "../transcript/read";
import { ChatThreads } from "./chat-threads";
import { timelineWindow } from "./timeline-window";

const nestId = "nest-1";
let root: string;
let nest: string;
let stateFolder: string;
let threads: ChatThreads;
let engine: ChatsEngine;
/** Counts attempts to start the agent. The stub never starts a process. */
let agentStarts: number;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "nido-chat-threads-"));
  nest = path.join(root, "nest");
  stateFolder = path.join(root, "state");
  await mkdir(nest);
  agentStarts = 0;
});

afterEach(async () => {
  await threads.close();
  await engine.close();
  await removeFolder(root);
});

const save = (chat: LongChat) => writeLongChat(chat, { id: nestId, path: nest, stateFolder });
const places = (chat: LongChat) =>
  chatsStatePlaces(stateFolder).thread(nestId, chat.transcript.head.id);
const fileOf = ({ transcript: { head } }: LongChat) =>
  path.join(nest, transcriptPath(head.id, head.createdAt));

/** Starts a fresh service and lists the Nest's chats. */
async function restart(): Promise<void> {
  const host = {
    stateFolder,
    nestFolder: async () => nest,
    addFile: () => Promise.reject(new Error("This service saves no files.")),
    writeTranscript: (_nest: string, file: string, text: string) =>
      writeTranscript(path.join(nest, file), text),
  };
  const uploads = new Uploads(chatsStatePlaces(stateFolder).uploads);
  engine = new ChatsEngine({
    host,
    uploads,
    agent: () => {
      agentStarts += 1;
      return undefined;
    },
    clientInfo,
    log: () => {},
  });
  threads = new ChatThreads({ engine, host, uploads, agent: () => undefined, log: () => {} });
  await threads.list(nestId);
}

test("the first window after a restart matches the window from the full transcript", async () => {
  const chat = longChat({ turns: 200, image: "/photo.png" });
  await save(chat);
  await restart();
  const { id } = chat.transcript.head;
  const whole = { transcript: chat.transcript, events: [], seq: 0 };

  const first = await threads.timeline(nestId, id, { limit: 50 });
  expect(first).toEqual({
    ...timelineWindow(whole, chat.steps, { limit: 50 }),
    start: first.start,
  });
  expect(await threads.timeline(nestId, id, { limit: 50 })).toEqual(first);
  const older = { limit: 50, before: first.items.at(-1)?.id };
  expect(await threads.timeline(nestId, id, older)).toEqual({
    ...timelineWindow(whole, chat.steps, older),
    start: first.start,
  });
});

test("the engine tries to start the agent only after the first window returns", async () => {
  const chat = longChat({ turns: 50, image: "/photo.png" });
  await save(chat);
  const state = await readThreadState(places(chat));
  if (!state) throw new Error("The chat has no state.");
  const session = {
    agent: "fake",
    sessionId: "session-1",
    protocolVersion: 1,
    syncedThrough: null,
  };
  await writeThreadState(places(chat), { ...state, sessions: [session] });
  await restart();

  await threads.timeline(nestId, chat.transcript.head.id, { limit: 50 });
  expect(agentStarts).toBe(0);
  while (agentStarts === 0) await Bun.sleep(5);
});

test("only the first window loads when an earlier turn is damaged", async () => {
  const chat = longChat({ turns: 200, image: "/photo.png" });
  await save(chat);
  await restart();
  const text = await readFile(fileOf(chat), "utf8");
  await writeFile(fileOf(chat), text.replace("<!-- nido:end ", "<!-- nido:unknown "));
  const { id } = chat.transcript.head;

  expect((await threads.timeline(nestId, id, { limit: 50 })).items).toHaveLength(50);
  await expect(threads.timeline(nestId, id, { limit: 50 })).rejects.toThrow("is unknown");
  await expect(threads.search(nestId, id, { q: "photo", after: 0 })).rejects.toThrow("is unknown");
});

test("the first window marks a turn with no end marker as interrupted", async () => {
  const chat = longChat({ turns: 200, image: "/photo.png" });
  await save(chat);
  await restart();
  const text = await readFile(fileOf(chat), "utf8");
  await writeFile(fileOf(chat), text.slice(0, text.lastIndexOf("<!-- nido:end ")));
  const { id } = chat.transcript.head;

  const { turns } = await threads.timeline(nestId, id, { limit: 50 });
  expect(turns.at(-1)).toMatchObject({ status: "interrupted", endedAt: expect.any(String) });
  expect(readTranscript(await readFile(fileOf(chat), "utf8")).turns).toHaveLength(200);
});

test("reopens an interrupted chat when a saved thread event lacks path and riskyModesAllowed", async () => {
  const chat = longChat({ turns: 3, image: "/photo.png" });
  await save(chat);
  await restart();
  const text = await readFile(fileOf(chat), "utf8");
  await writeFile(fileOf(chat), text.slice(0, text.lastIndexOf("<!-- nido:end ")));
  const { id } = chat.transcript.head;
  // Recreate a thread event from before Nido recorded consent to risky modes.
  const { path: _, riskyModesAllowed: __, ...head } = await threads.head(nestId, id);
  const event = { thread: id, seq: 1, type: "thread", head: { ...head, state: "running" } };
  await writeFile(places(chat).events, `${JSON.stringify({ version: 1, event })}\n`);

  const { turns } = await threads.timeline(nestId, id, { limit: 50 });
  expect(turns.at(-1)).toMatchObject({ status: "interrupted", endedAt: expect.any(String) });
  expect(existsSync(places(chat).events)).toBe(false);
});

test("a chat shows its reply as ended when the index couldn't save that", async () => {
  const chat = longChat({ turns: 3, image: "/photo.png" });
  await save(chat);
  await restart();
  const { id } = chat.transcript.head;
  const write = ChatIndex.prototype.indexTranscript;
  let refused = 0;
  const broken = spyOn(ChatIndex.prototype, "indexTranscript").mockImplementation(function (
    this: ChatIndex,
    transcript,
  ) {
    if (transcript.turns.at(-1)?.record.status === "running") return write.call(this, transcript);
    refused += 1;
    throw new Error("database is locked");
  });
  try {
    // The stub agent never starts, so the reply ends as failed.
    const { turnId } = await threads.send(nestId, id, { key: "message-1", text: "Ping" });
    const ended = async () => {
      const last = (await threads.timeline(nestId, id, { limit: 1 })).turns.at(-1);
      return last?.id === turnId && last.endedAt !== null;
    };
    while (!(await ended())) await Bun.sleep(5);
    while (existsSync(places(chat).events)) await Bun.sleep(5);
  } finally {
    broken.mockRestore();
  }
  expect(refused).toBe(1);
  expect((await threads.head(nestId, id)).state).toBe("failed");
  expect((await threads.list(nestId)).map(({ state }) => state)).toEqual(["failed"]);

  await threads.close();
  await engine.close();
  await restart();
  // Search opens the chat.
  await threads.search(nestId, id, { q: "Ping", after: 0 });
  expect((await threads.head(nestId, id)).state).toBe("failed");
});

/** Simulates Nido stopping mid-reply and returns the time the reply started. */
async function interruptLastReply(chat: LongChat): Promise<Date> {
  const text = await readFile(fileOf(chat), "utf8");
  await writeFile(fileOf(chat), text.slice(0, text.lastIndexOf("<!-- nido:end ")));
  return new Date(chat.transcript.turns.at(-1)?.record.startedAt ?? "");
}

test("reopening a chat uses the last saved event as the reply end time and keeps the chat in place", async () => {
  const chat = longChat({ turns: 3, image: "/photo.png" });
  const newer = longChat({ seed: 2, turns: 6, image: "/photo.png" });
  await save(chat);
  await save(newer);
  const started = await interruptLastReply(chat);
  const stopped = new Date(started.getTime() + 90_000);
  const { id } = chat.transcript.head;
  const event = { thread: id, seq: 1, type: "text", itemId: "turn:1", append: "Almost" };
  await writeFile(places(chat).events, `${JSON.stringify({ version: 1, event })}\n`);
  await utimes(places(chat).events, stopped, stopped);
  await restart();
  const order = async () => (await threads.list(nestId)).map((head) => head.id);
  expect(await order()).toEqual([newer.transcript.head.id, id]);

  const { turns } = await threads.timeline(nestId, id, { limit: 50 });
  expect(turns.at(-1)).toMatchObject({ status: "interrupted", endedAt: stopped.toISOString() });
  expect((await threads.head(nestId, id)).lastActivityAt).toBe(stopped.toISOString());
  expect(await order()).toEqual([newer.transcript.head.id, id]);
});

test("an interrupted reply with no saved events ends when it started", async () => {
  const chat = longChat({ turns: 3, image: "/photo.png" });
  await save(chat);
  const started = await interruptLastReply(chat);
  await restart();

  const { turns } = await threads.timeline(nestId, chat.transcript.head.id, { limit: 50 });
  expect(turns.at(-1)).toMatchObject({ status: "interrupted", endedAt: started.toISOString() });
});
