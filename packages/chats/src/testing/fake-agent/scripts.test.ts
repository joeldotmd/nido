import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as v1 from "@agentclientprotocol/sdk/unstable";
import * as v2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { z } from "zod";
import { fakeAgentScripts, type FakeAgentScript } from "./scripts";
import { fakeAgentV1 } from "./v1";
import { fakeAgentV2 } from "./v2";

// Plays every script but `crash`, `stuck` and `silent` in both versions, with the agent and the
// SDK's client in one process. The SDK checks each message against its version's schema on the way
// in, so a message the fake agent got wrong fails here. `fake-agent.integration.test.ts` runs the
// real program.

// One script writes files here.
const cwd = mkdtempSync(path.join(tmpdir(), "nido-fake-agent-"));
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

/**
 * What the client answers: the option it picks for a tool and for a plan, and its choice. With
 * `cancel`, it first cancels the turn and waits until the request is withdrawn, then answers it
 * with the "request cancelled" error (`error`) or as it would have (`answer`), as a client may.
 */
type Answers = { tool: string; plan: string; choice: string; cancel?: "error" | "answer" };
const yes: Answers = { tool: "allow-once", plan: "exit-plan-default", choice: "Blue" };
const no: Answers = { tool: "reject", plan: "reject", choice: "Blue" };
const cancelThenError: Answers = { ...yes, cancel: "error" };
const cancelThenYes: Answers = { ...yes, cancel: "answer" };

type AskContext = {
  signal: AbortSignal;
  agent: { notify(method: string, params: unknown): Promise<void> };
};

/** Answers a request as `answers` say, cancelling the turn first when they say so. */
async function reply<T>(
  answers: Answers,
  { signal, agent }: AskContext,
  sessionId: string,
  answer: () => T,
): Promise<T> {
  if (answers.cancel) {
    const withdrawn = new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    await agent.notify("session/cancel", { sessionId });
    await withdrawn;
    if (answers.cancel === "error") throw v1.RequestError.requestCancelled();
  }
  return answer();
}

/**
 * How a played script went. `background` holds the tool call IDs the last idle state listed as
 * still running; version 1 has no such list.
 */
type Run = {
  end: string;
  texts: string[];
  kinds: string[];
  statuses: string[];
  background: string[];
};

/** The status each tool call update sets, in order. */
function statuses(updates: readonly { sessionUpdate: string; status?: unknown }[]): string[] {
  return updates.flatMap((update) =>
    update.sessionUpdate === "tool_call_update" && typeof update.status === "string"
      ? [update.status]
      : [],
  );
}

/** A plan's request is the one that offers `exit-plan-default`. */
function pick(options: readonly { optionId: string }[], answers: Answers): string {
  return options.some((option) => option.optionId === "exit-plan-default")
    ? answers.plan
    : answers.tool;
}

function texts(updates: readonly { sessionUpdate: string; content?: unknown }[]): string[] {
  return updates.flatMap((update) => {
    const content = update.content;
    return update.sessionUpdate === "agent_message_chunk" &&
      typeof content === "object" &&
      content !== null &&
      "text" in content &&
      typeof content.text === "string"
      ? [content.text]
      : [];
  });
}

/**
 * A session's updates, and a promise that settles once the turn is far enough to cancel: at the
 * first reply chunk, or for `left-running` at its command's first update.
 */
function watch<Update extends { sessionUpdate: string }>(script: FakeAgentScript) {
  const updates: Update[] = [];
  let started: () => void = () => {};
  const cancellable = new Promise<void>((resolve) => (started = resolve));
  const startsOn = script === "left-running" ? /^tool_call/ : /^agent_message_chunk$/;
  return {
    updates,
    cancellable,
    push(update: Update) {
      updates.push(update);
      if (startsOn.test(update.sessionUpdate)) started();
    },
  };
}

/** The scripts a test cancels once they are under way. */
const cancelledScripts: readonly FakeAgentScript[] = ["slow", "left-running", "todo-slow"];

/** The fake agent lists only tool calls as background work. */
const IdleBackgroundSchema = z.object({
  background: z.array(z.object({ type: z.literal("tool_call"), toolCallId: z.string() })),
});

const IdleErrorSchema = z.object({
  stopReason: z.literal("error"),
  error: z.object({ code: z.number(), message: z.string() }),
});

async function runV1(script: FakeAgentScript, answers: Answers): Promise<Run> {
  const { updates, cancellable, push } = watch<v1.SessionUpdate>(script);
  let sessionId = "";
  const client = v1
    .client()
    .onNotification("session/update", ({ params }) => push(params.update))
    .onRequest("session/request_permission", (context) =>
      reply(answers, context, sessionId, () => ({
        outcome: { outcome: "selected" as const, optionId: pick(context.params.options, answers) },
      })),
    )
    .onRequest("elicitation/create", (context) =>
      reply(answers, context, sessionId, () => ({
        action: "accept" as const,
        content: { question_0: answers.choice },
      })),
    );
  const { agent } = client.connect(fakeAgentV1(fakeAgentScripts[script]));
  await agent.request("initialize", { protocolVersion: v1.PROTOCOL_VERSION });
  ({ sessionId } = await agent.request("session/new", { cwd, mcpServers: [] }));
  const prompt = agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "Go" }],
  });
  if (cancelledScripts.includes(script)) {
    await cancellable.then(() => agent.notify("session/cancel", { sessionId }));
  }
  const end = await prompt.then(
    (answer) => answer.stopReason,
    (error: unknown) =>
      error instanceof v1.RequestError ? `error ${error.code}: ${error.message}` : String(error),
  );
  return {
    end,
    texts: texts(updates),
    kinds: updates.map((update) => update.sessionUpdate),
    statuses: statuses(updates),
    background: [],
  };
}

async function runV2(script: FakeAgentScript, answers: Answers): Promise<Run> {
  const { updates, cancellable, push } = watch<v2.SessionUpdate>(script);
  let sessionId = "";
  let idle: (end: string) => void = () => {};
  let background: string[] = [];
  const ended = new Promise<string>((resolve) => (idle = resolve));
  const client = v2
    .client()
    .onNotification("session/update", ({ params }) => {
      const { update } = params;
      push(update);
      if (
        update.sessionUpdate === "state_update" &&
        update.state === "idle" &&
        "stopReason" in update
      ) {
        const listed = IdleBackgroundSchema.safeParse(update);
        background = listed.success ? listed.data.background.map((work) => work.toolCallId) : [];
        const failed = IdleErrorSchema.safeParse(update);
        idle(
          failed.success
            ? `error ${failed.data.error.code}: ${failed.data.error.message}`
            : String(update.stopReason),
        );
      }
    })
    .onRequest("session/request_permission", (context) =>
      reply(answers, context, sessionId, () => ({
        outcome: { outcome: "selected" as const, optionId: pick(context.params.options, answers) },
      })),
    )
    .onRequest("elicitation/create", (context) =>
      reply(answers, context, sessionId, () => ({
        action: "accept" as const,
        content: { question_0: answers.choice },
      })),
    );
  const { agent } = client.connect(fakeAgentV2(fakeAgentScripts[script]));
  await agent.request("initialize", {
    protocolVersion: v2.PROTOCOL_VERSION,
    info: { name: "nido-chats-test", version: "0.0.0" },
  });
  ({ sessionId } = await agent.request("session/new", { cwd }));
  await agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "Go" }] });
  if (cancelledScripts.includes(script)) {
    await cancellable.then(() => agent.notify("session/cancel", { sessionId }));
  }
  const end = await ended;
  return {
    end,
    texts: texts(updates),
    kinds: updates.map((update) => update.sessionUpdate),
    statuses: statuses(updates),
    background,
  };
}

const overloaded = "error -32603: The agent is busy. Try again later.";
// What Claude Code's adapter sends when its sign-in ran out: ACP's bare auth error.
const signInExpired = `error -32000: ${v1.RequestError.authRequired().message}`;

describe.each([
  ["version 1", runV1],
  ["version 2", runV2],
] as const)("the fake agent's scripts in %s", (version, run) => {
  test.each([
    ["reply", yes, "end_turn", ["po", "n", "g"]],
    ["steps", yes, "end_turn", ["The tests pass."]],
    ["many-steps", yes, "end_turn", ["All 20 steps are done."]],
    ["permission", yes, "end_turn", ["done"]],
    ["permission", no, "end_turn", ["The edit was refused, so .env is unchanged.\n\n", "done"]],
    ["folder-edit", yes, "end_turn", ["done"]],
    [
      "folder-edit",
      no,
      "end_turn",
      ["The edit was refused, so answer.ts is unchanged.\n\n", "done"],
    ],
    ["write-outside", yes, "end_turn", ["done"]],
    ["question", yes, "end_turn", ["Blue"]],
    // The engine tests play it with a linked transcript; this prompt links none.
    ["hand-off", yes, "end_turn", []],
    ["parts", yes, "end_turn", ["text"]],
    ["plan", yes, "end_turn", ["done"]],
    ["plan", no, "cancelled", []],
    ["error", yes, overloaded, ["Let me check"]],
    ["sign-in-error", yes, signInExpired, []],
    [
      "long",
      yes,
      "end_turn",
      fakeAgentScripts.long.flatMap((step) => ("chunks" in step ? step.chunks : [])),
    ],
    [
      "stream",
      yes,
      "end_turn",
      fakeAgentScripts.stream.flatMap((step) => ("chunks" in step ? step.chunks : [])),
    ],
    [
      "notes",
      yes,
      "end_turn",
      fakeAgentScripts.notes.flatMap((step) => ("chunks" in step ? step.chunks : [])),
    ],
    [
      "many-notes",
      yes,
      "end_turn",
      fakeAgentScripts["many-notes"].flatMap((step) => ("chunks" in step ? step.chunks : [])),
    ],
    ["markdown", yes, "end_turn", [...fakeAgentScripts.markdown[0].chunks]],
    ["links", yes, "end_turn", [...fakeAgentScripts.links[0].chunks]],
    ["write-pages", yes, "end_turn", [...fakeAgentScripts["write-pages"][1].chunks]],
    ["code", yes, "end_turn", [...fakeAgentScripts.code[0].chunks]],
    ["other-code", yes, "end_turn", [...fakeAgentScripts["other-code"][0].chunks]],
    ["own-mode", yes, "end_turn", ["I edit without asking now."]],
    ["own-risky-mode", yes, "end_turn", ["I run everything without asking now."]],
    ["slow", yes, "cancelled", ["Working on it"]],
    ["todo", yes, "end_turn", ["All seven steps are done."]],
    ["todo-slow", yes, "cancelled", ["Running the tests now."]],
    ["left-running", yes, "cancelled", []],
    ["permission", cancelThenError, "cancelled", []],
    ["question", cancelThenError, "cancelled", []],
    ["plan", cancelThenError, "cancelled", []],
    ["permission", cancelThenYes, "cancelled", []],
    ["question", cancelThenYes, "cancelled", []],
    ["plan", cancelThenYes, "cancelled", []],
  ] as const)("%s, answered %o, ends with %s", async (script, answers, end, said) => {
    const result = await run(script, answers);
    expect(result.end).toBe(end);
    expect(result.texts).toEqual([...said]);
  });

  test.each(["permission", "plan"] as const)(
    "the %s script fails its step when approved after a cancel",
    async (script) => {
      const { statuses } = await run(script, cancelThenYes);
      expect(statuses.at(-1)).toBe("failed");
    },
  );

  test("the reply script titles the chat and thinks first", async () => {
    const { kinds } = await run("reply", yes);
    expect(kinds.filter((kind) => kind !== "state_update" && kind !== "user_message")).toEqual([
      "session_info_update",
      "agent_thought_chunk",
      "agent_message_chunk",
      "agent_message_chunk",
      "agent_message_chunk",
    ]);
  });

  test("the plan script sends the plan before asking", async () => {
    const { kinds } = await run("plan", yes);
    expect(kinds.some((kind) => kind === "plan" || kind === "plan_update")).toBe(true);
  });

  test("the todo script sends five list updates", async () => {
    const { kinds } = await run("todo", yes);
    const lists = kinds.filter((kind) => kind === "plan" || kind === "plan_update");
    expect(lists).toHaveLength(5);
  });

  test("the left-running script leaves its command without an end status after a cancel", async () => {
    const { kinds, statuses, background } = await run("left-running", yes);
    expect(statuses.filter((status) => status === "completed" || status === "failed")).toEqual([]);
    expect(kinds).toContain(version === "version 1" ? "tool_call" : "tool_call_update");
    expect(background).toEqual(
      version === "version 1" ? [] : [expect.stringMatching(/^toolu_fake_/)],
    );
  });

  test("the cancelled script ends as cancelled without a cancel from the client", async () => {
    expect((await run("cancelled", yes)).end).toBe("cancelled");
  });

  test("every script but crash, stuck and silent is played here", () => {
    expect(Object.keys(fakeAgentScripts).sort()).toEqual(
      [
        "cancelled",
        "crash",
        "error",
        "folder-edit",
        "hand-off",
        "left-running",
        "long",
        "many-notes",
        "many-steps",
        "stream",
        "links",
        "markdown",
        "code",
        "other-code",
        "notes",
        "own-mode",
        "own-risky-mode",
        "parts",
        "permission",
        "plan",
        "question",
        "reply",
        "sign-in-error",
        "silent",
        "slow",
        "steps",
        "stuck",
        "todo",
        "todo-slow",
        "write-outside",
        "write-pages",
      ].sort(),
    );
  });
});
