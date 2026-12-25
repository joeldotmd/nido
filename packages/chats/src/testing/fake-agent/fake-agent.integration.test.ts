import { afterEach, describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import * as v1 from "@agentclientprotocol/sdk/unstable";
import * as v2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import {
  startAgentProcess,
  type AgentProcess,
  type AgentProcessEvent,
} from "../../server/process/agent-process";
import { fakeAgentCommand, type FakeAgentProtocol, type FakeAgentScript } from "../index";

// Runs the fake agent's real program, started the way the engine starts an agent, and talks to it
// with the SDK's own client in each version.

const cwd = tmpdir();
const running: AgentProcess[] = [];
const connections: { close(): void }[] = [];

afterEach(async () => {
  for (const connection of connections.splice(0)) connection.close();
  await Promise.all(running.splice(0).map((agent) => agent.stop()));
});

async function start(script: FakeAgentScript, protocol: FakeAgentProtocol = {}) {
  const events: AgentProcessEvent[] = [];
  const agent = await startAgentProcess({
    ...fakeAgentCommand(script, protocol),
    cwd,
    env: { NIDO_FAKE_AGENT_TRACE: "1" },
    log: (event) => events.push(event),
  });
  running.push(agent);
  let exit = "still running";
  void agent.exited.then((result) => (exit = JSON.stringify(result)));
  /**
   * Waits for `promise`, or fails within 10s with what the agent did, so a test that would hang
   * says why instead. Below the 15s each test gets on the self-hosted Windows and Mac runners.
   */
  async function within<T>(promise: Promise<T>, seen: () => unknown = () => []): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const stderr = agent.stderrTail().join("\n");
        const updates = JSON.stringify(seen());
        reject(
          new Error(
            `No answer within 10s. Agent: ${exit}. Updates: ${updates}. Engine log: ${JSON.stringify(events)}. Stderr: ${stderr}`,
          ),
        );
      }, 10_000);
    });
    try {
      return await Promise.race([promise, stuck]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { agent, within };
}

/**
 * Collects a session's updates. `firstSaid` settles on the first reply chunk, and `idleState` on
 * version 2's first idle state.
 */
function updates<Update extends { sessionUpdate: string }>() {
  const seen: Update[] = [];
  let said: () => void = () => {};
  const firstSaid = new Promise<void>((resolve) => (said = resolve));
  let idle: (update: Update) => void = () => {};
  const idleState = new Promise<Update>((resolve) => (idle = resolve));
  return {
    seen,
    firstSaid,
    idleState,
    push(update: Update) {
      seen.push(update);
      if (update.sessionUpdate === "agent_message_chunk") said();
      if (update.sessionUpdate === "state_update" && "state" in update && update.state === "idle")
        idle(update);
    },
    kinds: () => seen.map((update) => update.sessionUpdate),
  };
}

const allowOnce = { outcome: { outcome: "selected" as const, optionId: "allow-once" } };

describe("the fake agent in version 1", () => {
  async function connect(script: FakeAgentScript) {
    const { agent, within } = await start(script);
    const session = updates<v1.SessionUpdate>();
    const permissions: v1.RequestPermissionRequest[] = [];
    const connection = v1
      .client()
      .onNotification("session/update", ({ params }) => session.push(params.update))
      .onRequest("session/request_permission", ({ params }) => {
        permissions.push(params);
        return allowOnce;
      })
      .connect(agent.messages);
    connections.push(connection);
    const initialized = await within(
      connection.agent.request("initialize", {
        protocolVersion: v1.PROTOCOL_VERSION,
        clientCapabilities: {},
      }),
    );
    const { sessionId } = await within(
      connection.agent.request("session/new", { cwd, mcpServers: [] }),
    );
    const prompt = (text: string) =>
      within(
        connection.agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }),
        () => session.kinds(),
      );
    return { connection, initialized, sessionId, session, permissions, prompt, within };
  }

  test("answers initialize in version 1", async () => {
    const { initialized } = await connect("reply");
    expect(initialized.protocolVersion).toBe(1);
    expect(initialized.agentInfo?.name).toBe("nido-fake-agent");
  });

  test("runs the permission script to the end", async () => {
    const { prompt, session, permissions } = await connect("permission");
    expect(await prompt("Change the answer")).toEqual({ stopReason: "end_turn" });

    expect(permissions).toHaveLength(1);
    expect(permissions[0]?.toolCall.title).toBe("Edit .env");
    expect(permissions[0]?.options.map((option) => option.optionId)).toEqual([
      "allow-once",
      "allow-with-updates",
      "reject",
    ]);
    expect(session.kinds()).toEqual([
      "tool_call",
      "tool_call_update",
      "tool_call",
      "tool_call_update",
      "agent_message_chunk",
    ]);
    expect(session.seen.at(-2)).toMatchObject({
      sessionUpdate: "tool_call_update",
      status: "completed",
    });
    expect(session.seen.at(-1)).toMatchObject({ content: { type: "text", text: "done" } });
  });

  test("fails the prompt in the error script", async () => {
    const { prompt } = await connect("error");
    // Awaited before the check: on Windows, Bun doesn't read the agent's output while
    // `expect(promise).rejects` waits for a pending promise (see `testing.md`).
    const failure = await prompt("Try").catch((error: unknown) => error);
    expect(failure).toMatchObject({ message: "The agent is busy. Try again later." });
  });

  test("ends a slow turn as cancelled when the client cancels it", async () => {
    const { connection, sessionId, prompt, session, within } = await connect("slow");
    const answer = prompt("Take your time");
    // Once the turn has started, so the cancel reaches it.
    await within(session.firstSaid, () => session.kinds());
    await connection.agent.notify("session/cancel", { sessionId });
    expect(await answer).toEqual({ stopReason: "cancelled" });
  });
});

describe("the fake agent in version 2", () => {
  async function connect(script: FakeAgentScript) {
    const { agent, within } = await start(script);
    const session = updates<v2.SessionUpdate>();
    const permissions: v2.RequestPermissionRequest[] = [];
    const connection = v2
      .client()
      .onNotification("session/update", ({ params }) => session.push(params.update))
      .onRequest("session/request_permission", ({ params }) => {
        permissions.push(params);
        return allowOnce;
      })
      .connect(agent.messages);
    connections.push(connection);
    const initialized = await within(
      connection.agent.request("initialize", {
        protocolVersion: v2.PROTOCOL_VERSION,
        info: { name: "nido-chats-test", version: "0.0.0" },
      }),
    );
    const created = await within(connection.agent.request("session/new", { cwd }));
    const { sessionId } = created;
    const prompt = (text: string) =>
      within(
        connection.agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }),
      );
    const setOption = (configId: string, value: string) =>
      within(
        connection.agent.request("session/set_config_option", {
          sessionId,
          configId,
          type: "id",
          value,
        }),
      );
    const idle = () => within(session.idleState, () => session.kinds());
    return { initialized, created, session, permissions, prompt, setOption, idle };
  }

  test("answers initialize in version 2", async () => {
    const { initialized } = await connect("reply");
    expect(initialized.protocolVersion).toBe(2);
    expect(initialized.info.name).toBe("nido-fake-agent");
  });

  test("offers the session's settings as config options, and sets one", async () => {
    const { created, setOption } = await connect("reply");
    expect(created.configOptions?.map((option) => option.configId)).toEqual([
      "model",
      "effort",
      "fast",
      "mode",
    ]);
    const { configOptions } = await setOption("mode", "plan");
    expect(configOptions.find((option) => option.configId === "mode")).toMatchObject({
      currentValue: "plan",
    });
  });

  test("runs the permission script to the end", async () => {
    const { prompt, session, permissions, idle } = await connect("permission");
    const { messageId } = await prompt("Change the answer");
    expect(session.seen[0]).toMatchObject({ sessionUpdate: "user_message", messageId });
    expect(await idle()).toMatchObject({ stopReason: "end_turn" });

    expect(permissions).toHaveLength(1);
    expect(permissions[0]).toMatchObject({
      title: "Edit .env",
      subject: { type: "tool_call", toolCall: { name: "Edit", kind: "edit" } },
    });
    const states = session.seen.flatMap((update) =>
      update.sessionUpdate === "state_update" && "state" in update ? [update.state] : [],
    );
    expect(states).toEqual(["running", "requires_action", "running", "idle"]);
  });

  test("ends the error script idle, with the error", async () => {
    const { prompt, idle } = await connect("error");
    await prompt("Try");
    expect(await idle()).toMatchObject({
      stopReason: "error",
      error: { message: "The agent is busy. Try again later." },
    });
  });
});

describe("the fake agent in version 1 only", () => {
  // Asks for version 2 the way a version 2 client does, then sends `initialize` again in version 1.
  async function initializeTwice(protocol: FakeAgentProtocol) {
    const { agent, within } = await start("reply", protocol);
    const connection = v1.client().connect(agent.messages);
    connections.push(connection);
    const first = await within(
      connection.agent.request("initialize", { protocolVersion: 2, clientCapabilities: {} }),
    );
    const second = await within(
      connection.agent
        .request("initialize", { protocolVersion: v1.PROTOCOL_VERSION, clientCapabilities: {} })
        .catch((error: unknown) => error),
    );
    return { first, second };
  }

  test("answers a version 2 initialize with version 1, and takes a second one", async () => {
    const { first, second } = await initializeTwice({ v1Only: true });
    expect(first.protocolVersion).toBe(1);
    expect(second).toMatchObject({ protocolVersion: 1, agentInfo: { name: "nido-fake-agent" } });
  });

  test("refuses a second initialize when told to", async () => {
    const { first, second } = await initializeTwice({ v1Only: true, refuseSecondInitialize: true });
    expect(first.protocolVersion).toBe(1);
    expect(second).toMatchObject({ code: -32600 });
  });
});

describe("the fake agent's program", () => {
  test("dies mid-turn in the crash script, with its error on stderr", async () => {
    const { agent, within } = await start("crash");
    const connection = v1.client().connect(agent.messages);
    connections.push(connection);
    await within(connection.agent.request("initialize", { protocolVersion: v1.PROTOCOL_VERSION }));
    const { sessionId } = await within(
      connection.agent.request("session/new", { cwd, mcpServers: [] }),
    );
    void connection.agent
      .request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Go" }] })
      .catch(() => {});

    expect(await within(agent.exited)).toMatchObject({ code: 1, stopped: false });
    expect(agent.stderrTail()).toContain("fake agent: crashed mid-turn");
  });
});
