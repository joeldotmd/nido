import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces, receiveUpload, writeTranscript } from "@nido/core";
import { ChatsEventSchema, ChatsLimits, type ChatsEvent } from "../../contract";
import {
  fakeAgentCommand,
  readSavedSession,
  startupFailureMessage,
  type FakeAgentProtocol,
  type FakeAgentScript,
  type SavedSession,
} from "../../testing";
import { clientInfo, within } from "../acp/test-agents";
import { readAgentOptions, readRecentChoices } from "../agents/agent-options";
import { findClaudeAgent } from "../agents/claude-code-sessions";
import { Uploads } from "../attachments/uploads";
import type { ChatIndex } from "../index/chat-index";
import { openChatIndex } from "../index/open";
import { startAgentProcess } from "../process/agent-process";
import { appendEvents, clearEvents, eventsSavedAt, readEvents } from "../thread-state/events";
import { queuedUploads, readThreadState, writeThreadState } from "../thread-state/state";
import { readSteps } from "../thread-state/steps";
import { transcriptPath } from "../transcript/place";
import type { Transcript } from "../transcript/format";
import { readTranscript } from "../transcript/read";
import { timelineWindow } from "../threads/timeline-window";
import type { Chat } from "./chat";
import { ChatsEngine } from "./engine";
import { handOffSentence } from "./hand-off";
import {
  AgentStartError,
  ModeRefusedError,
  type EngineAgent,
  type EngineLogEvent,
} from "./options";
import { stoppedAt } from "./recover";

const nestId = "nest-1";
const head = {
  id: "CONV-0123456789abcdef01234567",
  title: "Fix the answer",
  folder: "~/code/answer",
  createdAt: "2026-12-06T10:00:00Z",
  archived: false,
};

let root: string;
let nest: string;
let folder: string;
let stateFolder: string;
let engine: ChatsEngine;
let uploads: Uploads;
let logged: EngineLogEvent[];
let closeIndex: () => void;
let chatIndex: ChatIndex;
/** How many transcript writes still fail, as on a full disk. */
let failedWrites = 0;
/** How the fake agent speaks ACP. */
let protocol: FakeAgentProtocol = {};

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "nido-chats-engine-")));
  nest = path.join(root, "nest");
  folder = path.join(root, "folder");
  stateFolder = path.join(root, "state");
  await mkdir(nest);
  await mkdir(folder);
  await writeFile(path.join(folder, "answer.ts"), "export const answer = 41;\n");
  await writeFile(path.join(folder, ".env"), "PORT=3000\n");
  logged = [];
  failedWrites = 0;
  protocol = {};
});

afterEach(async () => {
  await engine?.close();
  closeIndex();
  await rm(root, { recursive: true, force: true });
});

/**
 * The fake agent, with Claude Code's option IDs. Each start plays the next of `scripts` in every
 * turn, and the last one from then on.
 */
function fakeAgent(
  scripts: FakeAgentScript[],
  more: Pick<EngineAgent, "startMode"> = {},
): EngineAgent {
  return {
    riskyModes: ["bypassPermissions"],
    ...more,
    name: "Claude Code",
    start: (cwd) => {
      const script = (scripts.length > 1 ? scripts.shift() : scripts[0]) ?? "reply";
      return startAgentProcess({ ...fakeAgentCommand(script, protocol), cwd, log: () => {} });
    },
    answers: { "allow-once": "allow-once", deny: "reject" },
  };
}

/** A new chat in `folder` whose next message goes to the fake agent, and every event it sends. */
async function openChat(
  ...scripts: FakeAgentScript[]
): Promise<{ chat: Chat; events: ChatsEvent[] }> {
  await writeNewThreadState();
  return startEngine(fakeAgent(scripts), { head, turns: [] });
}

/** The thread state of a new chat in `folder`, whose next message goes to the fake agent. */
function writeNewThreadState(): Promise<void> {
  return writeThreadState(chatsStatePlaces(stateFolder).thread(nestId, head.id), {
    version: 1,
    sessions: [],
    folder,
    next: { agent: "claude-code", model: "haiku", effort: null, mode: null },
  });
}

/** Starts the engine with `agent` as Claude Code, opens the chat, and keeps every event it sends. */
async function startEngine(
  agent: EngineAgent,
  transcript: Transcript,
): Promise<{ chat: Chat; events: ChatsEvent[] }> {
  const { index } = await openChatIndex(chatsStatePlaces(stateFolder), nestId, async () => []);
  closeIndex = () => index.close();
  chatIndex = index;
  uploads = new Uploads(
    chatsStatePlaces(stateFolder).uploads,
    (event) => logged.push(event),
    (ids) => queuedUploads(stateFolder, ids),
  );
  engine = new ChatsEngine({
    uploads,
    host: {
      stateFolder,
      nestFolder: async () => nest,
      addFile: async (_nest, folder, name, bytes) => {
        await mkdir(path.join(nest, folder), { recursive: true });
        const file = { path: name, content: bytes };
        const { items } = await receiveUpload(
          nest,
          { folder, choices: {}, folders: [] },
          (async function* () {
            yield file;
          })(),
          { authority: "local-api", duplicateNames: "keep-both" },
        );
        return items[0]!.path;
      },
      writeTranscript: async (_nest, file, text) => {
        if (failedWrites > 0) {
          failedWrites -= 1;
          throw Object.assign(new Error("No space left on device"), { code: "ENOSPC" });
        }
        return writeTranscript(path.join(nest, file), text);
      },
    },
    agent: (id) => (id === "claude-code" ? agent : undefined),
    clientInfo,
    log: (event) => logged.push(event),
    // Short, so the test that waits for a stuck agent stays well under its time limit.
    stopWaitMs: 500,
    orphanCheckMs: 20,
  });
  const chat = await engine.open({ nestId, transcript, index });
  const events: ChatsEvent[] = [];
  chat.events.subscribe((event) => events.push(event));
  return { chat, events };
}

/**
 * Runs a turn in the stand-in service, with the fake agent playing `stuck`, and kills the service
 * once the reply's first text is saved, as a crash would. With `silent`, the agent plays `silent`
 * with `protocol`, and the kill comes once the agent saved the message.
 */
async function crashMidTurn(silent?: {
  protocol: FakeAgentProtocol;
  earlier?: boolean;
}): Promise<void> {
  await writeNewThreadState();
  const args = silent
    ? { script: "silent", protocol: silent.protocol, prompted: true, earlier: silent.earlier }
    : {};
  const service = Bun.spawn(
    [
      process.execPath,
      path.join(import.meta.dir, "test-engine.ts"),
      JSON.stringify({ nest, nestId, stateFolder, head, ...args }),
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  let said = "";
  for await (const chunk of service.stdout) {
    said += new TextDecoder().decode(chunk);
    if (said.includes("replying")) break;
  }
  service.kill("SIGKILL");
  await within(service.exited);
}

/** From now on, saving to the chat index fails, as when another program locks it. */
function failIndex(): void {
  chatIndex.indexTranscript = () => {
    throw new Error("database is locked");
  };
}

async function readNestTranscript() {
  return readTranscript(
    await readFile(path.join(nest, transcriptPath(head.id, head.createdAt)), "utf8"),
  );
}

const places = () => chatsStatePlaces(stateFolder).thread(nestId, head.id);

/** Resolves with the chat's first event from now on that `matches` accepts. */
function nextEvent(chat: Chat, matches: (event: ChatsEvent) => boolean): Promise<ChatsEvent> {
  return new Promise((resolve) => {
    const stop = chat.events.subscribe((event) => {
      if (!matches(event)) return;
      stop();
      resolve(event);
    });
  });
}

/** Sends `text` with a new key, as the device would. */
const send = (chat: Chat, text: string) => chat.send({ key: Bun.randomUUIDv7(), text });

const versions = [
  ["version 1", { v1Only: true }],
  ["version 2", {}],
] as const;

test("a turn runs with the fake agent, from the message to the end marker", async () => {
  const { chat, events } = await openChat("steps");
  const { turnId, ended } = await send(chat, "Do the tests pass?");
  const record = await within(ended);

  expect(record).toMatchObject({
    id: turnId,
    parent: null,
    agent: "claude-code",
    model: "haiku",
    effort: "medium",
    mode: "default",
    status: "finished",
    stopReason: "end_turn",
    files: [],
  });
  expect(record.checkpointBefore).toMatch(/^[0-9a-f]{40}$/);
  expect(record.checkpointAfter).toBe(record.checkpointBefore);

  const transcript = await readNestTranscript();
  expect(transcript.turns).toHaveLength(1);
  expect(transcript.turns[0]?.agentName).toBe("Claude Code");
  expect(transcript.turns[0]?.record.status).toBe("finished");
  expect(transcript.turns[0]?.rows).toEqual([
    { kind: "message", text: "Do the tests pass?" },
    { kind: "step", title: "Read answer.ts" },
    { kind: "step", title: "Ran bun test" },
    { kind: "reply-text", text: "The tests pass." },
  ]);

  // The live rows have the IDs the transcript gives them.
  const items = new Map(
    events.flatMap((event) => (event.type === "item" ? [[event.item.id, event.item.kind]] : [])),
  );
  expect([...items]).toEqual([
    [`${turnId}:0`, "message"],
    [`${turnId}:1`, "step"],
    [`${turnId}:2`, "step"],
    [`${turnId}:3`, "reply-text"],
  ]);

  const steps = await readSteps(places());
  expect(steps.map(({ id, title, status }) => ({ id, title, status }))).toEqual([
    { id: `${turnId}:1`, title: "Read answer.ts", status: "finished" },
    { id: `${turnId}:2`, title: "bun test", status: "finished" },
  ]);
  // The command's output, sent as its terminal, is the step's response.
  expect(steps[1]?.response).toBe("1 pass\n0 fail\n");

  const state = await readThreadState(places());
  expect(state?.sessions).toEqual([
    expect.objectContaining({ agent: "claude-code", protocolVersion: 2, syncedThrough: turnId }),
  ]);
  // The transcript holds the ended turn, so its live events are gone.
  expect(await readEvents(places())).toEqual([]);
  expect(chat.events.since()).toEqual([]);
  expect(logged).toEqual([]);
});

test("the agent's last to-do list is in the transcript, so the chat shows it after a reload", async () => {
  const { chat, events } = await openChat("todo");
  const { turnId, ended } = await send(chat, "Make the answer 42");
  await within(ended);

  const lists = events.flatMap((event) =>
    event.type === "item" && event.item.kind === "plan" ? [event.item] : [],
  );
  // All updates reuse the first list’s row ID.
  expect(new Set(lists.map(({ id }) => id))).toEqual(new Set([`${turnId}:1`]));
  const last = lists.at(-1);
  expect(last?.entries).toHaveLength(7);
  expect(last?.entries.every(({ status }) => status === "completed")).toBe(true);

  // A reload reads the transcript and the saved steps: the live events are gone.
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows.map(({ kind }) => kind)).toEqual([
    "message",
    "plan",
    "step",
    "step",
    "reply-text",
  ]);
  expect(await readEvents(places())).toEqual([]);
  const window = timelineWindow({ transcript, events: [], seq: 0 }, await readSteps(places()), {
    limit: 50,
  });
  expect(window.items.find(({ kind }) => kind === "plan")).toEqual(last);
});

test("saves command output from version 1 _meta fields as the step response", async () => {
  protocol = { v1Only: true };
  const { chat } = await openChat("steps");
  await within((await send(chat, "Do the tests pass?")).ended);
  const steps = await readSteps(places());
  expect(steps.map(({ kind, response }) => ({ kind, response }))).toEqual([
    { kind: "read", response: "export const answer = 41;\n" },
    { kind: "execute", response: "1 pass\n0 fail\n" },
  ]);
});

test("the turn waits for an answer in the dock, and counts the lines the edit changed", async () => {
  const { chat, events } = await openChat("permission");
  const asked = new Promise<string>((resolve) =>
    chat.events.subscribe((event) => {
      if (event.type === "request") resolve(event.request.id);
    }),
  );
  const { turnId, ended } = await send(chat, "Change the answer to 42.");
  const requestId = await within(asked);
  expect(events.filter((event) => event.type === "turn").at(-1)).toMatchObject({
    turn: { status: "waiting" },
  });
  // While the dock asks, the step's row waits for permission instead of saying it runs.
  const stepRows = () =>
    events.flatMap((event) =>
      event.type === "item" && event.item.kind === "step" && event.item.title === "Edit .env"
        ? [event.item.status]
        : [],
    );
  expect(stepRows().at(-1)).toBe("waiting");
  // The fake agent doesn't write files: the test makes the edit it asks for.
  await writeFile(path.join(folder, ".env"), "PORT=4000\n");
  chat.answer(requestId, "allow-once");
  const record = await within(ended);

  expect(record.status).toBe("finished");
  expect(stepRows().at(-1)).toBe("finished");
  expect(record.files).toEqual([{ path: ".env", added: 1, removed: 1 }]);
  expect(record.agentFiles).toEqual([path.join(folder, ".env")]);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "request-closed", requestId, answer: "allow-once" }),
  );
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toEqual([
    { kind: "message", text: "Change the answer to 42." },
    { kind: "step", title: "Read answer.ts" },
    { kind: "step", title: "Edited .env" },
    { kind: "record", answer: "allow-once", title: "Edit .env", endedTurn: false },
    { kind: "reply-text", text: "done" },
  ]);
  expect(transcript.turns[0]?.record.files).toEqual(record.files);
  expect(turnId).toBe(record.id);
});

test("an edit inside the folder is allowed once by rule, with no dock and no record row", async () => {
  const { chat, events } = await openChat("folder-edit");
  const { ended } = await send(chat, "Change the answer to 42.");
  const record = await within(ended);

  expect(record.status).toBe("finished");
  expect(events.some((event) => event.type === "request")).toBe(false);
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toEqual([
    { kind: "message", text: "Change the answer to 42." },
    { kind: "step", title: "Edited answer.ts" },
    { kind: "reply-text", text: "done" },
  ]);
});

test("a file outside the folder still waits for an answer in the dock", async () => {
  const { chat } = await openChat("write-outside");
  const asked = nextEvent(chat, (event) => event.type === "request");
  const { ended } = await send(chat, "Write a note next to the folder.");
  const request = await within(asked);
  if (request.type !== "request") throw new Error("Expected a request.");
  expect(request.request.title).toBe("Write ../notes.txt");
  chat.answer(request.request.id, "deny");
  expect((await within(ended)).status).toBe("finished");
});

test.each([
  [false, "the turn goes on"],
  [true, "the record says the deny ended the turn"],
] as const)("a deny leaves a record row; with denyEndsTurn %p, %s", async (denyEndsTurn) => {
  await writeNewThreadState();
  const { chat, events } = await startEngine(
    { ...fakeAgent(["permission"]), denyEndsTurn },
    { head, turns: [] },
  );
  const asked = nextEvent(chat, (event) => event.type === "request");
  const { ended } = await send(chat, "Change the port.");
  const request = await within(asked);
  if (request.type !== "request") throw new Error("Expected a request.");
  chat.answer(request.request.id, "deny");
  await within(ended);

  const record = {
    kind: "record" as const,
    answer: "deny" as const,
    title: "Edit .env",
    endedTurn: denyEndsTurn,
  };
  expect(events).toContainEqual(
    expect.objectContaining({ type: "item", item: expect.objectContaining(record) }),
  );
  // The denied step never ran: its row is denied, and its line has no verb.
  const lastStep = events.findLast(
    (event) =>
      event.type === "item" && event.item.kind === "step" && event.item.title === "Edit .env",
  );
  expect(lastStep).toMatchObject({ item: { status: "denied" } });
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toContainEqual(record);
  expect(transcript.turns[0]?.rows).toContainEqual({ kind: "step", title: "Edit .env" });
});

test("two messages run in order, one turn after the other, on one session", async () => {
  const { chat, events } = await openChat("reply");
  const first = await send(chat, "Ping");
  const second = await send(chat, "Ping again");
  const [one, two] = await within(Promise.all([first.ended, second.ended]));

  expect(two.parent).toBe(one.id);
  const turnEvents = events.flatMap((event) =>
    event.type === "turn"
      ? [`${event.turn.id === one.id ? "first" : "second"} ${event.turn.status}`]
      : [],
  );
  expect(turnEvents).toEqual([
    "first running",
    "first finished",
    "second running",
    "second finished",
  ]);

  const transcript = await readNestTranscript();
  expect(transcript.turns.map(({ record, rows }) => [record.id, rows])).toEqual([
    [
      one.id,
      [
        { kind: "message", text: "Ping" },
        { kind: "reply-text", text: "pong" },
      ],
    ],
    [
      two.id,
      [
        { kind: "message", text: "Ping again" },
        { kind: "reply-text", text: "pong" },
      ],
    ],
  ]);
  expect((await readThreadState(places()))?.sessions).toHaveLength(1);
});

test("the events arrive numbered from 1, with no gaps, across turns", async () => {
  const { chat, events } = await openChat("reply");
  await within((await send(chat, "Ping")).ended);
  await within((await send(chat, "Ping again")).ended);

  expect(events.map(({ seq }) => seq)).toEqual(events.map((_, at) => at + 1));
  for (const event of events) {
    expect(ChatsEventSchema.parse(event)).toEqual(event);
    expect(event.thread).toBe(head.id);
  }
  const text = events.flatMap((event) => (event.type === "text" ? [event.append] : []));
  expect(text).toEqual([
    "The user wants one word back.",
    "po",
    "n",
    "g",
    "The user wants one word back.",
    "po",
    "n",
    "g",
  ]);

  // A browser that saw every event gets nothing more; one that missed ended events loads again.
  const last = chat.events.seq;
  expect(chat.events.since(last)).toEqual([]);
  expect(chat.events.since(3)).toEqual([{ thread: head.id, seq: last, type: "resync" }]);
});

test("an agent that the system stops with Chats leaves the turn interrupted by the restart", async () => {
  const { chat } = await openChat("crash");
  engine.expectStop();
  const ended = await within((await send(chat, "Start")).ended);
  expect(ended).toMatchObject({ status: "interrupted", interruption: "server-restarted" });
  expect((await readNestTranscript()).turns[0]?.record.interruption).toBe("server-restarted");
});

test.each(versions)(
  "a reply that the agent cancels while Chats stops is interrupted by the restart in %s",
  async (_, speaks) => {
    protocol = speaks;
    const { chat } = await openChat("cancelled");
    engine.expectStop();
    const ended = await within((await send(chat, "Start")).ended);
    expect(ended).toMatchObject({ status: "interrupted", interruption: "server-restarted" });
    expect((await readNestTranscript()).turns[0]?.record).toMatchObject({
      status: "interrupted",
      interruption: "server-restarted",
    });
  },
);

test.each([
  ["cancels the reply", "cancelled"],
  ["quits", "crash"],
] as const)(
  "a reply is interrupted by the restart when the agent %s just before Chats is told to stop",
  async (_, script) => {
    const { chat } = await openChat(script);
    const replying = nextEvent(chat, (event) => event.type === "text");
    const { ended } = await send(chat, "Start");
    await within(replying);
    // The agent ends the reply right after its text.
    await Bun.sleep(100);
    engine.expectStop();
    expect(await within(ended)).toMatchObject({
      status: "interrupted",
      interruption: "server-restarted",
    });
  },
);

test("a reply that the agent cancels by itself stays stopped while Chats runs", async () => {
  const { chat } = await openChat("cancelled");
  const ended = await within((await send(chat, "Start")).ended);
  expect(ended.status).toBe("stopped");
  expect(ended.interruption).toBeUndefined();
});

test("a reply that the user stopped stays stopped while Chats stops", async () => {
  const { chat } = await openChat("slow");
  const replying = nextEvent(chat, (event) => event.type === "text");
  const { ended } = await send(chat, "Start");
  await within(replying);
  engine.expectStop();
  chat.stop();
  const stopped = await within(ended);
  expect(stopped).toMatchObject({ status: "stopped", stopReason: "cancelled" });
  expect(stopped.interruption).toBeUndefined();
});

test("live chat updates report the same transcript path across turns", async () => {
  const { chat, events } = await openChat("reply");
  await within((await send(chat, "Ping")).ended);
  await within((await send(chat, "Ping again")).ended);
  const heads = events.flatMap((event) => (event.type === "thread" ? [event.head] : []));
  expect(new Set(heads.map(({ turns }) => turns))).toEqual(new Set([1, 2]));
  const file = transcriptPath(head.id, head.createdAt);
  expect(new Set(heads.map((each) => each.path))).toEqual(new Set([file]));
  expect(await readFile(path.join(nest, file), "utf8")).toContain("Ping again");
});

test("an agent that dies mid-turn leaves the turn interrupted, and the next turn starts it again", async () => {
  const { chat, events } = await openChat("crash", "reply");
  const crashed = await within((await send(chat, "Start")).ended);
  expect(crashed).toMatchObject({ status: "interrupted", interruption: "agent-stopped" });
  expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
    head: { state: "interrupted" },
  });

  const next = await within((await send(chat, "Ping")).ended);
  expect(next.status).toBe("finished");
  const transcript = await readNestTranscript();
  expect(transcript.turns.map(({ record, rows }) => [record.status, rows])).toEqual([
    [
      "interrupted",
      [
        { kind: "message", text: "Start" },
        { kind: "reply-text", text: "Starting" },
      ],
    ],
    [
      "finished",
      [
        { kind: "message", text: "Ping" },
        // The new session hasn't seen "Start", so it reads the transcript first.
        { kind: "event", text: "Claude Code was asked to read the transcript first." },
        { kind: "reply-text", text: "pong" },
      ],
    ],
  ]);
  // The new agent got a new session.
  const sessions = (await readThreadState(places()))?.sessions;
  expect(sessions).toEqual([expect.objectContaining({ syncedThrough: next.id })]);
});

test("a new session in a chat with earlier turns reads the transcript first, without the dock", async () => {
  const { chat, events } = await openChat("crash", "hand-off");
  await within((await send(chat, "Start")).ended);

  // The agent died, so the next turn starts a new session, which hasn't seen "Start".
  const next = await within((await send(chat, "What did I ask first?")).ended);
  expect(next.status).toBe("finished");
  const file = path.join(nest, transcriptPath(head.id, head.createdAt));
  const [firstLine = ""] = (await readFile(file, "utf8")).split("\n");
  const transcript = await readNestTranscript();
  expect(transcript.turns[1]?.rows).toEqual([
    { kind: "message", text: "What did I ask first?" },
    { kind: "event", text: "Claude Code was asked to read the transcript first." },
    { kind: "step", title: `Read ${file}` },
    { kind: "reply-text", text: firstLine },
  ]);
  // The nest is outside the chat's folder: the read was allowed by rule, not in the dock.
  expect(events.some((event) => event.type === "request")).toBe(false);
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "item",
      item: expect.objectContaining({ kind: "event", turnId: next.id }),
    }),
  );
});

describe.each(versions)("a reply the agent ends with an error, in %s", (_, speaks) => {
  test.each([
    [
      // Claude Code's adapter sends only "Authentication required".
      "before any text",
      "sign-in-error",
      [],
      "Sign-in required. You must sign in to Claude Code to continue.",
    ],
    [
      "after some text",
      "error",
      [{ kind: "reply-text", text: "Let me check" }],
      "The agent is busy. Try again later.",
    ],
  ] as const)(
    "%s says why in the chat and logs only the code",
    async (_when, script, before, reason) => {
      protocol = speaks;
      const { chat, events } = await openChat(script);
      const { turnId, ended } = await send(chat, "Hi");
      const record = await within(ended);

      expect(record).toMatchObject({ status: "failed", stopReason: null });
      expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
        head: { state: "failed" },
      });
      const notice = { kind: "notice", tone: "error", text: reason } as const;
      // The live row, then the transcript's, with the same ID.
      const place = before.length + 1;
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "item",
          item: { id: `${turnId}:${place}`, turnId, ...notice },
        }),
      );
      const transcript = await readNestTranscript();
      expect(transcript.turns[0]?.record.status).toBe("failed");
      expect(transcript.turns[0]?.rows).toEqual([
        { kind: "message", text: "Hi" },
        ...before,
        notice,
      ]);
      expect(logged).toEqual([
        {
          event: "chats.engine.turn_failed",
          thread: head.id,
          turn: turnId,
          agent: "claude-code",
          code: expect.any(Number),
        },
      ]);
    },
  );
});

/** Sends "Hi" to `agent` and checks the turn failed with `text` as its one row after the message. */
async function expectNotStarted(agent: EngineAgent, text: string): Promise<void> {
  const { chat, events } = await startEngine(agent, { head, turns: [] });
  const { turnId, ended } = await send(chat, "Hi");

  expect(await within(ended)).toMatchObject({ status: "failed" });
  const notice = { kind: "notice", tone: "error", text } as const;
  const items = events.flatMap((event) => (event.type === "item" ? [event.item] : []));
  expect(items.filter((item) => item.kind === "notice")).toEqual([
    { id: `${turnId}:1`, turnId, ...notice },
  ]);
  expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
    head: { state: "failed" },
  });
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toEqual([{ kind: "message", text: "Hi" }, notice]);
  expect(logged).toEqual([
    { event: "chats.engine.turn_not_started", thread: head.id, turn: turnId },
  ]);
}

describe("a reply that can't start says why in the chat once, keeps the message, and logs only the code", () => {
  test("with the agent's own sentence, as it gave it", async () => {
    await writeNewThreadState();
    const reason = "`claude` isn't installed.";
    const agent: EngineAgent = {
      ...fakeAgent(["reply"]),
      start: async () => {
        throw new AgentStartError(reason);
      },
    };
    await expectNotStarted(agent, reason);
  });

  describe.each(versions)("when the agent refuses its session, in %s", (_, speaks) => {
    test.each([
      [
        "asking to sign in, for ACP's auth error",
        "sign-in",
        "Sign-in required. You must sign in to Claude Code to continue.",
      ],
      [
        "with the agent's reason, without the protocol's \"Internal error\" label",
        "startup-failure",
        startupFailureMessage,
      ],
      ['without a reason for a bare "Internal error"', "plain-error", "Unknown error."],
      [
        "saying the program quit, when it exits instead of answering",
        "quit",
        "Claude Code quit during startup.",
      ],
    ] as const)("%s", async (_, refusal, text) => {
      protocol = { ...speaks, refuseNewSession: refusal };
      await writeNewThreadState();
      await expectNotStarted(fakeAgent(["reply"]), text);
    });
  });

  test("saying the program quit, when it exits before it answers `initialize`", async () => {
    await writeNewThreadState();
    const agent: EngineAgent = {
      ...fakeAgent(["reply"]),
      start: (cwd) =>
        startAgentProcess({
          command: process.execPath,
          args: ["-e", "process.exit(1)"],
          cwd,
          log: () => {},
        }),
    };
    await expectNotStarted(agent, "Claude Code quit during startup.");
  });

  test("saying the agent failed to start, without its path, when it can't be spawned", async () => {
    await writeNewThreadState();
    const missing = path.join(root, "no-such-program");
    const agent: EngineAgent = {
      ...fakeAgent(["reply"]),
      start: (cwd) => startAgentProcess({ command: missing, args: [], cwd, log: () => {} }),
    };
    await expectNotStarted(agent, "Claude Code failed to start.");
  });
});

test.each(["index", "state"] as const)(
  "a turn whose %s can't be saved at its end still ends, and that's logged",
  async (what) => {
    const { chat, events } = await openChat("reply");
    let broken = false;
    chat.events.subscribe((event) => {
      if (event.type !== "text" || broken) return;
      broken = true;
      if (what === "index") failIndex();
      else {
        // A folder in the file's place refuses the write on every system, and for root.
        rmSync(places().state);
        mkdirSync(places().state);
      }
    });
    const { turnId, ended } = await send(chat, "Ping");
    expect((await within(ended)).status).toBe("finished");
    expect(broken).toBe(true);
    expect(events.findLast((event) => event.type === "turn")).toMatchObject({
      turn: { id: turnId, status: "finished" },
    });
    expect(logged).toEqual([
      { event: "chats.engine.turn_not_saved", thread: head.id, turn: turnId, what },
    ]);
  },
);

test("a reply whose index save fails at its start still runs, and so does the next one", async () => {
  const { chat, events } = await openChat("reply");
  const save = chatIndex.indexTranscript.bind(chatIndex);
  chatIndex.indexTranscript = () => {
    chatIndex.indexTranscript = save;
    throw new Error("database is locked");
  };
  const first = await send(chat, "Ping");
  expect((await within(first.ended)).status).toBe("finished");
  expect(logged).toEqual([
    {
      event: "chats.engine.turn_not_saved",
      thread: head.id,
      turn: first.turnId,
      what: "index",
    },
  ]);
  const second = await send(chat, "Ping again");
  expect((await within(second.ended)).status).toBe("finished");
  for (const { turnId } of [first, second]) {
    expect(
      events.flatMap((event) =>
        event.type === "turn" && event.turn.id === turnId ? [event.turn.status] : [],
      ),
    ).toEqual(["running", "finished"]);
  }
});

test("a failed transcript write is logged, and the chat still takes the next messages", async () => {
  const { chat, events } = await openChat("reply");
  failedWrites = 1;
  const first = await within((await send(chat, "Ping")).ended);
  expect(first.status).toBe("finished");
  expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
    head: { state: "idle" },
  });
  expect(logged).toEqual([
    { event: "chats.engine.transcript_not_written", thread: head.id, turn: first.id },
  ]);

  // The next write writes the whole file, the first turn included.
  const second = await within((await send(chat, "Ping again")).ended);
  expect(second.status).toBe("finished");
  const transcript = await readNestTranscript();
  expect(transcript.turns.map(({ record }) => [record.id, record.status])).toEqual([
    [first.id, "finished"],
    [second.id, "finished"],
  ]);
});

test.each(versions)(
  "Stop ends a reply mid-way in %s, and keeps what arrived",
  async (_, speaks) => {
    protocol = speaks;
    const { chat, events } = await openChat("slow");
    const replying = nextEvent(chat, (event) => event.type === "text");
    const { ended } = await send(chat, "Take your time");
    await within(replying);
    chat.stop();
    const record = await within(ended);

    expect(record).toMatchObject({ status: "stopped", stopReason: "cancelled" });
    expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
      head: { state: "idle" },
    });
    const transcript = await readNestTranscript();
    expect(transcript.turns[0]?.record.status).toBe("stopped");
    expect(transcript.turns[0]?.rows).toEqual([
      { kind: "message", text: "Take your time" },
      { kind: "reply-text", text: "Working on it" },
    ]);
    // The agent ended the turn itself, so it still runs, on the same session.
    expect(logged).toEqual([]);
    expect((await readThreadState(places()))?.sessions).toEqual([
      expect.objectContaining({ syncedThrough: record.id }),
    ]);
  },
);

test("Stop before the prompt is sent ends the turn without sending it", async () => {
  const { chat } = await openChat("reply");
  // The turn's first event comes once the message is in the transcript, just before the prompt.
  chat.events.subscribe((event) => {
    if (event.type === "turn") chat.stop();
  });
  const record = await within((await send(chat, "Ping")).ended);

  expect(record).toMatchObject({ status: "stopped", stopReason: null });
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toEqual([{ kind: "message", text: "Ping" }]);
  // The agent never saw the turn.
  expect((await readThreadState(places()))?.sessions).toEqual([
    expect.objectContaining({ syncedThrough: null }),
  ]);
});

test("Stop answers the open request cancelled, and the turn ends stopped", async () => {
  const { chat, events } = await openChat("permission");
  const asked = nextEvent(chat, (event) => event.type === "request");
  const { ended } = await send(chat, "Change the answer to 42.");
  const request = await within(asked);
  if (request.type !== "request") throw new Error("Expected a request.");
  chat.stop();
  const record = await within(ended);

  expect(record.status).toBe("stopped");
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "request-closed",
      requestId: request.request.id,
      answer: "cancelled",
    }),
  );
  expect(() => chat.answer(request.request.id, "allow-once")).toThrow();
  const transcript = await readNestTranscript();
  // A cancelled request leaves no record row.
  expect(transcript.turns[0]?.rows).toEqual([
    { kind: "message", text: "Change the answer to 42." },
    { kind: "step", title: "Read answer.ts" },
    { kind: "step", title: "Edited .env" },
  ]);
});

test("an agent that doesn't end a stopped turn is stopped, and the next turn starts it again", async () => {
  const { chat, events } = await openChat("stuck", "reply");
  const replying = nextEvent(chat, (event) => event.type === "text");
  const { ended } = await send(chat, "Take your time");
  await within(replying);
  chat.stop();
  const record = await within(ended);

  expect(record).toMatchObject({ status: "stopped", stopReason: null });
  expect(logged).toEqual([
    { event: "chats.engine.stuck_agent_stopped", thread: head.id, turn: record.id },
  ]);
  expect(events.filter((event) => event.type === "thread").at(-1)).toMatchObject({
    head: { state: "idle" },
  });
  const transcript = await readNestTranscript();
  expect(transcript.turns[0]?.rows).toEqual([
    { kind: "message", text: "Take your time" },
    { kind: "plan", entries: [{ text: "Take your time", status: "in-progress" }] },
    { kind: "reply-text", text: "Working on it" },
  ]);

  const next = await within((await send(chat, "Ping")).ended);
  expect(next.status).toBe("finished");
});

test.each(versions)(
  "a step the agent never ends is closed as stopped when the turn ends, in %s",
  async (_, speaks) => {
    protocol = speaks;
    const { chat, events } = await openChat("left-running");
    const started = nextEvent(chat, (event) => event.type === "item" && event.item.kind === "step");
    const { ended } = await send(chat, "Start the dev server");
    await within(started);
    chat.stop();
    const record = await within(ended);

    expect(record.status).toBe("stopped");
    const step = events.filter((event) => event.type === "item").at(-1);
    expect(step).toMatchObject({
      item: { kind: "step", title: "bun run dev", status: "stopped", endedAt: expect.any(String) },
    });
    const steps = await readSteps(places());
    expect(steps.map(({ title, status }) => ({ title, status }))).toEqual([
      { title: "bun run dev", status: "stopped" },
    ]);
    const transcript = await readNestTranscript();
    expect(transcript.turns[0]?.rows).toEqual([
      { kind: "message", text: "Start the dev server" },
      { kind: "step", title: "Ran bun run dev" },
    ]);
  },
);

test("a command a Stop left running stays in the chat's background work after the turn", async () => {
  const { chat } = await openChat("left-running");
  const started = nextEvent(chat, (event) => event.type === "item" && event.item.kind === "step");
  const { ended } = await send(chat, "Start the dev server");
  await within(started);
  chat.stop();
  await within(ended);

  expect(chat.background).toEqual([{ kind: "step", id: expect.stringMatching(/^toolu_fake_/) }]);
});

// Each crash test starts a second process with its own agent first: more than the default 5s on a
// busy machine.
const crashTestMs = 15_000;

test(
  "a restart ends the turn a killed engine left running as interrupted, and keeps what arrived",
  async () => {
    await crashMidTurn();
    const left = await readNestTranscript();
    // No end marker: the reader shows the turn as interrupted, with no end time.
    expect(left.turns.map(({ record }) => [record.status, record.endedAt])).toEqual([
      ["interrupted", null],
    ]);
    const turnId = left.turns[0]?.record.id;
    const savedAt = await eventsSavedAt(places());
    if (!savedAt) throw new Error("The killed engine saved no events.");

    const { chat } = await startEngine(fakeAgent(["reply"]), left);
    // In version 2 the engine tries to resume the session first, so the next message waits for it.
    const next = await within((await send(chat, "Ping")).ended);
    expect(next).toMatchObject({ status: "finished", parent: turnId });
    const transcript = await readNestTranscript();
    // The reply's text was only in the live events: it was still growing when the engine died.
    expect(transcript.turns.map(({ record, rows }) => [record.status, rows])).toEqual([
      [
        "interrupted",
        [
          { kind: "message", text: "Take your time" },
          // Recover the unsaved list and the rows that followed it from live events.
          { kind: "plan", entries: [{ text: "Take your time", status: "in-progress" }] },
          { kind: "reply-text", text: "Working on it" },
        ],
      ],
      [
        "finished",
        [
          { kind: "message", text: "Ping" },
          // The new agent has no saved session, so its new one reads the transcript first.
          { kind: "event", text: "Claude Code was asked to read the transcript first." },
          { kind: "reply-text", text: "pong" },
        ],
      ],
    ]);
    expect(transcript.turns[0]?.record).toMatchObject({
      endedAt: savedAt.toISOString(),
      interruption: "server-restarted",
    });
    expect(chatIndex.turns(head.id).map(({ status }) => status)).toEqual([
      "interrupted",
      "finished",
    ]);
    expect(await readEvents(places())).toEqual([]);
  },
  crashTestMs,
);

/**
 * After `crashMidTurn`: a live process stands in for Claude Code's agent that outlived its adapter,
 * with its live-session file, and an agent that finds it. `lookedThrice` settles once the engine
 * has looked for it three times.
 */
async function orphanedAgent() {
  const sessionId = (await readThreadState(places()))?.sessions[0]?.sessionId;
  if (!sessionId) throw new Error("The killed engine saved no session.");
  const program = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 60_000)"]);
  const configFolder = path.join(root, "claude");
  await mkdir(path.join(configFolder, "sessions"), { recursive: true });
  await writeFile(
    path.join(configFolder, "sessions", `${program.pid}.json`),
    JSON.stringify({
      pid: program.pid,
      sessionId,
      cwd: folder,
      status: "busy",
      entrypoint: "sdk-ts",
    }),
  );
  let looks = 0;
  let looked: () => void = () => {};
  const lookedThrice = new Promise<void>((resolve) => (looked = resolve));
  const agent: EngineAgent = {
    ...fakeAgent(["reply"]),
    orphan: async (id) => {
      const pid = await findClaudeAgent(id, configFolder);
      if (++looks === 3) looked();
      return pid;
    },
  };
  return { process: program, agent, lookedThrice };
}

test(
  "a turn stays running while Claude Code's orphaned agent works on it, then is interrupted",
  async () => {
    await crashMidTurn();
    const orphan = await orphanedAgent();
    try {
      const { chat } = await startEngine(orphan.agent, await readNestTranscript());
      const queued = await send(chat, "Ping");
      await within(orphan.lookedThrice);
      // Still running, with no end marker, and the next message waits behind it.
      expect(chatIndex.turns(head.id).map(({ status }) => status)).toEqual(["running"]);
      // Sent while the chat opened, before anyone could follow it.
      expect(chat.events.since().filter((event) => event.type === "thread")).toEqual([
        expect.objectContaining({ head: expect.objectContaining({ state: "running" }) }),
        expect.objectContaining({
          head: expect.objectContaining({
            state: "running",
            waiting: [{ key: queued.key, turnId: queued.turnId, text: "Ping", cut: false }],
          }),
        }),
      ]);
      expect((await readNestTranscript()).turns.map(({ record }) => record.endedAt)).toEqual([
        null,
      ]);

      const interrupted = nextEvent(
        chat,
        (event) => event.type === "turn" && event.turn.status === "interrupted",
      );
      const killed = Date.now();
      orphan.process.kill();
      await within(orphan.process.exited);
      await within(interrupted);
      const next = await within(queued.ended);
      expect(next.status).toBe("finished");
      const transcript = await readNestTranscript();
      // The agent kept working after Nido stopped, so the reply cannot end before we kill it.
      expect(Date.parse(transcript.turns[0]?.record.endedAt ?? "")).toBeGreaterThanOrEqual(killed);
      expect(transcript.turns.map(({ record }) => record.status)).toEqual([
        "interrupted",
        "finished",
      ]);
    } finally {
      orphan.process.kill();
    }
  },
  crashTestMs,
);

test(
  "closing the chat while an orphaned agent works leaves its turn open, unless a message waits",
  async () => {
    await crashMidTurn();
    const orphan = await orphanedAgent();
    try {
      // Nothing waits: the close doesn't wait for the agent, and the turn stays open.
      const { chat: idle } = await startEngine(orphan.agent, await readNestTranscript());
      await within(orphan.lookedThrice);
      await within(idle.close());
      closeIndex();
      expect((await readNestTranscript()).turns.map(({ record }) => record.endedAt)).toEqual([
        null,
      ]);

      // A message waits: the close waits for the agent, then runs it.
      const { chat } = await startEngine(orphan.agent, await readNestTranscript());
      const queued = await send(chat, "Please keep this message");
      let closed = false;
      const closing = chat.close().then(() => (closed = true));
      expect(closed).toBe(false);
      orphan.process.kill();
      await within(closing);
      expect((await within(queued.ended)).status).toBe("finished");
      const transcript = await readNestTranscript();
      expect(transcript.turns.map(({ record, rows }) => [record.status, rows[0]])).toEqual([
        ["interrupted", { kind: "message", text: "Take your time" }],
        ["finished", { kind: "message", text: "Please keep this message" }],
      ]);
    } finally {
      orphan.process.kill();
    }
  },
  crashTestMs,
);

test("the same key sent twice sends once and gets the same answer", async () => {
  const { chat } = await openChat("reply");
  const message = { key: "message-key-1", text: "Ping" };
  // A retry while the first send is still being stored, and one after its turn ended.
  const [first, retried] = await within(Promise.all([chat.send(message), chat.send(message)]));
  const record = await within(first.ended);
  const late = await chat.send({ ...message, text: "Ping, changed" });

  for (const answer of [retried, late]) {
    expect(answer).toMatchObject({ key: "message-key-1", turnId: first.turnId, queued: false });
    expect((await within(answer.ended)).id).toBe(record.id);
  }
  const transcript = await readNestTranscript();
  expect(transcript.turns.map(({ rows }) => rows[0])).toEqual([{ kind: "message", text: "Ping" }]);
  expect((await readThreadState(places()))?.sent).toEqual([
    { key: "message-key-1", turnId: first.turnId, queued: false },
  ]);
});

test("a message is stored before the answer, and leaves the queue once its turn starts", async () => {
  const { chat } = await openChat("slow");
  const replying = nextEvent(chat, (event) => event.type === "text");
  const running = await send(chat, "Take your time");
  await within(replying);
  const queued = await send(chat, "Ping");

  expect(queued.queued).toBe(true);
  const stored = await readThreadState(places());
  expect(stored?.queue).toEqual([{ key: queued.key, turnId: queued.turnId, text: "Ping" }]);
  expect(stored?.sent).toEqual([
    { key: running.key, turnId: running.turnId, queued: false },
    { key: queued.key, turnId: queued.turnId, queued: true },
  ]);

  // The fake agent plays "slow" in every turn, so each one is stopped once it replies.
  const queuedReplying = nextEvent(
    chat,
    (event) => event.type === "text" && event.itemId.startsWith(queued.turnId),
  );
  chat.stop();
  await within(queuedReplying);
  expect((await readThreadState(places()))?.queue).toEqual([]);
  chat.stop();
  expect(await within(queued.ended)).toMatchObject({ status: "stopped" });
});

test("a stored message that never started runs when the chat opens again", async () => {
  const message = { key: "message-key-2", turnId: Bun.randomUUIDv7(), text: "Ping" };
  await writeThreadState(places(), {
    version: 1,
    sessions: [],
    folder,
    next: { agent: "claude-code", model: "haiku", effort: null, mode: null },
    sent: [{ key: message.key, turnId: message.turnId, queued: true }],
    queue: [message],
  });
  const { chat } = await startEngine(fakeAgent(["reply"]), { head, turns: [] });

  // The device sends it again, as it got no answer before the stop.
  const sent = await chat.send({ key: message.key, text: message.text });
  expect(sent).toMatchObject({ turnId: message.turnId, queued: true });
  const record = await within(sent.ended);
  expect(record).toMatchObject({ id: message.turnId, status: "finished" });
  const transcript = await readNestTranscript();
  expect(transcript.turns.map(({ record, rows }) => [record.id, rows[0]])).toEqual([
    [message.turnId, { kind: "message", text: "Ping" }],
  ]);
  expect((await readThreadState(places()))?.queue).toEqual([]);
});

test.each([
  [null, "interrupted", null],
  ["The agent is busy.", "failed", "The agent is busy."],
  [
    "API Error: Connection lost mid-response. The response above may be incomplete.",
    "failed",
    "Connection lost.",
  ],
  [
    "API Error: Connection lost while your computer was asleep",
    "failed",
    "API Error: Connection lost while your computer was asleep",
  ],
  [
    "API Error: Unable to connect to API: SSL certificate has expired",
    "failed",
    "API Error: Unable to connect to API: SSL certificate has expired",
  ],
] as const)(
  "losing the session with reason %p marks the reply as %s and restarts the agent on the next message",
  async (reason, status, text) => {
    await writeNewThreadState();
    const agent: EngineAgent = {
      ...fakeAgent(["error", "reply"]),
      sessionAfterError: () => ({ reason }),
    };
    const { chat } = await startEngine(agent, { head, turns: [] });
    const ended = await within((await send(chat, "Ping")).ended);
    expect(ended.status).toBe(status);
    expect(ended.interruption).toBe(reason === null ? "agent-stopped" : undefined);
    const notices = (await readNestTranscript()).turns[0]?.rows.filter(
      ({ kind }) => kind === "notice",
    );
    expect(notices).toEqual(
      text === null ? [] : [expect.objectContaining({ tone: "error", text })],
    );
    // The fake agent switches from "error" to "reply" only when it starts again.
    expect((await within((await send(chat, "Ping again")).ended)).status).toBe("finished");
  },
);

test("a session error after Stop leaves the reply stopped with no error row", async () => {
  await writeNewThreadState();
  const agent: EngineAgent = {
    ...fakeAgent(["error", "reply"]),
    sessionAfterError: () => ({ reason: null }),
  };
  const { chat } = await startEngine(agent, { head, turns: [] });
  // Stop on the first text event, before the engine reads the error.
  const unsubscribe = chat.events.subscribe((event) => {
    if (event.type === "text") chat.stop();
  });
  const sent = await send(chat, "Ping");
  expect((await within(sent.ended)).status).toBe("stopped");
  unsubscribe();
  const rows = (await readNestTranscript()).turns[0]?.rows ?? [];
  expect(rows.filter(({ kind }) => kind === "notice")).toEqual([]);
  expect(logged).toContainEqual(expect.objectContaining({ event: "chats.engine.turn_failed" }));
});

describe("messages that wait", () => {
  const headWaiting = (events: readonly ChatsEvent[]) => {
    const last = events.findLast((event) => event.type === "thread");
    return last?.head.waiting?.map(({ text }) => text) ?? [];
  };
  const replyTo = (chat: Chat, turnId: string) =>
    nextEvent(chat, (event) => event.type === "text" && event.itemId.startsWith(turnId));

  test("stay in order when two devices undo the same message", async () => {
    const { chat, events } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    const running = await send(chat, "Take your time");
    await within(started);
    const first = await send(chat, "First");
    const second = await send(chat, "Second");
    const third = await send(chat, "Third");
    expect(headWaiting(events)).toEqual(["First", "Second", "Third"]);

    expect(await chat.readWaiting(second.key)).toEqual({ text: "Second" });
    // Both devices get the text, as does a later retry.
    const taken = await Promise.all([chat.takeBack(second.key), chat.takeBack(second.key)]);
    expect(taken).toEqual([{ text: "Second" }, { text: "Second" }]);
    expect(await chat.takeBack(second.key)).toEqual({ text: "Second" });
    expect(headWaiting(events)).toEqual(["First", "Third"]);
    expect(await chat.readWaiting(second.key)).toBeNull();
    expect(await chat.takeBack(running.key)).toBeNull();
    expect(chat.wasSent(second.key)).toBe(false);
    expect(chat.wasSent(running.key)).toBe(true);
    expect(events.findLast((event) => event.type === "thread")?.head.state).toBe("running");

    const firstReplies = replyTo(chat, first.turnId);
    chat.stop();
    await within(firstReplies);
    expect(headWaiting(events)).toEqual(["Third"]);
    const thirdReplies = replyTo(chat, third.turnId);
    chat.stop();
    await within(thirdReplies);
    expect(headWaiting(events)).toEqual([]);
    chat.stop();
    await within(third.ended);

    const { turns } = await readNestTranscript();
    expect(turns.map(({ rows }) => rows[0])).toEqual([
      { kind: "message", text: "Take your time" },
      { kind: "message", text: "First" },
      { kind: "message", text: "Third" },
    ]);
    expect((await readThreadState(places()))?.queue).toEqual([]);
  });

  test("after undo, resending with the same key queues one message that can be undone", async () => {
    const { chat, events } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    await send(chat, "Take your time");
    await within(started);
    const message = { key: "message-key-again", text: "Fix the test" };
    const first = await chat.send(message);
    expect(await chat.takeBack(message.key)).toEqual({ text: "Fix the test" });
    const [second, repeated] = await Promise.all([chat.send(message), chat.send(message)]);
    expect(second.turnId).not.toBe(first.turnId);
    expect(repeated.turnId).toBe(second.turnId);
    expect(headWaiting(events)).toEqual(["Fix the test"]);

    expect(await chat.takeBack(message.key)).toEqual({ text: "Fix the test" });
    expect(headWaiting(events)).toEqual([]);
    const saved = await readThreadState(places());
    expect(saved?.queue).toEqual([]);
    expect(saved?.sent.map(({ key }) => key)).not.toContain(message.key);
    chat.stop();
  });

  test("a message sent just as the previous reply ends never appears on the waiting list", async () => {
    const { chat, events } = await openChat("reply");
    const first = await send(chat, "Ping");
    await within(
      nextEvent(chat, (event) => event.type === "thread" && event.head.state === "idle"),
    );
    const second = await send(chat, "Ping again");
    await within(second.ended);
    await within(first.ended);
    const heads = events.flatMap((event) => (event.type === "thread" ? [event.head] : []));
    expect(heads.map(({ state }) => state)).toEqual(["running", "idle", "running", "idle"]);
    expect(heads.every(({ waiting }) => waiting === undefined)).toBe(true);
  });

  test("a message taken back as its turn starts either runs or comes back, never both", async () => {
    const { chat } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    const running = await send(chat, "Take your time");
    await within(started);
    const queued = await send(chat, "Ping");
    const replies = replyTo(chat, queued.turnId);
    chat.stop();
    await within(running.ended);
    const taken = await chat.takeBack(queued.key);
    if (taken === null) {
      await within(replies);
      chat.stop();
      await within(queued.ended);
    }
    await engine?.close();
    const { turns } = await readNestTranscript();
    const ran = turns.some(({ record }) => record.id === queued.turnId);
    expect([taken, ran]).toEqual(taken === null ? [null, true] : [{ text: "Ping" }, false]);
  });

  test("Send now stops the reply once and keeps the other messages in order", async () => {
    const { chat, events } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    const running = await send(chat, "Take your time");
    await within(started);
    const first = await send(chat, "First");
    await send(chat, "Second");
    const third = await send(chat, "Third");

    const replies = replyTo(chat, third.turnId);
    // Two devices tap Send now. Only one stops the reply.
    const answers = await Promise.all([
      chat.sendNow(third.key, running.turnId),
      chat.sendNow(third.key, running.turnId),
    ]);
    expect(answers).toContainEqual({ turnId: running.turnId });
    expect(answers).toContainEqual({ turnId: null });
    expect(await within(running.ended)).toMatchObject({ status: "stopped" });
    await within(replies);
    expect(headWaiting(events)).toEqual(["First", "Second"]);

    // A late tap with the old reply ID must leave the new reply running.
    expect(await chat.sendNow(third.key, running.turnId)).toEqual({ turnId: null });
    expect(await chat.sendNow(first.key, running.turnId)).toEqual({ turnId: null });
    expect(await chat.sendNow("message-key-unknown", third.turnId)).toBeNull();
    expect(headWaiting(events)).toEqual(["First", "Second"]);
    expect(events.findLast((event) => event.type === "turn")?.turn).toMatchObject({
      id: third.turnId,
      status: "running",
    });

    const { turns } = await readNestTranscript();
    expect(turns[0]?.rows).toEqual([
      { kind: "message", text: "Take your time" },
      { kind: "reply-text", text: "Working on it" },
    ]);
    const firstReplies = replyTo(chat, first.turnId);
    chat.stop();
    await within(firstReplies);
    await chat.takeBack((await readThreadState(places()))!.queue[0]!.key);
    chat.stop();
    await within(first.ended);
  });

  test("Send now stops a turn before the agent receives its prompt", async () => {
    const agent = fakeAgent(["reply"]);
    const starting = Promise.withResolvers<void>();
    const mayStart = Promise.withResolvers<void>();
    await writeNewThreadState();
    const { chat } = await startEngine(
      {
        ...agent,
        start: async (cwd) => {
          starting.resolve();
          await mayStart.promise;
          return agent.start(cwd);
        },
      },
      { head, turns: [] },
    );
    const running = await send(chat, "Never mind");
    const queued = await send(chat, "Ping");
    await within(starting.promise);
    // Without this pause, a fast agent could receive the first prompt before we call Send now.
    const answer = await chat.sendNow(queued.key, running.turnId);
    mayStart.resolve();
    expect(answer).toEqual({ turnId: running.turnId });
    expect(await within(running.ended)).toMatchObject({ status: "stopped" });
    expect(await within(queued.ended)).toMatchObject({ status: "finished" });
    const { turns } = await readNestTranscript();
    expect(turns[0]?.rows).toEqual([{ kind: "message", text: "Never mind" }]);
  });

  test("only the first Send now for a reply chooses the next message", async () => {
    const { chat, events } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    const running = await send(chat, "Take your time");
    await within(started);
    const first = await send(chat, "First");
    const second = await send(chat, "Second");
    const replies = replyTo(chat, second.turnId);
    // If the list moves between clicks, the second click can hit another message.
    const answers = await Promise.all([
      chat.sendNow(second.key, running.turnId),
      chat.sendNow(first.key, running.turnId),
    ]);
    expect(answers).toEqual([{ turnId: running.turnId }, { turnId: null }]);
    expect(await chat.sendNow(first.key, running.turnId)).toEqual({ turnId: null });
    await within(replies);
    expect(headWaiting(events)).toEqual(["First"]);
    await chat.takeBack(first.key);
    chat.stop();
    await within(second.ended);
  });

  test("Send now without a reply ID stops a reply that no page shows yet", async () => {
    const { chat } = await openChat("reply");
    const running = await send(chat, "Never mind");
    const queued = await send(chat, "Ping");
    expect(await chat.sendNow(queued.key, null)).toEqual({ turnId: running.turnId });
    expect(await within(running.ended)).toMatchObject({ status: "stopped" });
    expect(await within(queued.ended)).toMatchObject({ status: "finished" });
  });

  test("Send now keeps the first message in front while the chat reconnects", async () => {
    const { chat: before } = await openChat("reply");
    await within((await send(before, "Hello")).ended);
    await engine.close();
    closeIndex();
    const { chat: again } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    again.wake();
    const first = await send(again, "First");
    const second = await send(again, "Second");
    expect(first.queued).toBe(false);
    expect(await again.sendNow(second.key, null)).toEqual({ turnId: first.turnId });
    expect(await within(first.ended)).toMatchObject({ status: "stopped" });
    expect(await within(second.ended)).toMatchObject({ status: "finished" });
    const { turns } = await readNestTranscript();
    expect(turns.map(({ record }) => record.id).slice(1)).toEqual([first.turnId, second.turnId]);
  });

  test("Send now cancels the pending permission request", async () => {
    const { chat, events } = await openChat("permission");
    const asked = nextEvent(chat, (event) => event.type === "request");
    const running = await send(chat, "Ping");
    await within(asked);
    const queued = await send(chat, "Another");
    const askedAgain = nextEvent(
      chat,
      (event) => event.type === "request" && event.request.turnId === queued.turnId,
    );
    await chat.sendNow(queued.key, running.turnId);
    expect(await within(running.ended)).toMatchObject({ status: "stopped" });
    await within(askedAgain);
    const closed = events.filter((event) => event.type === "request-closed");
    expect(closed).toEqual([expect.objectContaining({ answer: "cancelled" })]);
    chat.stop();
    await within(queued.ended);
  });

  test("Send now saves the new order before it stops the reply", async () => {
    const { chat } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    await send(chat, "Take your time");
    await within(started);
    await send(chat, "First");
    const second = await send(chat, "Second");
    // Pass null to check the saved order as a restart would see it before the stop.
    expect(await chat.sendNow(second.key, null)).toEqual({ turnId: null });
    const saved = await readThreadState(places());
    expect(saved?.queue.map(({ text }) => text)).toEqual(["Second", "First"]);
    for (const { key } of saved?.queue ?? []) await chat.takeBack(key);
    chat.stop();
  });

  test("keep their order when the chat opens again", async () => {
    const queue = ["One", "Two", "Three"].map((text, n) => ({
      key: `message-key-${n}`,
      turnId: Bun.randomUUIDv7(),
      text,
    }));
    await writeThreadState(places(), {
      version: 1,
      sessions: [],
      folder,
      next: { agent: "claude-code", model: "haiku", effort: null, mode: null },
      sent: queue.map(({ key, turnId }) => ({ key, turnId, queued: true })),
      queue,
    });
    const { chat } = await startEngine(fakeAgent(["reply"]), { head, turns: [] });
    const last = await chat.send(queue[2]!);
    await within(last.ended);
    const { turns } = await readNestTranscript();
    expect(turns.map(({ record }) => record.id)).toEqual(queue.map(({ turnId }) => turnId));
  });
});

describe("Retry on the chat's last reply", () => {
  test("runs the message again as a turn of its own, with one message in the chat", async () => {
    const { chat, events } = await openChat("crash", "reply");
    const first = await within((await send(chat, "Ping")).ended);
    expect(first.status).toBe("interrupted");

    // Two devices request a retry. Both get the same answer and only one attempt starts.
    const [one, two] = await Promise.all([
      chat.retry(first.id, "retry-key-1"),
      chat.retry(first.id, "retry-key-2"),
    ]);
    if (!one || !two) throw new Error("The retry was refused.");
    expect(two.turnId).toBe(one.turnId);
    const second = await within(one.ended);
    expect(second).toMatchObject({ status: "finished", retryOf: first.id, parent: first.id });

    const transcript = await readNestTranscript();
    expect(transcript.turns.map(({ record, rows }) => [record.id, rows])).toEqual([
      [
        first.id,
        [
          { kind: "message", text: "Ping" },
          { kind: "reply-text", text: "Starting" },
        ],
      ],
      [
        second.id,
        [
          // The agent that died had no saved session, so a new one reads the first attempt.
          { kind: "event", text: "Claude Code was asked to read the transcript first." },
          { kind: "reply-text", text: "pong" },
        ],
      ],
    ]);
    // The live rows have the IDs a reload gives them.
    const live = events.flatMap((event) =>
      event.type === "item" && event.item.kind !== "thinking" ? [event.item.id] : [],
    );
    const window = timelineWindow({ transcript, events: [], seq: 0 }, [], { limit: 50 });
    expect(live).toEqual(window.items.map(({ id }) => id).reverse());
    expect(live).toEqual([`${first.id}:0`, `${first.id}:1`, `${second.id}:0`, `${second.id}:1`]);

    // A third device gets the same answer. The new reply finished normally, so retrying it fails.
    expect(await chat.retry(first.id, "retry-key-3")).toMatchObject({ turnId: second.id });
    expect(await chat.retry(second.id, "retry-key-4")).toBeNull();
  });

  test("goes back to the first message through every attempt, and leaves older turns alone", async () => {
    const { chat } = await openChat("crash", "error", "reply");
    const first = await within((await send(chat, "Ping")).ended);
    const again = await chat.retry(first.id, "retry-key-1");
    const second = await within(again?.ended ?? Promise.reject(new Error("Refused.")));
    expect(second.status).toBe("failed");
    const last = await chat.retry(second.id, "retry-key-2");
    await within(last?.ended ?? Promise.reject(new Error("Refused.")));
    const { turns } = await readNestTranscript();
    expect(turns.flatMap(({ rows }) => rows).filter(({ kind }) => kind === "message")).toEqual([
      { kind: "message", text: "Ping" },
    ]);

    await within((await send(chat, "Ping again")).ended);
    const { turns: now } = await readNestTranscript();
    expect(await chat.retry(now.at(-2)?.record.id ?? "", "retry-key-3")).toBeNull();
  });

  test.each([
    ["refused", "refusal"],
    ["finished", "max_tokens"],
    ["finished", "max_turn_requests"],
  ] as const)("retries a reply with status %s and stop reason %s", async (status, stopReason) => {
    const { chat: before } = await openChat("reply");
    const first = await within((await send(before, "Ping")).ended);
    await engine.close();
    closeIndex();
    // Set the ending in the transcript because the test agent can't refuse or hit either limit.
    const transcript = await readNestTranscript();
    const { chat } = await startEngine(fakeAgent(["reply"]), {
      ...transcript,
      turns: transcript.turns.map((turn) => ({
        ...turn,
        record: { ...turn.record, status, stopReason },
      })),
    });
    const again = await chat.retry(first.id, "retry-key-1");
    const second = await within(again?.ended ?? Promise.reject(new Error("Refused.")));
    expect(second).toMatchObject({ status: "finished", retryOf: first.id });
    const { turns } = await readNestTranscript();
    expect(turns.map(({ record }) => record.stopReason)).toEqual([stopReason, second.stopReason]);
    expect(turns[1]?.rows).toContainEqual({ kind: "reply-text", text: "pong" });
  });

  test("starts a message whose agent couldn't start, without asking it to read the chat", async () => {
    await writeNewThreadState();
    let starts = 0;
    const works = fakeAgent(["reply"]);
    const agent: EngineAgent = {
      ...works,
      start: async (cwd) => {
        starts += 1;
        if (starts === 1) throw new AgentStartError("No program.");
        return works.start(cwd);
      },
    };
    const { chat } = await startEngine(agent, { head, turns: [] });
    const first = await within((await send(chat, "Ping")).ended);
    expect(first.status).toBe("failed");
    const again = await chat.retry(first.id, "retry-key-1");
    await within(again?.ended ?? Promise.reject(new Error("Refused.")));
    const { turns } = await readNestTranscript();
    expect(turns.at(-1)?.rows).toEqual([{ kind: "reply-text", text: "pong" }]);
  });

  describe.each([
    ["the program can't be opened", "opened"],
    ["the agent requires sign-in", "sign-in"],
    ["the program quits", "quit"],
    ["the program isn't installed", "installed"],
  ] as const)("when %s", (_, cause) => {
    /** Keep the same failure across retries and restarts until the test clears `broken`. */
    const startsOnceFixed = () => {
      const works = fakeAgent(["reply"]);
      const agent = {
        ...works,
        broken: true,
        start: async (cwd: string) => {
          if (!agent.broken) return works.start(cwd);
          if (cause === "installed") {
            throw new AgentStartError("`claude` isn't installed.");
          }
          const program =
            cause === "opened"
              ? { command: path.join(root, "no-such-program"), args: [] }
              : fakeAgentCommand("reply", { refuseNewSession: cause });
          return startAgentProcess({ ...program, cwd, log: () => {} });
        },
      };
      return agent;
    };
    const pong = { kind: "reply-text", text: "pong" } as const;

    test.each([
      ["", false],
      [", even after a service restart", true],
    ] as const)("answers the original message once the agent can start%s", async (_, restarts) => {
      await writeNewThreadState();
      const agent = startsOnceFixed();
      let { chat } = await startEngine(agent, { head, turns: [] });
      const first = await within((await send(chat, "Ping")).ended);
      expect(first.status).toBe("failed");
      const still = await chat.retry(first.id, "retry-key-1");
      const second = await within(still?.ended ?? Promise.reject(new Error("Refused.")));
      expect(second.status).toBe("failed");
      if (restarts) {
        await engine.close();
        closeIndex();
        ({ chat } = await startEngine(agent, await readNestTranscript()));
      }
      agent.broken = false;
      const again = await chat.retry(second.id, "retry-key-2");
      const last = await within(again?.ended ?? Promise.reject(new Error("Refused.")));
      expect(last.status).toBe("finished");
      const { turns } = await readNestTranscript();
      expect(turns.map(({ rows }) => rows)).toEqual([
        [{ kind: "message", text: "Ping" }, expect.objectContaining({ kind: "notice" })],
        [expect.objectContaining({ kind: "notice" })],
        [pong],
      ]);
    });

    test("resumes the same session after Chats restarts and the agent fails to start", async () => {
      protocol = { sessions: { folder: await sessionsFolder() } };
      await writeNewThreadState();
      const agent = startsOnceFixed();
      agent.broken = false;
      let { chat } = await startEngine(agent, { head, turns: [] });
      await within((await send(chat, "One")).ended);
      const { sessionId } = await savedSession(protocol.sessions!.folder);
      await engine.close();
      closeIndex();

      agent.broken = true;
      ({ chat } = await startEngine(agent, await readNestTranscript()));
      const failed = await within((await send(chat, "Two")).ended);
      expect(failed.status).toBe("failed");
      agent.broken = false;
      const again = await chat.retry(failed.id, "retry-key-1");
      const last = await within(again?.ended ?? Promise.reject(new Error("Refused.")));
      expect(last.status).toBe("finished");
      // A resumed session needs no prompt to read the transcript.
      expect((await readNestTranscript()).turns.at(-1)?.rows).toEqual([pong]);
      const after = await savedSession(protocol.sessions!.folder);
      expect(after.sessionId).toBe(sessionId);
      expect(after.saved?.messages.map(({ text }) => text)).toEqual(["One", "Two"]);
    });

    test("gives each queued message its own turn after a failure", async () => {
      await writeNewThreadState();
      const agent = startsOnceFixed();
      const { chat } = await startEngine(agent, { head, turns: [] });
      const [first, second, third] = await Promise.all(
        ["One", "Two", "Three"].map((text) => send(chat, text)),
      );
      if (!first || !second || !third) throw new Error("A message wasn't sent.");
      expect((await within(first.ended)).status).toBe("failed");
      agent.broken = false;
      await within(third.ended);
      const { turns } = await readNestTranscript();
      expect(turns.map(({ rows }) => rows[0])).toEqual([
        { kind: "message", text: "One" },
        { kind: "message", text: "Two" },
        { kind: "message", text: "Three" },
      ]);
      expect(turns.at(-1)?.record.status).toBe("finished");
      expect(turns.at(-1)?.rows).toContainEqual(pong);
    });
  });
});

/** The folder the fake agent saves its sessions in, so they outlive its program. */
async function sessionsFolder(): Promise<string> {
  const sessions = path.join(root, "sessions");
  await mkdir(sessions, { recursive: true });
  return sessions;
}

/** The chat's saved session, by the ID in its thread state. */
async function savedSession(sessions: string) {
  const sessionId = (await readThreadState(places()))?.sessions[0]?.sessionId;
  if (!sessionId) throw new Error("The chat saved no session.");
  return { sessionId, saved: readSavedSession(sessions, sessionId) };
}

/** Chooses `next` for the chat's next turn, as the device would. */
async function choose(next: { effort: string | null; mode: string | null }) {
  const state = await readThreadState(places());
  if (!state) throw new Error("The chat has no thread state.");
  await writeThreadState(places(), { ...state, next: { ...state.next, ...next } });
}

describe("a chat's model and effort", () => {
  const options = () => readAgentOptions(stateFolder, "claude-code");
  const levels = async (model: string) =>
    (await options())?.models.find(({ id }) => id === model)?.efforts?.map(({ id }) => id) ?? null;

  test("saves all models and learns effort levels as the session switches models", async () => {
    const { chat } = await openChat("reply");
    await within((await send(chat, "Ping")).ended);
    expect((await options())?.model).toBe("default");
    expect((await options())?.models.map(({ id }) => id)).toEqual([
      "default",
      "haiku",
      "sonnet",
      "mini",
    ]);
    expect(await levels("haiku")).toEqual(["low", "medium"]);
    expect(await levels("sonnet")).toBeNull();

    await chat.choose({ model: "sonnet", effort: null });
    await within((await send(chat, "Ping")).ended);
    expect(await levels("sonnet")).toEqual(["low", "medium", "high"]);
    expect(await levels("haiku")).toEqual(["low", "medium"]);
    await chat.choose({ model: "mini", effort: null });
    await within((await send(chat, "Ping")).ended);
    expect(await levels("mini")).toEqual([]);
  });

  test("updates the thread head immediately and uses the new settings next turn", async () => {
    const { chat, events } = await openChat("reply");
    await within((await send(chat, "Ping")).ended);
    expect(chat.model).toBe("haiku");
    await chat.choose({ model: "sonnet", effort: "high" });
    const head = events.findLast((event) => event.type === "thread")?.head;
    expect(head).toMatchObject({ state: "idle", next: { model: "sonnet", effort: "high" } });
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", model: "sonnet", effort: "high" });
    expect(chat.model).toBe("sonnet");
  });

  test("finishes the turn even when the model lacks the requested effort level", async () => {
    const { chat } = await openChat("reply");
    await chat.choose({ model: "haiku", effort: "high" });
    const first = await within((await send(chat, "Ping")).ended);
    expect(first).toMatchObject({ status: "finished", model: "haiku", effort: "medium" });
    await chat.choose({ model: "mini", effort: "high" });
    const second = await within((await send(chat, "Ping")).ended);
    expect(second).toMatchObject({ status: "finished", model: "mini", effort: null });
  });

  test("clearing both choices restores the agent's defaults", async () => {
    await writeNewThreadState();
    const { chat } = await startEngine(fakeAgent(["reply"]), { head, turns: [] });
    await chat.choose({ model: null, effort: null });
    await within((await send(chat, "Ping")).ended);
    await chat.choose({ model: "haiku", effort: "low" });
    await within((await send(chat, "Ping")).ended);
    await chat.choose({ model: null, effort: null });
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", model: "default", effort: "medium" });
  });

  test.each([{ v1Only: true }, { v1Only: false }])(
    "uses the default model after the chat clears its choice and the agent restarts (%p)",
    async ({ v1Only }) => {
      protocol = { v1Only, sessions: { folder: await sessionsFolder() } };
      await writeNewThreadState();
      const { chat } = await startEngine(fakeAgent(["reply"]), { head, turns: [] });
      await within((await send(chat, "Ping")).ended);
      expect((await options())?.model).toBe("default");
      await chat.choose({ model: null, effort: null });
      await engine.close();
      closeIndex();

      const { chat: again } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
      const record = await within((await send(again, "Ping")).ended);
      expect(record).toMatchObject({ status: "finished", model: "default", effort: "medium" });
      expect((await options())?.model).toBe("default");
    },
    crashTestMs,
  );

  test("keeps the last three distinct choices, newest first", async () => {
    const { chat } = await openChat("reply");
    for (const [model, effort] of [
      ["haiku", "low"],
      ["haiku", "medium"],
      ["sonnet", "high"],
      ["mini", null],
      ["haiku", "medium"],
    ] as const) {
      await chat.choose({ model, effort });
      await within((await send(chat, "Ping")).ended);
    }
    expect(await readRecentChoices(stateFolder)).toEqual([
      { agent: "claude-code", model: "haiku", effort: "medium" },
      { agent: "claude-code", model: "mini", effort: null },
      { agent: "claude-code", model: "sonnet", effort: "high" },
    ]);
  }, 20_000);
});

describe("a chat that chose no mode", () => {
  // The fake agent starts in "default", so "plan" shows the start mode was set.
  test("runs in its agent's start mode", async () => {
    await writeNewThreadState();
    const { chat } = await startEngine(fakeAgent(["reply"], { startMode: "plan" }), {
      head,
      turns: [],
    });
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", mode: "plan" });
  });

  test("runs in the mode it chose, over the agent's start mode", async () => {
    await writeNewThreadState();
    await choose({ effort: null, mode: "acceptEdits" });
    const { chat } = await startEngine(fakeAgent(["reply"], { startMode: "plan" }), {
      head,
      turns: [],
    });
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", mode: "acceptEdits" });
  });

  test(
    "picks up its session after a restart in its agent's start mode",
    async () => {
      const sessions = await sessionsFolder();
      protocol = { sessions: { folder: sessions } };
      await writeNewThreadState();
      const agent = () => fakeAgent(["reply"], { startMode: "plan" });
      const { chat } = await startEngine(agent(), { head, turns: [] });
      await within((await send(chat, "Ping")).ended);
      await engine.close();
      closeIndex();

      const { chat: again } = await startEngine(agent(), await readNestTranscript());
      const second = await within((await send(again, "Ping again")).ended);

      expect(second).toMatchObject({ status: "finished", mode: "plan" });
      const { saved } = await savedSession(sessions);
      expect(saved?.pickups[0]?.configOptions).toContainEqual({ configId: "mode", value: "plan" });
    },
    crashTestMs,
  );
});

describe.each([{ v1Only: true }, { v1Only: false }])("a chat's mode (%p)", ({ v1Only }) => {
  const heads = (events: ChatsEvent[]) =>
    events.flatMap((event) => (event.type === "thread" ? [event.head] : []));
  beforeEach(() => {
    protocol = { v1Only };
  });

  test("is kept before a session, and used by the first turn", async () => {
    const { chat, events } = await openChat("reply");
    expect(chat.modes).toBeNull();
    await chat.chooseMode("plan");
    expect(heads(events).at(-1)?.next.mode).toBe("plan");
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", mode: "plan" });
  });

  test("changes at once in a running turn, and stays for the next", async () => {
    const { chat, events } = await openChat("slow");
    const replying = nextEvent(chat, (event) => event.type === "text");
    const { ended } = await send(chat, "Ping");
    await within(replying);
    await chat.chooseMode("acceptEdits");
    expect(chat.modes?.current).toBe("acceptEdits");
    expect(heads(events).at(-1)).toMatchObject({ state: "running", next: { mode: "acceptEdits" } });
    chat.stop();
    await within(ended);
    const again = nextEvent(chat, (event) => event.type === "text");
    const next = await send(chat, "Ping");
    await within(again);
    chat.stop();
    expect((await within(next.ended)).mode).toBe("acceptEdits");
  });

  test("follows a change the agent makes by itself", async () => {
    const { chat, events } = await openChat("own-mode");
    await chat.chooseMode("plan");
    const changed = nextEvent(
      chat,
      (event) => event.type === "thread" && event.head.next.mode === "acceptEdits",
    );
    await within((await send(chat, "Ping")).ended);
    await within(changed);
    expect(chat.modes?.current).toBe("acceptEdits");
    expect(heads(events).at(-1)?.next.mode).toBe("acceptEdits");
  });

  test.each([[true], [undefined]])(
    "clears an unapproved risky mode in a new session (v1Only: %p)",
    async (v1Only) => {
      protocol = { v1Only };
      await writeNewThreadState();
      const agent = () => fakeAgent(["own-risky-mode", "reply"], { startMode: "plan" });
      const { chat } = await startEngine(agent(), { head, turns: [] });
      const changed = nextEvent(
        chat,
        (event) => event.type === "thread" && event.head.next.mode === "bypassPermissions",
      );
      await within((await send(chat, "Ping")).ended);
      await within(changed);
      expect(chat.modes?.current).toBe("bypassPermissions");
      expect(chat.riskyModesAllowed).toBe(false);

      // Reopen the saved chat to check which mode carries over.
      await engine.close();
      closeIndex();
      const { chat: again } = await startEngine(
        fakeAgent(["reply"], { startMode: "plan" }),
        await readNestTranscript(),
      );
      const record = await within((await send(again, "Ping again")).ended);
      expect(record).toMatchObject({ status: "finished", mode: "plan" });
      expect(again.next.mode).toBeNull();
      expect(again.riskyModesAllowed).toBe(false);
    },
  );

  test("restores the start mode before the next turn in the same session", async () => {
    await writeNewThreadState();
    const { chat } = await startEngine(fakeAgent(["own-risky-mode"], { startMode: "plan" }), {
      head,
      turns: [],
    });
    await within((await send(chat, "Ping")).ended);
    const second = await within((await send(chat, "Ping again")).ended);
    expect(second.mode).toBe("plan");
    expect(chat.riskyModesAllowed).toBe(false);
  });

  // Removing write permission cannot reliably force a save failure on Windows or as root.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "restores the previous mode when saving the new choice fails",
    async () => {
      const { chat } = await openChat("reply");
      await within((await send(chat, "Ping")).ended);
      await chat.chooseMode("plan");
      const saved = chatsStatePlaces(stateFolder).thread(nestId, head.id).folder;
      await chmod(saved, 0o500);
      try {
        const change = chat.chooseMode("bypassPermissions", { risky: true });
        await expect(change).rejects.not.toBeInstanceOf(ModeRefusedError);
      } finally {
        await chmod(saved, 0o700);
      }
      expect(chat.modes?.current).toBe("plan");
      expect(chat.next.mode).toBe("plan");
      expect(chat.riskyModesAllowed).toBe(false);
    },
  );

  test("setting the start mode isn't taken for the user's choice", async () => {
    await writeNewThreadState();
    const { chat } = await startEngine(fakeAgent(["reply"], { startMode: "plan" }), {
      head,
      turns: [],
    });
    await within((await send(chat, "Ping")).ended);
    expect(chat.modes?.current).toBe("plan");
    expect(chat.next.mode).toBeNull();
  });

  test("keeps the previous mode when the agent refuses the requested mode", async () => {
    const { chat } = await openChat("reply");
    await within((await send(chat, "Ping")).ended);
    await expect(chat.chooseMode("no-such-mode")).rejects.toBeInstanceOf(ModeRefusedError);
    expect(chat.next.mode).toBeNull();
    expect(chat.modes?.current).toBe("default");
  });

  test("goes back to the start mode when the agent dropped the chosen one", async () => {
    await writeNewThreadState();
    await choose({ effort: null, mode: "gone" });
    const { chat, events } = await startEngine(fakeAgent(["reply"], { startMode: "plan" }), {
      head,
      turns: [],
    });
    const record = await within((await send(chat, "Ping")).ended);
    expect(record).toMatchObject({ status: "finished", mode: "plan" });
    expect(heads(events).at(-1)?.next.mode).toBeNull();
  });
});

type SavedPickUp = SavedSession["pickups"][number]["method"];
type Protocol = { v1Only?: boolean; resume?: boolean; load?: boolean };

const pickUps: [string, Protocol, SavedPickUp][] = [
  ["version 1 resumes", { v1Only: true }, "session/resume"],
  ["version 1 loads, when it can't resume,", { v1Only: true, resume: false }, "session/load"],
  ["version 2 resumes", {}, "session/resume"],
];

test.each(pickUps)(
  "%s the session after a restart, with the chat's model, effort and mode",
  async (_, { v1Only, resume }, method) => {
    const sessions = await sessionsFolder();
    protocol = { v1Only, sessions: { folder: sessions, resume } };
    const { chat } = await openChat("reply");
    const first = await within((await send(chat, "Ping")).ended);
    await engine.close();
    closeIndex();
    await choose({ effort: "low", mode: "plan" });

    const { chat: again } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    const second = await within((await send(again, "Ping again")).ended);

    expect(second).toMatchObject({
      status: "finished",
      parent: first.id,
      model: "haiku",
      effort: "low",
      mode: "plan",
    });
    const { saved } = await savedSession(sessions);
    expect(saved?.pickups).toEqual([
      {
        method,
        configOptions: [
          // The session can report Haiku's effort levels only after the switch.
          { configId: "model", value: "haiku" },
          { configId: "mode", value: "plan" },
        ],
        replayed: method === "session/load",
      },
    ]);
    expect(saved?.messages.map(({ text }) => text)).toEqual(["Ping", "Ping again"]);
    expect((await readThreadState(places()))?.sessions).toEqual([
      expect.objectContaining({ syncedThrough: second.id }),
    ]);
  },
  crashTestMs,
);

const newSessions: [string, Protocol & { forget?: boolean }][] = [
  ["version 1 offers neither resume nor load", { v1Only: true, resume: false, load: false }],
  ["version 2 no longer has the session", { forget: true }],
];

test.each(newSessions)(
  "a restart starts a new session when %s",
  async (_, { v1Only, resume, load, forget = false }) => {
    const sessions = await sessionsFolder();
    protocol = { v1Only, sessions: { folder: sessions, resume, load } };
    const { chat } = await openChat("reply");
    await within((await send(chat, "Ping")).ended);
    await engine.close();
    closeIndex();
    const { sessionId } = await savedSession(sessions);
    if (forget) await rm(path.join(sessions, `${sessionId}.json`));

    const { chat: again } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    const second = await within((await send(again, "Ping again")).ended);

    expect(second.status).toBe("finished");
    const state = await readThreadState(places());
    expect(state?.sessions).toEqual([expect.objectContaining({ syncedThrough: second.id })]);
    expect(state?.sessions[0]?.sessionId).not.toBe(sessionId);
    if (!forget) expect(readSavedSession(sessions, sessionId)?.pickups).toEqual([]);
  },
  crashTestMs,
);

test(
  "a restart in version 2 sends the turn's key again, and the agent that has it runs no second turn",
  async () => {
    const sessions = await sessionsFolder();
    protocol = { sessions: { folder: sessions } };
    await crashMidTurn({ protocol });
    const left = (await readNestTranscript()).turns[0]?.record;
    if (!left) throw new Error("The killed engine left no turn.");
    const turnId = left.id;
    // If the engine stops before saving an event, recovery uses the turn's start time.
    const stopped = stoppedAt(left.startedAt, await eventsSavedAt(places()));

    const { chat } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    const next = await within((await send(chat, "Ping")).ended);

    expect(next).toMatchObject({ status: "finished", parent: turnId });
    const transcript = await readNestTranscript();
    expect(transcript.turns.map(({ record, rows }) => [record.status, rows])).toEqual([
      ["interrupted", [{ kind: "message", text: "Take your time" }]],
      [
        "finished",
        [
          { kind: "message", text: "Ping" },
          { kind: "reply-text", text: "pong" },
        ],
      ],
    ]);
    expect(transcript.turns[0]?.record.interruption).toBe("server-restarted");
    expect(transcript.turns[0]?.record.endedAt).toBe(stopped);
    const { saved } = await savedSession(sessions);
    // The agent got the first message once, and the history before the key again.
    expect(saved?.messages.map(({ key, text }) => [key, text])).toEqual([
      ["take-your-time", "Take your time"],
      [expect.any(String), "Ping"],
    ]);
    expect(saved?.pickups).toEqual([
      {
        method: "session/resume",
        configOptions: [{ configId: "model", value: "haiku" }],
        replayed: true,
      },
    ]);
  },
  crashTestMs,
);

test(
  "a restart in version 2 runs the turn again when the agent never got its message",
  async () => {
    const sessions = await sessionsFolder();
    protocol = { sessions: { folder: sessions } };
    await crashMidTurn({ protocol });
    const turnId = (await readNestTranscript()).turns[0]?.record.id;
    if (!turnId) throw new Error("The killed engine saved no turn.");
    // The agent saved the session, but not the message, as when it died before it could.
    const { sessionId, saved } = await savedSession(sessions);
    await writeFile(
      path.join(sessions, `${sessionId}.json`),
      JSON.stringify({ ...saved, messages: [] }),
    );

    const { chat } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    const finished = nextEvent(
      chat,
      (event) =>
        event.type === "turn" && event.turn.id === turnId && event.turn.status === "finished",
    );
    await within(finished);

    const transcript = await readNestTranscript();
    expect(transcript.turns.map(({ record, rows }) => [record.id, record.status, rows])).toEqual([
      [
        turnId,
        "finished",
        [
          { kind: "message", text: "Take your time" },
          { kind: "reply-text", text: "pong" },
        ],
      ],
    ]);
    expect((await savedSession(sessions)).saved?.messages.map(({ text }) => text)).toEqual([
      "Take your time",
    ]);
  },
  crashTestMs,
);

test(
  "a chat written under the agent's old name still recovers, and its old turns keep their heading",
  async () => {
    const sessions = await sessionsFolder();
    protocol = { sessions: { folder: sessions } };
    const first = await openChat("reply");
    await within((await send(first.chat, "Ping")).ended);
    await engine.close();
    closeIndex();
    // Killed mid-turn under the old name, once the agent had the hand-off.
    await crashMidTurn({ protocol, earlier: true });
    const transcript = await readNestTranscript();
    const turnId = transcript.turns[1]?.record.id;
    if (!turnId) throw new Error("The killed engine saved no second turn.");
    expect(transcript.turns.map(({ agentName }) => agentName)).toEqual([
      "Claude Code",
      "Claude Code",
    ]);
    const { sessionId, saved } = await savedSession(sessions);
    await writeFile(
      path.join(sessions, `${sessionId}.json`),
      JSON.stringify({ ...saved, messages: [] }),
    );

    // The same agent, now named as the ACP Registry names it.
    const renamed = { ...fakeAgent(["reply"]), name: "Claude Agent" };
    const { chat } = await startEngine(renamed, transcript);
    const ended = nextEvent(
      chat,
      (event) =>
        event.type === "turn" &&
        event.turn.id === turnId &&
        event.turn.status !== "running" &&
        event.turn.status !== "waiting",
    );
    await within(ended);

    // Its own hand-off line under the old name isn't a reply, so the turn runs, not interrupted.
    const after = await readNestTranscript();
    expect(after.turns[1]?.record.status).toBe("finished");
    expect(after.turns.map(({ agentName }) => agentName)).toEqual(["Claude Code", "Claude Code"]);
    expect(after.turns[0]?.rows).toEqual(transcript.turns[0]?.rows);
    await within((await send(chat, "Again")).ended);
    expect((await readNestTranscript()).turns.map(({ agentName }) => agentName)).toEqual([
      "Claude Code",
      "Claude Code",
      "Claude Agent",
    ]);
  },
  crashTestMs,
);

test(
  "an old-name turn whose hand-off line is written again keeps that name, so a second cut-off still recovers",
  async () => {
    const sessions = await sessionsFolder();
    protocol = { sessions: { folder: sessions } };
    const first = await openChat("reply");
    await within((await send(first.chat, "Ping")).ended);
    await engine.close();
    closeIndex();
    // Cut off under "Claude Code" once the agent had the hand-off, which it never saved, and the
    // stop lost the event line, so the resumed turn writes it again.
    await crashMidTurn({ protocol, earlier: true });
    const crashed = await readNestTranscript();
    const turnId = crashed.turns[1]?.record.id;
    if (!turnId) throw new Error("The killed engine saved no second turn.");
    const { sessionId, saved } = await savedSession(sessions);
    const forget = () =>
      writeFile(
        path.join(sessions, `${sessionId}.json`),
        JSON.stringify({ ...saved, messages: [] }),
      );
    await forget();
    const lostLine = {
      ...crashed,
      turns: crashed.turns.map((turn) => ({
        ...turn,
        rows: turn.rows.filter(({ kind }) => kind !== "event"),
      })),
    };
    const kept = (await readEvents(places())).filter(
      (event) => event.type !== "item" || event.item.kind !== "event",
    );
    await clearEvents(places());
    await appendEvents(places(), kept);

    const renamed = { ...fakeAgent(["reply"]), name: "Claude Agent" };
    const finished = (chat: Chat) =>
      nextEvent(
        chat,
        (event) =>
          event.type === "turn" &&
          event.turn.id === turnId &&
          event.turn.status !== "running" &&
          event.turn.status !== "waiting",
      );
    const once = await startEngine(renamed, lostLine);
    await within(finished(once.chat));
    // Its line names the agent as its heading does, not as the agent is named now.
    const resumed = (await readNestTranscript()).turns[1];
    expect(resumed?.agentName).toBe("Claude Code");
    expect(resumed?.rows.slice(0, 2)).toEqual([
      { kind: "message", text: "Take your time" },
      { kind: "event", text: "Claude Code was asked to read the transcript first." },
    ]);
    await engine.close();
    closeIndex();

    // Cut off again before any reply: the line written again is all the turn has, and the agent
    // saved nothing.
    await forget();
    const againCut = {
      ...crashed,
      turns: crashed.turns.map((turn, at) =>
        at === 1 ? { ...turn, rows: resumed?.rows.slice(0, 2) ?? [] } : turn,
      ),
    };
    await clearEvents(places());
    await appendEvents(places(), kept);
    const twice = await startEngine(renamed, againCut);
    await within(finished(twice.chat));

    const after = await readNestTranscript();
    expect(after.turns[1]?.record.status).toBe("finished");
    expect(after.turns[1]?.rows).toEqual([
      { kind: "message", text: "Take your time" },
      { kind: "event", text: "Claude Code was asked to read the transcript first." },
      { kind: "reply-text", text: "pong" },
    ]);
    // The message is sent again, rather than the turn ending interrupted.
    const sent = (await savedSession(sessions)).saved?.messages.map(({ text }) => text) ?? [];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEndWith("Take your time");
  },
  crashTestMs,
);

test(
  "a turn recovered after a restart still ends when the index can't be saved",
  async () => {
    protocol = { sessions: { folder: await sessionsFolder() } };
    await crashMidTurn({ protocol });
    const { chat } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    failIndex();
    const ended = await within(
      nextEvent(
        chat,
        (event) =>
          event.type === "turn" &&
          event.turn.status !== "running" &&
          event.turn.status !== "waiting",
      ),
    );
    expect(ended).toMatchObject({
      turn: { status: "interrupted" },
    });
    expect(logged).toContainEqual(
      expect.objectContaining({ event: "chats.engine.turn_not_saved", what: "index" }),
    );
  },
  crashTestMs,
);

for (const lost of [false, true]) {
  test(
    `a restart in version 2 sends a hand-off again, link and all, when the agent never got it${lost ? ", though the stop lost its event line" : ""}`,
    async () => {
      const sessions = await sessionsFolder();
      protocol = { sessions: { folder: sessions } };
      const first = await openChat("reply");
      await within((await send(first.chat, "Ping")).ended);
      await engine.close();
      closeIndex();
      // A new session, so the second turn hands off; the engine is killed once the agent has it.
      await crashMidTurn({ protocol, earlier: true });
      let transcript = await readNestTranscript();
      const turnId = transcript.turns[1]?.record.id;
      if (!turnId) throw new Error("The killed engine saved no second turn.");
      // The agent saved the session, but not the message, as when it died before it could.
      const { sessionId, saved } = await savedSession(sessions);
      await writeFile(
        path.join(sessions, `${sessionId}.json`),
        JSON.stringify({ ...saved, messages: [] }),
      );
      if (lost) {
        // As when the engine stopped before the event line reached the transcript or the log.
        transcript = {
          ...transcript,
          turns: transcript.turns.map((turn) => ({
            ...turn,
            rows: turn.rows.filter(({ kind }) => kind !== "event"),
          })),
        };
        const kept = (await readEvents(places())).filter(
          (event) => event.type !== "item" || event.item.kind !== "event",
        );
        await clearEvents(places());
        await appendEvents(places(), kept);
      }

      const { chat } = await startEngine(fakeAgent(["reply"]), transcript);
      const ended = nextEvent(
        chat,
        (event) =>
          event.type === "turn" &&
          event.turn.id === turnId &&
          event.turn.status !== "running" &&
          event.turn.status !== "waiting",
      );
      await within(ended);

      const after = await readNestTranscript();
      expect(after.turns[1]?.record.status).toBe("finished");
      expect(after.turns[1]?.rows).toEqual([
        { kind: "message", text: "Take your time" },
        { kind: "event", text: "Claude Code was asked to read the transcript first." },
        { kind: "reply-text", text: "pong" },
      ]);
      expect((await savedSession(sessions)).saved?.messages.map(({ text }) => text)).toEqual([
        `${handOffSentence}\n\nTake your time`,
      ]);
    },
    crashTestMs,
  );
}

test(
  "a restart in version 1 never sends the turn again",
  async () => {
    const sessions = await sessionsFolder();
    protocol = { v1Only: true, sessions: { folder: sessions } };
    await crashMidTurn({ protocol });

    const { chat } = await startEngine(fakeAgent(["reply"]), await readNestTranscript());
    const next = await within((await send(chat, "Ping")).ended);

    expect(next.status).toBe("finished");
    const transcript = await readNestTranscript();
    expect(transcript.turns.map(({ record, rows }) => [record.status, rows[0]])).toEqual([
      ["interrupted", { kind: "message", text: "Take your time" }],
      ["finished", { kind: "message", text: "Ping" }],
    ]);
    const { saved } = await savedSession(sessions);
    expect(saved?.messages.map(({ text }) => text)).toEqual(["Take your time", "Ping"]);
    expect(saved?.pickups.map(({ method, replayed }) => [method, replayed])).toEqual([
      ["session/resume", false],
    ]);
  },
  crashTestMs,
);

describe("a message with files", () => {
  // Core keeps an upload's journal there.
  beforeEach(() => mkdir(path.join(nest, ".nido")));

  const attachments = path.posix.join(
    path.posix.dirname(transcriptPath(head.id, head.createdAt)),
    "attachments",
  );
  const upload = (name: string, content: string | Buffer) => {
    const bytes = Buffer.from(content);
    const pieces = (async function* () {
      yield bytes;
    })();
    return uploads.add(name, { bytes: pieces, length: bytes.length });
  };
  const sendFiles = (chat: Chat, text: string, files: { id: string }[]) =>
    chat.send({ key: Bun.randomUUIDv7(), text, files: files.map(({ id }) => id) });
  const waitingUploads = () => readdir(uploads.folder);

  test("moves the file to the Nest under a free name, and links it for the agent", async () => {
    const { chat, events } = await openChat("hand-off");
    await mkdir(path.join(nest, attachments), { recursive: true });
    await writeFile(path.join(nest, attachments, "notes.txt"), "already here");
    const { id, ...file } = await upload("notes.txt", "The first line\nand more");
    const { turnId, ended } = await sendFiles(chat, "Summarize this file", [{ id }]);
    expect((await within(ended)).status).toBe("finished");

    const saved = { ...file, path: `${attachments}/notes (2).txt` };
    const [turn] = (await readNestTranscript()).turns;
    expect(turn?.rows[0]).toEqual({ kind: "message", text: "Summarize this file", files: [saved] });
    // The agent read it through the link, without asking.
    expect(turn?.rows.at(-1)).toEqual({ kind: "reply-text", text: "The first line" });
    const sent = events.find((event) => event.type === "item" && event.item.kind === "message");
    expect(sent).toMatchObject({ item: { id: `${turnId}:0`, files: [saved] } });
    expect(await readFile(path.join(nest, saved.path), "utf8")).toBe("The first line\nand more");
    expect(await waitingUploads()).toEqual([]);
  });

  test("saves page sizes from the browser only for PDFs", async () => {
    const { chat } = await openChat("reply");
    const files = [await upload("report.pdf", "%PDF-1.7"), await upload("notes.txt", "Notes")];
    const { ended } = await chat.send({
      key: Bun.randomUUIDv7(),
      text: "",
      files: files.map(({ id }) => id),
      pageSizes: files.map(({ id }) => ({ id, width: 842, height: 595 })),
    });
    await within(ended);
    const row = (await readNestTranscript()).turns[0]?.rows[0];
    expect(row?.kind === "message" && row.files?.map(({ dimensions }) => dimensions)).toEqual([
      { width: 842, height: 595 },
      undefined,
    ]);
  });

  test("excludes attachments from the agent's changes when the chat folder contains the Nest", async () => {
    folder = root;
    const { chat } = await openChat("reply");
    const { ended } = await sendFiles(chat, "Read it", [await upload("notes.txt", "kept")]);
    const record = await within(ended);
    expect(record.status).toBe("finished");
    expect(await readdir(path.join(nest, attachments))).toEqual(["notes.txt"]);
    expect(record.checkpointAfter).toMatch(/^[0-9a-f]{40}$/);
    expect(record.files.filter(({ path }) => path.endsWith("notes.txt"))).toEqual([]);
  });

  /** A header for a square PNG followed by `extra` bytes. */
  const png = (side: number, extra = 0) => {
    const header = Buffer.from("89504e470d0a1a0a0000000d494844520000000000000000", "hex");
    header.writeUInt32BE(side, 16);
    header.writeUInt32BE(side, 20);
    return Buffer.concat([header, Buffer.alloc(extra)]);
  };

  test.each([
    ["version 1", true],
    ["version 2", false],
  ])("sends images and links to agents that accept images in %s", async (_, v1Only) => {
    protocol = { v1Only, images: true };
    const { chat } = await openChat("parts");
    const files = [
      await upload("small.png", png(640)),
      await upload("notes.txt", "text"),
      await upload("wide.png", png(3001)),
      await upload("heavy.png", png(640, 3_750_000)),
      await upload("large.png", png(640, 3_700_000)),
      await upload("larger.png", png(640, 3_700_000)),
      // The three images already included leave too little of the 7.5 MB limit for this one.
      await upload("late.png", png(640, 200_000)),
    ];
    await within((await sendFiles(chat, "Compare these", files)).ended);
    expect((await readNestTranscript()).turns[0]?.rows.at(-1)).toEqual({
      kind: "reply-text",
      text: [
        "text, resource_link, image/png 24, resource_link, resource_link, resource_link",
        "resource_link, image/png 3700024, resource_link, image/png 3700024, resource_link",
      ].join(", "),
    });
  });

  test.each([
    ["moved in the Nest", "resource_link, image/png 24"],
    ["deleted", "resource_link"],
    // Skip this case where creating symlinks requires a special setting or admin rights.
    ...(process.platform === "win32"
      ? []
      : [["replaced by a symlink out of the Nest", "resource_link"]]),
  ])("a retry checks the saved path after the picture is %s", async (change, parts) => {
    protocol = { images: true, sessions: { folder: await sessionsFolder() } };
    const { chat } = await openChat("crash", "parts");
    const first = await within(
      (await sendFiles(chat, "", [await upload("small.png", png(640))])).ended,
    );
    const saved = path.join(nest, attachments, "small.png");
    if (change === "moved in the Nest") {
      await rename(saved, path.join(nest, attachments, "moved.png"));
      const transcript = path.join(nest, transcriptPath(head.id, head.createdAt));
      const text = await readFile(transcript, "utf8");
      await writeFile(transcript, text.replace("attachments/small.png", "attachments/moved.png"));
    } else {
      await rename(saved, path.join(root, "outside.png"));
      if (change !== "deleted") await symlink(path.join(root, "outside.png"), saved);
    }
    const again = await chat.retry(first.id, "retry-key-1");
    await within(again?.ended ?? Promise.reject(new Error("Refused.")));
    expect((await readNestTranscript()).turns.at(-1)?.rows.at(-1)).toEqual({
      kind: "reply-text",
      text: parts,
    });
  });

  test("sends only a link if the agent doesn't accept images", async () => {
    const { chat } = await openChat("parts");
    await within((await sendFiles(chat, "", [await upload("small.png", png(640))])).ended);
    expect((await readNestTranscript()).turns[0]?.rows.at(-1)).toEqual({
      kind: "reply-text",
      text: "resource_link",
    });
  });

  test("takes ten files, also with one name, and refuses an eleventh", async () => {
    const { chat } = await openChat("reply");
    const files = [];
    for (let n = 0; n <= ChatsLimits.messageFiles; n += 1)
      files.push(await upload("a.txt", `${n}`));
    await expect(sendFiles(chat, "", files)).rejects.toThrow();
    await within((await sendFiles(chat, "", files.slice(0, -1))).ended);
    const row = (await readNestTranscript()).turns[0]?.rows[0];
    const paths = row?.kind === "message" ? (row.files ?? []).map((file) => file.path ?? "") : [];
    const texts = await Promise.all(paths.map((file) => readFile(path.join(nest, file), "utf8")));
    expect(texts).toEqual(files.slice(0, -1).map((_, n) => `${n}`));
    expect(await waitingUploads()).toEqual([files.at(-1)!.id]);
  });

  test("finds an upload from before a restart, and refuses one that's gone", async () => {
    await openChat("reply");
    const file = await upload("notes.txt", "kept");
    await engine.close();
    closeIndex();
    const { chat } = await openChat("reply");
    await within((await sendFiles(chat, "Read it", [file])).ended);
    await expect(sendFiles(chat, "Read it", [file])).rejects.toMatchObject({
      code: "attachment-not-found",
    });
    // A refused message leaves the queue free for the next one.
    expect((await within((await send(chat, "Ping")).ended)).status).toBe("finished");
  });

  test("keeps a waiting message's files past the cleanup, and gives them back on undo", async () => {
    const { chat, events } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    await send(chat, "Take your time");
    await within(started);
    const file = await upload("notes.txt", "kept");
    const unsent = await upload("other.txt", "old");
    const { key } = await sendFiles(chat, "", [file]);
    const heads = events.flatMap((event) => (event.type === "thread" ? [event.head] : []));
    expect(heads.at(-1)?.waiting).toMatchObject([
      { key, text: "", files: [{ name: "notes.txt", kind: "file" }] },
    ]);
    const old = new Date(Date.now() - (7 * 24 + 1) * 60 * 60 * 1000);
    for (const { id } of [file, unsent]) await utimes(path.join(uploads.folder, id), old, old);
    await uploads.removeOld();
    expect(await waitingUploads()).toEqual([file.id]);

    expect(await chat.readWaiting(key)).toEqual({ text: "", files: [file] });
    expect(await chat.takeBack(key)).toEqual({ text: "", files: [file] });
    // The next send has another 7 days to take them. Another window may have the file in its box too.
    await uploads.removeOld();
    expect(await uploads.discard(file.id)).toBe(false);
    expect(await waitingUploads()).toEqual([file.id]);
    chat.stop();
  });

  test.each(["Summarize this file", ""])(
    "a retry of %p sends its file again, without a second copy",
    async (text) => {
      protocol = { sessions: { folder: await sessionsFolder() } };
      const { chat } = await openChat("crash", "hand-off");
      const sent = await sendFiles(chat, text, [await upload("notes.txt", "The first line\n")]);
      const first = await within(sent.ended);
      expect(first.status).toBe("interrupted");
      const again = await chat.retry(first.id, "retry-key-1");
      const second = await within(again?.ended ?? Promise.reject(new Error("Refused.")));
      expect(second).toMatchObject({ status: "finished", retryOf: first.id });
      const { turns } = await readNestTranscript();
      expect(turns.at(-1)?.rows.at(-1)).toEqual({ kind: "reply-text", text: "The first line" });
      expect(await readdir(path.join(nest, attachments))).toEqual(["notes.txt"]);
    },
  );

  test("keeps the new link on retry and on the next message after a file moves", async () => {
    protocol = { sessions: { folder: await sessionsFolder() } };
    const { chat } = await openChat("crash", "hand-off", "reply");
    const file = await upload("notes.txt", "The first line\n");
    const first = await within((await sendFiles(chat, "Read it", [file])).ended);
    // Update the transcript link manually, as Core would when moving the file.
    const moved = `${attachments}/moved notes.txt`;
    await rename(path.join(nest, attachments, "notes.txt"), path.join(nest, moved));
    const transcript = path.join(nest, transcriptPath(head.id, head.createdAt));
    const text = await readFile(transcript, "utf8");
    await writeFile(
      transcript,
      text.replace("attachments/notes.txt", "attachments/moved%20notes.txt"),
    );
    const paths = async () => {
      const row = (await readNestTranscript()).turns[0]?.rows[0];
      return row?.kind === "message" ? row.files?.map((each) => each.path) : [];
    };
    expect(await paths()).toEqual([moved]);
    await chat.followFiles();
    expect(chat.live().transcript.turns[0]?.rows[0]).toMatchObject({ files: [{ path: moved }] });

    const again = await chat.retry(first.id, "retry-key-1");
    await within(again?.ended ?? Promise.reject(new Error("Refused.")));
    expect(await paths()).toEqual([moved]);
    const { turns } = await readNestTranscript();
    expect(turns.at(-1)?.rows.at(-1)).toEqual({ kind: "reply-text", text: "The first line" });
    await within((await send(chat, "Ping")).ended);
    expect(await paths()).toEqual([moved]);
  });

  test("refuses to reuse a waiting message's upload until Undo send", async () => {
    const { chat } = await openChat("slow");
    const started = nextEvent(chat, (event) => event.type === "text");
    await send(chat, "Take your time");
    await within(started);
    const file = await upload("notes.txt", "kept");
    const { key } = await sendFiles(chat, "First", [file]);
    const other = await upload("other.txt", "unsent");
    await expect(sendFiles(chat, "Second", [file, other])).rejects.toMatchObject({
      code: "attachment-not-found",
      attachments: [file.id],
    });
    // The refused message used neither file.
    expect(await uploads.discard(other.id)).toBe(true);
    // Undo send frees the upload.
    await chat.takeBack(key);
    const again = await sendFiles(chat, "Again", [file]);
    expect(again.queued).toBe(true);
    await chat.takeBack(again.key);
    chat.stop();
  });

  test("a file that can't be saved ends the turn with why, and the agent gets nothing", async () => {
    const { chat } = await openChat("reply");
    // A file where the folder should go.
    await mkdir(path.dirname(path.join(nest, attachments)), { recursive: true });
    await writeFile(path.join(nest, attachments), "");
    const file = await upload("notes.txt", "kept");
    const record = await within((await sendFiles(chat, "Read it", [file])).ended);
    expect(record.status).toBe("failed");
    expect((await readNestTranscript()).turns[0]?.rows).toEqual([
      {
        kind: "message",
        text: "Read it",
        files: [{ name: "notes.txt", kind: "file", size: 4, path: null }],
      },
      { kind: "notice", tone: "error", text: "File not saved." },
    ]);
    expect(await waitingUploads()).toEqual([file.id]);
    expect(await chat.retry(record.id, "retry-key-1")).toBeNull();
  });
});
