import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readSavedSession, type FakeAgentScript } from "../../testing";
import type { AgentProcess } from "../process/agent-process";
import type { AgentDriver, PermissionAnswer } from "./driver";
import {
  allowOnce,
  clientInfo,
  cwd,
  nextEvent,
  recorder,
  startFakeAgent,
  within,
  type Answer,
} from "./test-agents";
import { connectV2 } from "./v2";

// Runs the version 2 driver against the fake agent's real program, started the way the engine
// starts an agent.

const running: AgentProcess[] = [];
const drivers: AgentDriver[] = [];

afterEach(async () => {
  for (const driver of drivers.splice(0)) driver.close();
  await Promise.all(running.splice(0).map((agent) => agent.stop()));
});

async function connect(script: FakeAgentScript, answer: Answer = allowOnce) {
  const agent = await startFakeAgent(script);
  running.push(agent);
  const { events, asked, handlers } = recorder(answer);
  const driver = await within(connectV2(agent.messages, handlers, clientInfo));
  drivers.push(driver);
  const session = await within(driver.newSession(cwd));
  const { sessionId } = session;
  const prompt = (text: string) => within(driver.prompt(sessionId, [{ type: "text", text }]));
  return { driver, session, sessionId, events, asked, prompt };
}

describe("the version 2 driver", () => {
  test("initializes in version 2, names the agent and keeps its answer", async () => {
    const { driver } = await connect("reply");
    expect(driver.protocolVersion).toBe(2);
    expect(driver.agent).toEqual({
      name: "nido-fake-agent",
      title: "Nido fake agent",
      version: "0.0.0",
    });
    expect(driver.initializeAnswer).toMatchObject({
      protocolVersion: 2,
      capabilities: { session: { prompt: { embeddedContext: {} } } },
    });
  });

  test("ends a turn at the idle state, with the user message's ID", async () => {
    const { prompt, events, sessionId } = await connect("reply");
    const end = await prompt("Say pong");
    expect(end).toMatchObject({ outcome: "ended", stopReason: "end_turn", usage: null });
    expect(end.messageId).toBeString();
    // Every state update says what runs in the background: here, nothing.
    expect(events.filter(({ type }) => type === "background")).toContainEqual({
      sessionId,
      type: "background",
      work: [],
    });
    const reply = events.filter(({ type }) => type !== "background");
    expect(reply.map(({ type }) => type)).toEqual(["title", "thinking", "text", "text", "text"]);
    expect(reply[0]).toEqual({ sessionId, type: "title", title: "Pong reply test" });
    const text = events.flatMap((event) => (event.type === "text" ? [event.text] : []));
    expect(text.join("")).toBe("pong");
    // The reply's chunks share one message ID.
    const ids = new Set(
      events.flatMap((event) => (event.type === "text" ? [event.messageId] : [])),
    );
    expect(ids.size).toBe(1);
  });

  test("starts a step at its first tool call update, and changes it at the next", async () => {
    const { prompt, events } = await connect("steps");
    await prompt("Run the tests");
    const read = events.find((event) => event.type === "step");
    expect(read).toMatchObject({
      type: "step",
      step: {
        title: "Read answer.ts",
        kind: "read",
        status: "pending",
        rawInput: { file_path: "answer.ts" },
      },
    });
    expect(read?.type === "step" && read.step.locations[0]?.path).toEndWith("answer.ts");
    expect(events.filter((event) => event.type === "step")).toHaveLength(2);
    const changes = events.flatMap((event) => (event.type === "step-change" ? [event.change] : []));
    // The command's output comes as its terminal, before the step ends, with its line ends as `\n`.
    expect(changes.map((change) => change.status)).toEqual(["finished", undefined, "finished"]);
    expect(changes[1]).toEqual({
      id: String(changes[2]?.id),
      output: { text: "1 pass\n0 fail\n", append: false },
    });
  });

  test("asks the engine on a permission request, with its title and tool call", async () => {
    const { prompt, asked, events } = await connect("permission");
    expect(await prompt("Change the answer")).toMatchObject({ stopReason: "end_turn" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Edit .env",
      description: null,
      step: { title: "Edit .env", kind: "edit" },
      options: [
        { id: "allow-once", name: "Yes" },
        { id: "allow-with-updates", name: "Yes, allow all edits during this session" },
        { id: "reject", name: "No" },
      ],
    });
    const statuses = events.flatMap((event) =>
      event.type === "step-change" ? [event.change.status] : [],
    );
    expect(statuses).toEqual(["finished", "finished"]);
  });

  test("sends a deny back, so the step fails and the turn goes on", async () => {
    const { prompt, events } = await connect("permission", async () => ({ optionId: "reject" }));
    expect(await prompt("Change the answer")).toMatchObject({ stopReason: "end_turn" });
    const statuses = events.flatMap((event) =>
      event.type === "step-change" ? [event.change.status] : [],
    );
    expect(statuses).toEqual(["finished", "failed"]);
    const text = events.flatMap((event) => (event.type === "text" ? [event.text] : []));
    expect(text).toEqual(["The edit was refused, so .env is unchanged.\n\n", "done"]);
  });

  test("turns a plan update into a plan event", async () => {
    const { prompt, events } = await connect("plan", async () => ({
      optionId: "exit-plan-default",
    }));
    await prompt("Plan it");
    expect(events.find((event) => event.type === "plan")).toMatchObject({
      entries: [
        { text: "Read answer.ts", status: "pending" },
        { text: "Change 41 to 42 in answer.ts", status: "pending" },
      ],
    });
  });

  test("ends a turn the agent ends with an error as failed, with its message", async () => {
    const { prompt } = await connect("error");
    expect(await prompt("Try")).toMatchObject({
      outcome: "failed",
      code: -32603,
      message: "The agent is busy. Try again later.",
    });
  });

  test("cancels a running turn", async () => {
    const { driver, sessionId, prompt, events } = await connect("slow");
    const turn = prompt("Take your time");
    // Once the turn has started, so the cancel reaches it.
    await within(nextEvent(events, "text"));
    await driver.cancel(sessionId);
    expect(await turn).toMatchObject({ outcome: "ended", stopReason: "cancelled" });
  });

  test("withdraws an open permission request on cancel and answers it cancelled", async () => {
    let asked: (signal: AbortSignal) => void = () => {};
    const request = new Promise<AbortSignal>((resolve) => (asked = resolve));
    // Never answers: only the cancel ends the request.
    const { driver, sessionId, prompt, events } = await connect("permission", (_, signal) => {
      asked(signal);
      return new Promise<PermissionAnswer>(() => {});
    });
    const turn = prompt("Change the answer");
    const withdrawn = await within(request);
    await driver.cancel(sessionId);
    expect(withdrawn.aborted).toBe(true);
    expect(await turn).toMatchObject({ stopReason: "cancelled" });
    // The fake agent fails a step whose request was answered "cancelled".
    expect(events.findLast(({ type }) => type !== "background")).toMatchObject({
      type: "step-change",
      change: { status: "failed" },
    });
  });

  test("fails a running turn when the agent's connection closes", async () => {
    const { driver, prompt, events } = await connect("slow");
    const turn = prompt("Take your time").catch((error: unknown) => error);
    await within(nextEvent(events, "text"));
    driver.close();
    expect(await turn).toMatchObject({
      message: "The connection to the agent closed before the turn ended.",
    });
  });
});

describe("the version 2 driver's settings", () => {
  test("gives the session's config options, and no old-style modes", async () => {
    const { session } = await connect("reply");
    expect(session.modes).toBeNull();
    expect(session.config.map((option) => [option.id, option.type, option.value])).toEqual([
      ["model", "select", "default"],
      ["effort", "select", "medium"],
      ["fast", "boolean", false],
      ["mode", "select", "default"],
    ]);
    expect(session.config[3]).toMatchObject({
      name: "Mode",
      category: "mode",
      choices: [
        { value: "default", name: "Manual", description: "Always ask before making changes" },
        {
          value: "acceptEdits",
          name: "Accept edits",
          description: "Automatically accept all file edits",
        },
        { value: "plan", name: "Plan", description: "Create a plan before making changes" },
        { value: "auto", name: "Auto", description: "Decide which steps need a question" },
        { value: "bypassPermissions", name: "Bypass permissions", description: "Never ask" },
      ],
    });
  });

  test("sets a select and a boolean option, and gets every option back", async () => {
    const { driver, sessionId } = await connect("reply");
    await within(driver.setConfigOption(sessionId, "mode", "plan"));
    const config = await within(driver.setConfigOption(sessionId, "fast", true));
    expect(config.find((option) => option.id === "mode")?.value).toBe("plan");
    expect(config.find((option) => option.id === "fast")?.value).toBe(true);
  });

  test("fails a value the agent doesn't offer, and an old-style mode", async () => {
    const { driver, sessionId } = await connect("reply");
    // Awaited before the check: on Windows, Bun doesn't read the agent's output while
    // `expect(promise).rejects` waits for a pending promise (see `testing.md`).
    const failure = await within(driver.setConfigOption(sessionId, "model", "nope")).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: -32602 });
    const mode = await driver.setMode(sessionId, "plan").catch((error: unknown) => error);
    expect(mode).toBeInstanceOf(Error);
  });
});

describe("the version 2 driver with saved sessions", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "nido-chats-sessions-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** The fake agent's program, saving its sessions in `folder`, with the driver connected. */
  async function start() {
    const agent = await startFakeAgent("reply", { sessions: { folder } });
    running.push(agent);
    const { events, handlers } = recorder();
    const driver = await within(connectV2(agent.messages, handlers, clientInfo));
    drivers.push(driver);
    return { agent, driver, events };
  }

  test("a key the session has answers with the first message ID, and runs no second turn", async () => {
    const { driver, events } = await start();
    const { sessionId } = await within(driver.newSession(cwd));
    const first = await within(driver.prompt(sessionId, [{ type: "text", text: "Ping" }], "key-1"));
    expect(first).toMatchObject({ outcome: "ended", stopReason: "end_turn" });
    const seen = events.length;

    const again = await within(driver.prompt(sessionId, [{ type: "text", text: "Ping" }], "key-1"));
    expect(again).toEqual({ outcome: "known", messageId: first.messageId });
    expect(events).toHaveLength(seen);
    const saved = readSavedSession(folder, sessionId)?.messages ?? [];
    expect(saved.map(({ messageId, key, text }) => [messageId, key, text])).toEqual([
      [first.messageId, "key-1", "Ping"],
    ]);
  });

  test("resumes a session after the agent restarted, with the history and the settings", async () => {
    const before = await start();
    expect(before.driver.sessions).toEqual({
      resume: true,
      load: false,
      options: true,
      close: true,
    });
    const { sessionId } = await within(before.driver.newSession(cwd));
    const first = await within(
      before.driver.prompt(sessionId, [{ type: "text", text: "Ping" }], "key-1"),
    );
    before.driver.close();
    await before.agent.stop();

    const { driver } = await start();
    const options = await within(driver.sessionOptions(sessionId, cwd));
    // A session picked up again starts on the default settings.
    expect(options.find(({ id }) => id === "effort")).toMatchObject({ value: "medium" });
    const session = await within(
      driver.resumeSession(sessionId, cwd, [{ id: "effort", value: "low" }], { replay: true }),
    );
    expect(session.sessionId).toBe(sessionId);
    expect(session.config.find(({ id }) => id === "effort")).toMatchObject({ value: "low" });
    expect(readSavedSession(folder, sessionId)?.pickups).toEqual([
      {
        method: "session/resume",
        configOptions: [{ configId: "effort", value: "low" }],
        replayed: true,
      },
    ]);
    // The replay showed the first message, so the same key is known after the restart too.
    const again = await within(driver.prompt(sessionId, [{ type: "text", text: "Ping" }], "key-1"));
    expect(again).toEqual({ outcome: "known", messageId: first.messageId });
  });

  test("fails to resume a session the agent no longer has", async () => {
    const { driver } = await start();
    // Awaited before the check, as `testing.md` says for a child process's answer.
    const failure = await within(driver.resumeSession("no-such-session", cwd, [])).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: -32602 });
  });
});
