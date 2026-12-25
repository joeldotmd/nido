import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import type { ChatsEvent } from "../../contract";
import { fakeAgentCommand, readSavedSession, type FakeAgentProtocol } from "../../testing";
import type { StartedAgent } from "../acp/connect";
import type { AgentDriver } from "../acp/driver";
import { clientInfo, within } from "../acp/test-agents";
import type { ChatIndex } from "../index/chat-index";
import { openChatIndex } from "../index/open";
import { startAgentProcess, type AgentProcess } from "../process/agent-process";
import { errorCode } from "../process/stop";
import { readThreadState, writeThreadState } from "../thread-state/state";
import type { Chat } from "./chat";
import { ChatsEngine } from "./engine";
import { AgentProcess as EngineProcess } from "./processes";
import type { EngineAgent, EngineLogEvent, EngineOptions } from "./options";

// Agent processes across chats: the fake agent as one process shared by two
// chats, each prompt naming the script it plays, so one chat can hang or crash while the other
// replies. The single-chat engine tests are in `engine.integration.test.ts`.

const nestId = "nest-1";
const heads = ["CONV-0123456789abcdef0123456a", "CONV-0123456789abcdef0123456b"].map((id) => ({
  id,
  title: "Fix the answer",
  folder: "~/code/answer",
  createdAt: "2026-12-06T10:00:00Z",
  archived: false,
}));

let root: string;
let folder: string;
let stateFolder: string;
/** The fake agent's saved sessions. */
let sessions: string;
let engine: ChatsEngine;
let logged: EngineLogEvent[];
let index: ChatIndex & { close(): void };
/** Every process the agent started, in order. */
let started: AgentProcess[];
/** Every chat the test opened. */
let opened: Chat[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "nido-chats-processes-")));
  folder = path.join(root, "folder");
  stateFolder = path.join(root, "state");
  sessions = path.join(root, "sessions");
  await mkdir(folder);
  await mkdir(sessions);
  logged = [];
  started = [];
  opened = [];
});

afterEach(async () => {
  // The engine waits for running turns: stop them, so a failed test doesn't hold up the next.
  for (const chat of opened) chat.stop();
  await engine?.close();
  index?.close();
  // Windows keeps the agents' working folder busy until they exit. Stop and await every agent the
  // test started before removing the folder, even if the engine is still stopping one.
  await Promise.all(started.map((agent) => within(agent.stop())));
  await removeFolder(root);
});

/**
 * Removes `folder`, trying again while Windows still holds it: a file handle can outlive its
 * process for a moment. `rm` takes `maxRetries` but Bun doesn't act on it, so the retries are here.
 */
async function removeFolder(folder: string): Promise<void> {
  const end = Date.now() + 10_000;
  for (let wait = 50; ; wait = Math.min(wait * 2, 1_000)) {
    try {
      return await rm(folder, { recursive: true, force: true });
    } catch (error) {
      const code = errorCode(error);
      if (!(code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") || Date.now() > end)
        throw error;
      await Bun.sleep(wait);
    }
  }
}

/** The fake agent, as one process for all its chats unless `shared` is false. */
function fakeAgent(protocol: FakeAgentProtocol = {}, shared = true): EngineAgent {
  return {
    name: "Codex",
    start: async (cwd) => {
      const command = fakeAgentCommand("reply", {
        ...protocol,
        sessions: { folder: sessions },
        promptPicksScript: true,
      });
      const process = await startAgentProcess({ ...command, cwd, log: () => {} });
      started.push(process);
      return process;
    },
    answers: { "allow-once": "allow-once", deny: "reject" },
    ...(shared
      ? {
          sharedProcess: {
            account: path.join(root, "codex-home"),
            version: "1.0.0",
            command: "fake-agent",
            args: [],
            env: {},
          },
        }
      : {}),
  };
}

/** Starts the engine with `agent` as Codex, and opens both chats, each new. */
async function openChats(
  agent: EngineAgent,
  options: Partial<EngineOptions> = {},
): Promise<Chat[]> {
  ({ index } = await openChatIndex(chatsStatePlaces(stateFolder), nestId, async () => []));
  engine = new ChatsEngine({
    host: {
      stateFolder,
      nestFolder: async () => root,
      writeTranscript: async () => ({ id: "transcript", created: false }),
    },
    agent: (id) => (id === "codex" ? agent : undefined),
    clientInfo,
    log: (event) => logged.push(event),
    stopWaitMs: 300,
    restartWait: { firstMs: 50, maxMs: 200, steadyMs: 60_000 },
    ...options,
  });
  return Promise.all(
    heads.map(async (head) => {
      await writeThreadState(chatsStatePlaces(stateFolder).thread(nestId, head.id), {
        version: 1,
        sessions: [],
        folder,
        next: { agent: "codex", model: null, effort: null, mode: null },
      });
      return open(head.id);
    }),
  );
}

/** Opens the chat again, as a device does. */
const open = async (id: string) => {
  const head = heads.find((head) => head.id === id);
  if (!head) throw new Error(`No chat ${id}.`);
  const chat = await engine.open({ nestId, transcript: { head, turns: [] }, index });
  opened.push(chat);
  return chat;
};

/** Sends `text` with a new key, and resolves with the turn's last record. */
const run = async (chat: Chat, text: string) =>
  within((await chat.send({ key: Bun.randomUUIDv7(), text })).ended);

/** The session the chat's agent saved, as the fake agent keeps it. */
async function savedSession(chat: Chat) {
  const state = await readThreadState(chatsStatePlaces(stateFolder).thread(nestId, chat.id));
  const sessionId = state?.sessions[0]?.sessionId;
  if (!sessionId) throw new Error(`Chat ${chat.id} has no session.`);
  return { sessionId, saved: readSavedSession(sessions, sessionId) };
}

/** Waits until `check` holds, or fails within 4s. */
async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 4_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("It didn't happen within 4s.");
    await Bun.sleep(10);
  }
}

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

const versions = [
  ["version 1", { v1Only: true }],
  ["version 2", {}],
] as const;

test("two chats share one process, each with its own session", async () => {
  const [first, second] = await openChats(fakeAgent());
  if (!first || !second) throw new Error("Two chats expected.");
  const ended = await Promise.all([run(first, "reply"), run(second, "reply")]);

  expect(ended.map(({ status }) => status)).toEqual(["finished", "finished"]);
  expect(started).toHaveLength(1);
  const ids = await Promise.all(
    [first, second].map(async (chat) => (await savedSession(chat)).sessionId),
  );
  expect(new Set(ids).size).toBe(2);
});

test("an agent that doesn't share starts one process per chat", async () => {
  const [first, second] = await openChats(fakeAgent({}, false));
  if (!first || !second) throw new Error("Two chats expected.");
  await Promise.all([run(first, "reply"), run(second, "reply")]);

  expect(started).toHaveLength(2);
});

test("one idle chat keeps the process; it stops once both are idle, and opening a chat wakes it", async () => {
  const [first, second] = await openChats(fakeAgent(), { keepWarmMs: 200 });
  if (!first || !second) throw new Error("Two chats expected.");
  // Both chats are on the process before either can be idle.
  await Promise.all([run(first, "reply"), run(second, "reply")]);
  const working = nextEvent(
    second,
    (event) => event.type === "item" && event.item.kind === "reply-text",
  );
  const slow = (await second.send({ key: Bun.randomUUIDv7(), text: "slow" })).ended;
  await within(working);

  // The first chat is idle; the second still has its turn.
  await Bun.sleep(400);
  expect(logged.some(({ event }) => event === "chats.engine.idle_agent_stopped")).toBe(false);

  second.stop();
  expect((await within(slow)).status).toBe("stopped");
  await within(started[0]?.exited ?? Promise.reject(new Error("No process.")));
  expect(logged).toContainEqual({
    event: "chats.engine.idle_agent_stopped",
    agent: "codex",
    chats: 2,
  });

  // Opening the first chat starts the agent and picks up its session; the second waits.
  await open(first.id);
  await until(async () => (await savedSession(first)).saved?.pickups.length === 1);
  expect(started).toHaveLength(2);
  expect((await savedSession(second)).saved?.pickups).toEqual([]);
});

for (const [version, protocol] of versions) {
  // Two agent starts and five turns take 9 to 15 s on the macOS runner, too close to CI's 15 s.
  test(`a crash starts one new process, and both chats pick up their sessions on it, in ${version}`, async () => {
    const [first, second] = await openChats(fakeAgent(protocol));
    if (!first || !second) throw new Error("Two chats expected.");
    await Promise.all([run(first, "reply"), run(second, "reply")]);

    expect((await run(first, "crash")).status).toBe("interrupted");
    await until(async () => {
      const picked = await Promise.all([first, second].map(savedSession));
      return picked.every(({ saved }) => saved?.pickups.length === 1);
    });
    expect(started).toHaveLength(2);
    expect(logged).toContainEqual({
      event: "chats.engine.agent_restarting",
      agent: "codex",
      waitMs: expect.any(Number),
    });

    // Both chats go on in the new process.
    const ended = await Promise.all([run(first, "reply"), run(second, "reply")]);
    expect(ended.map(({ status }) => status)).toEqual(["finished", "finished"]);
    expect(started).toHaveLength(2);
  }, 30_000);

  test(`a stuck chat's session is closed and picked up again while the other chat works, in ${version}`, async () => {
    const [first, second] = await openChats(fakeAgent(protocol));
    if (!first || !second) throw new Error("Two chats expected.");
    const working = nextEvent(
      first,
      (event) => event.type === "item" && event.item.kind === "reply-text",
    );
    const stuck = (await first.send({ key: Bun.randomUUIDv7(), text: "stuck" })).ended;
    await within(working);

    first.stop();
    expect((await run(second, "reply")).status).toBe("finished");
    expect((await within(stuck)).status).toBe("stopped");
    expect(logged.map(({ event }) => event)).toContain("chats.engine.stuck_session_closed");

    await until(async () => (await savedSession(first)).saved?.pickups.length === 1);
    const { saved } = await savedSession(first);
    expect(saved?.closes).toBe(1);
    expect((await run(first, "reply")).status).toBe("finished");
    // The process never restarted.
    expect(started).toHaveLength(1);
  });
}

test("a planned restart waits for the running turn, and new sessions start on a new process", async () => {
  const [first, second] = await openChats(fakeAgent());
  if (!first || !second) throw new Error("Two chats expected.");
  await Promise.all([run(first, "reply"), run(second, "reply")]);
  const working = nextEvent(
    first,
    (event) => event.type === "item" && event.item.kind === "reply-text",
  );
  const slow = (await first.send({ key: Bun.randomUUIDv7(), text: "slow" })).ended;
  await within(working);

  let restarted = false;
  const restart = engine.restartAgent("codex").then(() => (restarted = true));
  expect((await run(second, "reply")).status).toBe("finished");
  expect(started).toHaveLength(2);
  expect(restarted).toBe(false);

  first.stop();
  expect((await within(slow)).status).toBe("stopped");
  await within(restart);
  await within(started[0]?.exited ?? Promise.reject(new Error("No process.")));
  // The chat that ran on the old process picks its session up on the new one.
  await until(async () => (await savedSession(first)).saved?.pickups.length === 1);
  expect(started).toHaveLength(2);
});

test("a chat still opening its session keeps the process from stopping", async () => {
  const stops: string[] = [];
  const program = { stop: async () => void stops.push("stopped") } as unknown as StartedAgent;
  const driver = { closed: new Promise<void>(() => {}), close: () => {} } as unknown as AgentDriver;
  const process = new EngineProcess(
    "codex",
    true,
    program,
    driver,
    new Map(),
    () => {},
    () => false,
  );
  const idle = { idle: true, running: false };
  process.join("idle-session", idle, {
    onEvent: () => {},
    onPermission: async () => "cancelled",
  });

  // A second chat got the process and is opening its session: its idle neighbor doesn't stop it,
  // nor does that neighbor leaving.
  const opening = process.opening();
  process.stopIfIdle();
  process.leave(idle);
  await process.stopIfEmpty();
  expect(process.closed).toBe(false);

  // Its open failed: nothing is left on the process.
  opening.done();
  await process.stopIfEmpty();
  expect(process.closed).toBe(true);
  expect(stops).toEqual(["stopped"]);
});
