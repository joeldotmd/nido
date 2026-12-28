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
import { connectV1 } from "./v1";

// Runs the version 1 driver against the fake agent's real program, started the way the engine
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
  const driver = await within(connectV1(agent.messages, handlers, clientInfo));
  drivers.push(driver);
  const { sessionId } = await within(driver.newSession(cwd));
  const prompt = (text: string) => within(driver.prompt(sessionId, [{ type: "text", text }]));
  return { driver, sessionId, events, asked, prompt, types: () => events.map((e) => e.type) };
}

describe("the version 1 driver", () => {
  test("initializes in version 1 and names the agent", async () => {
    const { driver } = await connect("reply");
    expect(driver.protocolVersion).toBe(1);
    expect(driver.agent).toEqual({
      name: "nido-fake-agent",
      title: "Nido fake agent",
      version: "0.0.0",
    });
    expect(driver.initializeAnswer).toMatchObject({
      protocolVersion: 1,
      agentCapabilities: { promptCapabilities: { embeddedContext: true } },
    });
  });

  test("turns a reply into title, thinking and text events", async () => {
    const { prompt, events, sessionId } = await connect("reply");
    expect(await prompt("Say pong")).toEqual({
      outcome: "ended",
      stopReason: "end_turn",
      usage: null,
      messageId: null,
    });
    expect(events.map(({ type }) => type)).toEqual(["title", "thinking", "text", "text", "text"]);
    expect(events[0]).toEqual({ sessionId, type: "title", title: "Pong reply test" });
    const text = events.flatMap((event) => (event.type === "text" ? [event.text] : []));
    expect(text.join("")).toBe("pong");
  });

  test("turns tool calls into steps that finish", async () => {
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
    const changes = events.flatMap((event) => (event.type === "step-change" ? [event.change] : []));
    expect(changes.map((change) => change.status)).toEqual(["finished", "finished"]);
    // Claude Code sends a command's output in its own `_meta` keys.
    expect(changes[1]).toMatchObject({ output: { text: "1 pass\n0 fail\n", append: false } });
  });

  test("asks the engine on a permission request, with the agent's option IDs", async () => {
    const { prompt, asked, events } = await connect("permission");
    expect(await prompt("Change the answer")).toMatchObject({ stopReason: "end_turn" });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.step).toMatchObject({ title: "Edit .env", kind: "edit" });
    expect(asked[0]?.title).toBe("Edit .env");
    expect(asked[0]?.options).toEqual([
      { id: "allow-once", name: "Yes" },
      { id: "allow-with-updates", name: "Yes, allow all edits during this session" },
      { id: "reject", name: "No" },
    ]);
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

  test("turns a plan into a plan event", async () => {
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

  test("ends a turn the agent fails as failed, with its message", async () => {
    const { prompt } = await connect("error");
    expect(await prompt("Try")).toMatchObject({
      outcome: "failed",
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
    expect(events.at(-1)).toMatchObject({ type: "step-change", change: { status: "failed" } });
  });
});

describe("the version 1 driver's settings", () => {
  test("gives the session's config options and old-style modes", async () => {
    const { driver } = await connect("reply");
    const session = await within(driver.newSession(cwd));
    expect(session.modes).toEqual({
      current: "default",
      available: [
        { id: "default", name: "Manual", description: "Always ask before making changes" },
        {
          id: "acceptEdits",
          name: "Accept edits",
          description: "Automatically accept all file edits",
        },
        { id: "plan", name: "Plan", description: "Create a plan before making changes" },
        { id: "auto", name: "Auto", description: "Decide which steps need a question" },
        { id: "bypassPermissions", name: "Bypass permissions", description: "Never ask" },
      ],
    });
    expect(session.config.map((option) => [option.id, option.type, option.value])).toEqual([
      ["model", "select", "default"],
      ["effort", "select", "medium"],
      ["fast", "boolean", false],
      ["mode", "select", "default"],
    ]);
    expect(session.config[0]).toMatchObject({
      name: "Model",
      category: "model",
      choices: [
        { value: "default", name: "Default (recommended)", description: null },
        { value: "haiku", name: "Haiku", description: null },
        { value: "sonnet", name: "Sonnet", description: null },
        { value: "mini", name: "Mini", description: null },
      ],
    });
  });

  test("sets a select and a boolean option, and gets every option back", async () => {
    const { driver, sessionId } = await connect("reply");
    await within(driver.setConfigOption(sessionId, "model", "haiku"));
    const config = await within(driver.setConfigOption(sessionId, "fast", true));
    expect(config.find((option) => option.id === "model")?.value).toBe("haiku");
    expect(config.find((option) => option.id === "fast")?.value).toBe(true);
  });

  test("reports a mode set through the config option", async () => {
    const { driver, sessionId, events } = await connect("reply");
    await within(driver.setConfigOption(sessionId, "mode", "plan"));
    await within(nextEvent(events, "mode"));
    expect(events).toContainEqual({ sessionId, type: "mode", modeId: "plan" });
  });

  test("sets an old-style mode, and reports the mode and the changed options", async () => {
    const { driver, sessionId, events } = await connect("reply");
    await within(driver.setMode(sessionId, "acceptEdits"));
    await within(nextEvent(events, "config"));
    expect(events).toContainEqual({ sessionId, type: "mode", modeId: "acceptEdits" });
    const config = events.find((event) => event.type === "config");
    expect(
      config?.type === "config" && config.config.find((option) => option.id === "mode")?.value,
    ).toBe("acceptEdits");
  });

  test("fails a value the agent doesn't offer", async () => {
    const { driver, sessionId } = await connect("reply");
    // Awaited before the check: on Windows, Bun doesn't read the agent's output while
    // `expect(promise).rejects` waits for a pending promise (see `testing.md`).
    const failure = await within(driver.setConfigOption(sessionId, "model", "nope")).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: -32602 });
  });
});

describe("the version 1 driver with saved sessions", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "nido-chats-sessions-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** The fake agent's program, saving its sessions in `folder`, with the driver connected. */
  async function start(ways: { resume?: boolean; load?: boolean } = {}) {
    const agent = await startFakeAgent("reply", { v1Only: true, sessions: { folder, ...ways } });
    running.push(agent);
    const { events, handlers } = recorder();
    const driver = await within(connectV1(agent.messages, handlers, clientInfo));
    drivers.push(driver);
    return { agent, driver, events };
  }

  /** A session with one turn in it, in an agent that then stopped. */
  async function savedSession() {
    const { agent, driver } = await start();
    const { sessionId } = await within(driver.newSession(cwd));
    await within(driver.prompt(sessionId, [{ type: "text", text: "Ping" }]));
    driver.close();
    await agent.stop();
    return sessionId;
  }

  test("resumes a session after the agent restarted, with the settings", async () => {
    const sessionId = await savedSession();
    const { driver, events } = await start();
    expect(driver.sessions).toEqual({ resume: true, load: true, options: true, close: true });
    const session = await within(
      driver.resumeSession(sessionId, cwd, [{ id: "model", value: "haiku" }]),
    );
    expect(session.config.find(({ id }) => id === "model")).toMatchObject({ value: "haiku" });
    // A resume sends no history.
    expect(events).toEqual([]);
    expect(readSavedSession(folder, sessionId)?.pickups).toEqual([
      {
        method: "session/resume",
        configOptions: [{ configId: "model", value: "haiku" }],
        replayed: false,
      },
    ]);
    const end = await within(driver.prompt(sessionId, [{ type: "text", text: "Ping again" }]));
    expect(end).toMatchObject({ outcome: "ended", stopReason: "end_turn" });
  });

  test("loads a session when the agent can't resume one, with the settings", async () => {
    const sessionId = await savedSession();
    const { driver, events } = await start({ resume: false });
    expect(driver.sessions).toEqual({ resume: false, load: true, options: true, close: true });
    // Awaited before the check, as `testing.md` says for a child process's answer.
    const refused = await within(driver.resumeSession(sessionId, cwd, [])).catch(
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: -32601 });
    const session = await within(
      driver.loadSession(sessionId, cwd, [{ id: "mode", value: "plan" }]),
    );
    expect(session.sessionId).toBe(sessionId);
    expect(session.modes?.current).toBe("plan");
    // A load sends the history first, which the chat's transcript holds already: no events.
    expect(events).toEqual([]);
    expect(readSavedSession(folder, sessionId)?.pickups).toEqual([
      {
        method: "session/load",
        configOptions: [{ configId: "mode", value: "plan" }],
        replayed: true,
      },
    ]);
  });

  test("says when the agent offers neither", async () => {
    const { driver } = await start({ resume: false, load: false });
    expect(driver.sessions).toEqual({ resume: false, load: false, options: true, close: true });
  });
});
