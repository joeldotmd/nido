import { describe, expect, test } from "bun:test";
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { backgroundWork, connectV2, eventFromUpdate, idleState, KnownSteps, turnEnd } from "./v2";

// The version 2 shapes the fake agent never sends: statuses and kinds version 1 lacks, a plan in
// Markdown, a chunk that isn't text, and idle states without a stop reason or an error.
// `v2.integration.test.ts` covers the rest against the fake agent's program.

const sessionId = "session-1";
const event = (update: acp.SessionUpdate, steps = new KnownSteps()) =>
  eventFromUpdate({ sessionId, update }, steps);

describe("version 2 updates as engine events", () => {
  test("starts a step at a tool call's first update, with its name when it has no title", () => {
    const steps = new KnownSteps();
    const first = event(
      { sessionUpdate: "tool_call_update", toolCallId: "tool-1", name: "Bash", kind: "execute" },
      steps,
    );
    expect(first).toMatchObject({
      type: "step",
      step: { id: "tool-1", title: "Bash", kind: "execute", status: "pending", locations: [] },
    });
    const next = event(
      { sessionUpdate: "tool_call_update", toolCallId: "tool-1", status: "cancelled" },
      steps,
    );
    expect(next).toEqual({
      sessionId,
      type: "step-change",
      change: { id: "tool-1", status: "stopped" },
    });
  });

  test("matches terminal output to a step by its terminal reference or by matching IDs", () => {
    const steps = new KnownSteps();
    const base64 = (text: string) => Buffer.from(text).toString("base64");
    event(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-1",
        kind: "execute",
        content: [{ type: "terminal", terminalId: "term-9" }],
      },
      steps,
    );
    event({ sessionUpdate: "tool_call_update", toolCallId: "tool-2", kind: "execute" }, steps);
    // A whole copy, with a terminal's line ends as \n.
    expect(
      event(
        {
          sessionUpdate: "terminal_update",
          terminalId: "term-9",
          output: { data: base64("1 pass\r\n") },
        },
        steps,
      ),
    ).toEqual({
      sessionId,
      type: "step-change",
      change: { id: "tool-1", output: { text: "1 pass\n", append: false } },
    });
    // The next bytes, for the step named like its terminal.
    expect(
      event(
        { sessionUpdate: "terminal_output_chunk", terminalId: "tool-2", data: base64("héllo") },
        steps,
      ),
    ).toEqual({
      sessionId,
      type: "step-change",
      change: { id: "tool-2", output: { text: "héllo", append: true } },
    });
    // A terminal no step shows, and an update without output, change nothing.
    expect(
      event(
        { sessionUpdate: "terminal_output_chunk", terminalId: "elsewhere", data: base64("x") },
        steps,
      ),
    ).toBeUndefined();
    expect(
      event(
        { sessionUpdate: "terminal_update", terminalId: "term-9", exitStatus: { exitCode: 0 } },
        steps,
      ),
    ).toBeUndefined();
  });

  test("keeps steps apart by session", () => {
    const steps = new KnownSteps();
    const update = { sessionUpdate: "tool_call_update", toolCallId: "tool-1" } as const;
    expect(eventFromUpdate({ sessionId: "a", update }, steps)?.type).toBe("step");
    expect(eventFromUpdate({ sessionId: "b", update }, steps)?.type).toBe("step");
  });

  test("maps a paused step as pending, and a kind ACP doesn't name yet as other", () => {
    expect(
      event({
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-1",
        kind: "_browse",
        status: "paused",
      }),
    ).toMatchObject({ step: { kind: "other", status: "pending" } });
  });

  test("maps a cancelled plan entry, and ignores a plan in Markdown", () => {
    expect(
      event({
        sessionUpdate: "plan_update",
        plan: {
          type: "items",
          planId: "plan",
          entries: [{ content: "Edit", priority: "low", status: "cancelled" }],
        },
      }),
    ).toMatchObject({ entries: [{ text: "Edit", status: "cancelled" }] });
    expect(
      event({
        sessionUpdate: "plan_update",
        plan: { type: "markdown", planId: "plan", content: "# Plan" },
      }),
    ).toBeUndefined();
  });

  test("ignores a chunk that isn't text, a whole message and a state update", () => {
    expect(
      event({
        sessionUpdate: "agent_message_chunk",
        messageId: "m-1",
        content: { type: "image", data: "AAAA", mimeType: "image/png" },
      }),
    ).toBeUndefined();
    expect(event({ sessionUpdate: "agent_message", messageId: "m-1" })).toBeUndefined();
    expect(event({ sessionUpdate: "state_update", state: "running" })).toBeUndefined();
  });
});

describe("version 2 turn ends", () => {
  test("reads only an idle state as the end of a turn", () => {
    expect(idleState({ sessionUpdate: "state_update", state: "requires_action" })).toBeUndefined();
    expect(idleState({ sessionUpdate: "usage_update", used: 1, size: 2 })).toBeUndefined();
    expect(
      idleState({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" }),
    ).toMatchObject({ stopReason: "end_turn" });
  });

  test("keeps the token counts, and no stop reason as null", () => {
    expect(
      turnEnd(
        {
          usage: { totalTokens: 30, inputTokens: 10, outputTokens: 20, cachedReadTokens: 5 },
        },
        "m-1",
      ),
    ).toEqual({
      outcome: "ended",
      stopReason: null,
      usage: { total: 30, input: 10, output: 20, thought: null, cachedRead: 5, cachedWrite: null },
      messageId: "m-1",
    });
  });

  test("fails a turn that ended with an error but no details", () => {
    expect(turnEnd({ stopReason: "error" }, "m-1")).toEqual({
      outcome: "failed",
      code: -32603,
      message: "The agent ended the turn with an error.",
      messageId: "m-1",
    });
  });
});

describe("version 2 background work", () => {
  test("reads the work a state update lists, and leaves out types it doesn't know", () => {
    expect(
      backgroundWork({
        sessionUpdate: "state_update",
        state: "idle",
        stopReason: "cancelled",
        background: [
          { type: "terminal", terminalId: "term-1" },
          { type: "tool_call", toolCallId: "call-1" },
          { type: "subagent", sessionId: "session-2" },
          { type: "_custom", id: "x" },
        ],
      }),
    ).toEqual([
      { kind: "terminal", id: "term-1" },
      { kind: "step", id: "call-1" },
      { kind: "subagent", id: "session-2" },
    ]);
  });

  test("reads an empty list as nothing running, and no list as nothing reported", () => {
    expect(
      backgroundWork({ sessionUpdate: "state_update", state: "running", background: [] }),
    ).toEqual([]);
    expect(backgroundWork({ sessionUpdate: "state_update", state: "running" })).toBeUndefined();
    expect(backgroundWork({ sessionUpdate: "usage_update", used: 1, size: 2 })).toBeUndefined();
  });
});

describe("a version 2 connection that closes", () => {
  test("fails a prompt the agent never answered, and leaves no rejection unhandled", async () => {
    const toAgent = new TransformStream<acp.AnyMessage, acp.AnyMessage>();
    const toClient = new TransformStream<acp.AnyMessage, acp.AnyMessage>();
    acp
      .agent()
      .onRequest("initialize", () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        info: { name: "closing-agent", version: "0.0.0" },
      }))
      .onRequest("session/new", () => ({ sessionId }))
      .onRequest("session/prompt", async () => {
        // The agent goes away as the prompt arrives, before it answers.
        await toClient.writable.close();
        return new Promise<never>(() => {});
      })
      .connect({ readable: toAgent.readable, writable: toClient.writable });
    const driver = await connectV2(
      { readable: toClient.readable, writable: toAgent.writable },
      { onEvent: () => {}, onPermission: async () => "cancelled" },
      { name: "nido-chats-test", title: "Nido Chats test", version: "0.0.0" },
    );
    await driver.newSession("/repo");
    const failure = await driver
      .prompt(sessionId, [{ type: "text", text: "Hi" }])
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    // A rejection nobody handles would surface here, failing the test.
    await Bun.sleep(10);
  });
});
