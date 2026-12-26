import { describe, expect, test } from "bun:test";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";
import { configOptions } from "./mapping";
import { connectV1, eventFromUpdate } from "./v1";
import {
  checkedAnswer,
  NewSessionAnswerSchema,
  PromptAnswerSchema,
  SetConfigOptionAnswerSchema,
} from "./v1-answers";

// The version 1 shapes the fake agent never sends: grouped choices, running and switch-mode
// steps, null fields, chunks that aren't text, a cost, and answers that don't match the schema. `v1.integration.test.ts` covers the rest
// against the fake agent's program.

const sessionId = "session-1";
const event = (update: acp.SessionUpdate) => eventFromUpdate({ sessionId, update });

describe("version 1 updates as engine events", () => {
  test("maps a running switch-mode tool call", () => {
    expect(
      event({
        sessionUpdate: "tool_call",
        toolCallId: "tool-1",
        title: "Approve Plan",
        kind: "switch_mode",
        status: "in_progress",
        locations: [{ path: "/repo/plan.md", line: 3 }, { path: "/repo/a.ts" }],
      }),
    ).toEqual({
      sessionId,
      type: "step",
      step: {
        id: "tool-1",
        title: "Approve Plan",
        kind: "switch-mode",
        status: "running",
        locations: [
          { path: "/repo/plan.md", line: 3 },
          { path: "/repo/a.ts", line: null },
        ],
        rawInput: undefined,
        rawOutput: undefined,
      },
    });
  });

  test("gives a tool call without kind or status as other and pending", () => {
    expect(
      event({ sessionUpdate: "tool_call", toolCallId: "tool-1", title: "Think" }),
    ).toMatchObject({
      step: { kind: "other", status: "pending", locations: [] },
    });
  });

  test("leaves out a tool call update's null fields", () => {
    expect(
      event({
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-1",
        title: null,
        kind: null,
        status: "failed",
        locations: null,
      }),
    ).toEqual({ sessionId, type: "step-change", change: { id: "tool-1", status: "failed" } });
  });

  test("reads a command's output from Claude Code's _meta keys, whole or the next part", () => {
    const meta = (key: string, data: string) => ({
      sessionUpdate: "tool_call_update" as const,
      toolCallId: "tool-1",
      _meta: { terminal_info: { terminal_id: "tool-1" }, [key]: { terminal_id: "tool-1", data } },
    });
    expect(event(meta("terminal_output", "1 pass\r\n0 fail\r\n"))).toEqual({
      sessionId,
      type: "step-change",
      change: { id: "tool-1", output: { text: "1 pass\n0 fail\n", append: false } },
    });
    expect(event(meta("terminal_output_delta", "more"))).toMatchObject({
      change: { output: { text: "more", append: true } },
    });
    // Other `_meta` keys carry no output.
    expect(
      event({ sessionUpdate: "tool_call_update", toolCallId: "tool-1", _meta: { other: true } }),
    ).toEqual({ sessionId, type: "step-change", change: { id: "tool-1" } });
  });

  test("ignores a chunk that isn't text", () => {
    expect(
      event({
        sessionUpdate: "agent_message_chunk",
        content: { type: "image", data: "AAAA", mimeType: "image/png" },
      }),
    ).toBeUndefined();
  });

  test("ignores an update the engine doesn't use yet, and a title that was cleared", () => {
    expect(
      event({ sessionUpdate: "available_commands_update", availableCommands: [] }),
    ).toBeUndefined();
    expect(event({ sessionUpdate: "session_info_update", title: null })).toBeUndefined();
  });

  test("maps plan statuses", () => {
    expect(
      event({
        sessionUpdate: "plan",
        entries: [
          { content: "Read", priority: "high", status: "completed" },
          { content: "Edit", priority: "medium", status: "in_progress" },
        ],
      }),
    ).toMatchObject({
      entries: [
        { text: "Read", status: "completed" },
        { text: "Edit", status: "in-progress" },
      ],
    });
  });

  test("keeps the context's use and its cost", () => {
    expect(
      event({
        sessionUpdate: "usage_update",
        used: 1200,
        size: 200_000,
        cost: { amount: 0.02, currency: "USD" },
      }),
    ).toEqual({
      sessionId,
      type: "usage",
      used: 1200,
      size: 200_000,
      cost: { amount: 0.02, currency: "USD" },
    });
    expect(event({ sessionUpdate: "usage_update", used: 1, size: 2 })).toMatchObject({
      cost: null,
    });
  });
});

describe("version 1 config options", () => {
  test("lists grouped choices in order, without their groups", () => {
    const [model] = configOptions([
      {
        id: "model",
        name: "Model",
        type: "select",
        currentValue: "b",
        options: [
          { group: "fast", name: "Fast", options: [{ value: "a", name: "A" }] },
          {
            group: "smart",
            name: "Smart",
            options: [{ value: "b", name: "B", description: "Best" }],
          },
        ],
      },
    ]);
    expect(model).toEqual({
      id: "model",
      name: "Model",
      description: null,
      category: null,
      type: "select",
      value: "b",
      choices: [
        { value: "a", name: "A", description: null },
        { value: "b", name: "B", description: "Best" },
      ],
    });
  });
});

describe("version 1 answers", () => {
  test("leaves out a config option it can't read, and keeps the rest", () => {
    const created = checkedAnswer("session/new", NewSessionAnswerSchema, {
      sessionId: "session-1",
      configOptions: [
        { id: "model", name: "Model", type: "select", currentValue: "a" },
        { id: "fast", name: "Fast mode", type: "boolean", currentValue: false },
      ],
    });
    expect(created.configOptions?.map((option) => option.id)).toEqual(["fast"]);
  });

  test("fails an answer that misses a field the driver reads, naming the method", () => {
    expect(() => checkedAnswer("session/prompt", PromptAnswerSchema, { usage: null })).toThrow(
      "The agent's answer to session/prompt doesn't match ACP version 1.",
    );
    expect(() =>
      checkedAnswer("session/set_config_option", SetConfigOptionAnswerSchema, {}),
    ).toThrow("session/set_config_option");
    expect(() => checkedAnswer("session/new", NewSessionAnswerSchema, { modes: null })).toThrow(
      "session/new",
    );
  });
});

describe("version 1 initialize", () => {
  test("declares an agent's own capabilities on top of the driver's", async () => {
    const toAgent = new TransformStream<acp.AnyMessage, acp.AnyMessage>();
    const toClient = new TransformStream<acp.AnyMessage, acp.AnyMessage>();
    const handlers = { onEvent: () => {}, onPermission: async () => "cancelled" as const };
    const connecting = connectV1(
      { readable: toClient.readable, writable: toAgent.writable },
      handlers,
      { name: "test", title: "Test", version: "0.0.0" },
      { session: { cursors: {}, promptSuggestions: {} }, _meta: { terminal_output: true } },
    );
    const { value: sent } = await toAgent.readable.getReader().read();
    // Refused, so the connection ends here.
    const { id, params } = z
      .object({ id: z.number(), params: z.object({ clientCapabilities: z.unknown() }) })
      .parse(sent);
    const refusal = { jsonrpc: "2.0" as const, id, error: { code: -32603, message: "No." } };
    await toClient.writable.getWriter().write(refusal);
    await connecting.catch(() => {});
    expect(sent).toMatchObject({ method: "initialize" });
    expect(params.clientCapabilities).toEqual({
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      plan: {},
      session: { configOptions: { boolean: {} }, cursors: {}, promptSuggestions: {} },
      _meta: { terminal_output: true },
    });
  });
});
