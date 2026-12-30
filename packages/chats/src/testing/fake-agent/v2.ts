import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { runTurn, type ToolCall, type TurnEnd, type TurnWire } from "./run";
import {
  newSessionRefusal,
  stepsFor,
  type NewSessionRefusal,
  type ScriptStep,
  type TurnSteps,
} from "./scripts";
import {
  agentInfo,
  choiceIn,
  permissionAnswer,
  promptLink,
  promptParts,
  promptText,
  questionForm,
  Sessions,
  type InitialSetting,
} from "./session";
import { SessionSettings } from "./settings";

// The fake agent in ACP version 2: `session/prompt` answers at once with the user message's ID,
// and `state_update` says when the turn runs, waits for the user, and ends. Every tool call goes
// out as `tool_call_update`, and a permission request names its tool call as its subject. The mode
// is only a config option.

function patch(file: string, { oldText, newText }: { oldText: string; newText: string }): string {
  const minus = oldText.split("\n").map((line) => `-${line}`);
  const plus = newText.split("\n").map((line) => `+${line}`);
  return [`--- ${file}`, `+++ ${file}`, `@@ -1 +1 @@`, ...minus, ...plus, ""].join("\n");
}

function toolContent(tool: ToolCall): acp.ToolCallContent[] {
  if (tool.diff && tool.path) {
    return [
      {
        type: "diff",
        changes: [{ operation: "modify", path: tool.path, fileType: "text" }],
        patch: { format: "git_patch", text: patch(tool.path, tool.diff) },
      },
    ];
  }
  if (tool.text) return [{ type: "content", content: { type: "text", text: tool.text } }];
  return [];
}

function toolFields(tool: ToolCall) {
  return {
    toolCallId: tool.id,
    name: tool.name,
    title: tool.title,
    kind: tool.kind,
    rawInput: tool.rawInput,
    locations: tool.path ? [{ path: tool.path }] : [],
    content: toolContent(tool),
  };
}

function wire(
  client: acp.AgentContext,
  sessionId: string,
  settings: SessionSettings,
  signal: AbortSignal,
): TurnWire {
  const update = (update: acp.SessionUpdate) =>
    client.notify("session/update", { sessionId, update });
  const text = (text: string) => ({ type: "text" as const, text });
  // A request waits for the user: the session shows it, and runs again once it's answered.
  async function waitingForUser<T>(request: () => Promise<T>): Promise<T> {
    await update({ sessionUpdate: "state_update", state: "requires_action", background: [] });
    try {
      return await request();
    } finally {
      await update({ sessionUpdate: "state_update", state: "running", background: [] });
    }
  }
  return {
    say: (chunk, messageId) =>
      update({ sessionUpdate: "agent_message_chunk", content: text(chunk), messageId }),
    think: (chunk, messageId) =>
      update({ sessionUpdate: "agent_thought_chunk", content: text(chunk), messageId }),
    title: (title) => update({ sessionUpdate: "session_info_update", title }),
    startTool: (tool) =>
      update({ sessionUpdate: "tool_call_update", status: "pending", ...toolFields(tool) }),
    // A command's output comes as its terminal, named after the tool call, as Claude Code's
    // adapter sends it: the whole output, in base64, then the step's end.
    async finishTool(tool, status) {
      if (tool.kind === "execute") {
        await update({
          sessionUpdate: "terminal_update",
          terminalId: tool.id,
          output: { data: Buffer.from(tool.output.replace(/\n/g, "\r\n")).toString("base64") },
          exitStatus: { exitCode: status === "completed" ? 0 : 1 },
        });
      }
      // A command's output went out as its terminal above; other tools send theirs here.
      const finished: acp.SessionUpdate = {
        sessionUpdate: "tool_call_update",
        toolCallId: tool.id,
        status,
      };
      if (tool.kind !== "execute") finished.rawOutput = tool.output;
      await update(finished);
    },
    askPermission: (tool, options) =>
      waitingForUser(async () => {
        const request: acp.RequestPermissionRequest = {
          sessionId,
          title: tool.title,
          subject: { type: "tool_call", toolCall: toolFields(tool) },
          options: [...options],
        };
        const answer = await client.request("session/request_permission", request, {
          cancellationSignal: signal,
        });
        return permissionAnswer(answer);
      }),
    askQuestion: (question, toolCallId) =>
      waitingForUser(() => askQuestion(client, sessionId, question, toolCallId, signal)),
    changeMode: (mode) => {
      settings.set("mode", mode);
      return update({
        sessionUpdate: "config_option_update",
        configOptions: settings.configOptionsV2(),
      });
    },
    plan: (entries) =>
      update({
        sessionUpdate: "plan_update",
        plan: {
          type: "items",
          planId: "plan",
          entries: entries.map(({ text, status }) => ({
            content: text,
            priority: "medium",
            status,
          })),
        },
      }),
  };
}

async function askQuestion(
  client: acp.AgentContext,
  sessionId: string,
  question: Extract<ScriptStep, { type: "question" }>,
  toolCallId: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const answer = await client.request(
    "elicitation/create",
    {
      mode: "form",
      sessionId,
      toolCallId,
      message: question.message,
      requestedSchema: questionForm(question),
    },
    { cancellationSignal: signal },
  );
  return choiceIn(answer);
}

function idle(end: TurnEnd): acp.SessionUpdate {
  if ("failed" in end) {
    return {
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "error",
      error: { code: end.code, message: end.failed },
      background: [],
    };
  }
  if (end.stopReason === "end_turn") {
    return { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", background: [] };
  }
  return {
    sessionUpdate: "state_update",
    state: "idle",
    stopReason: "cancelled",
    background: end.leftRunning.map((toolCallId) => ({ type: "tool_call", toolCallId })),
  };
}

/** The settings sent with a resumed session. Only selects and switches are known. */
function initialSettings(options: acp.InitialSessionConfigOption[] = []): InitialSetting[] {
  return options.flatMap((option) => {
    if (
      acp.InitialSessionConfigOption.isId(option) ||
      acp.InitialSessionConfigOption.isBoolean(option)
    ) {
      return [{ configId: option.configId, value: option.value }];
    }
    throw acp.RequestError.invalidParams({ configId: option.configId }, "Unknown value type");
  });
}

/**
 * The fake agent's version 2 side, playing `steps` in every turn. With a `store` folder, its
 * sessions are saved there, so it can resume one after its program stopped, and it lists a
 * session's options. Every version 2 agent resumes a session it still has.
 */
export function fakeAgentV2(
  steps: TurnSteps,
  store: string | null = null,
  /** Refuses every new session, as `newSessionRefusal` says. */
  refuseNewSession: NewSessionRefusal | null = null,
  images = false,
): acp.AgentApp {
  const sessions = new Sessions(store);
  return (
    acp
      .agent()
      .onRequest("initialize", () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        info: agentInfo,
        capabilities: {
          session: {
            prompt: { embeddedContext: {}, ...(images ? { image: {} } : {}) },
            ...(store ? { options: {} } : {}),
          },
        },
        authMethods: [],
      }))
      // Options show the defaults even when a saved session resumes with a different model.
      .onRequest("session/options", () => ({
        configOptions: new SessionSettings().configOptionsV2(),
      }))
      .onRequest("session/resume", async ({ params, client }) => {
        const { sessionId } = params;
        const replay = params.replayFrom?.type === "start";
        const settings = initialSettings(params.configOptions);
        const history = sessions.pickUp(sessionId, params.cwd, "session/resume", settings, replay);
        const update = (update: acp.SessionUpdate) =>
          client.notify("session/update", { sessionId, update });
        if (replay) {
          for (const { messageId, text } of history) {
            await update({
              sessionUpdate: "user_message",
              messageId,
              content: [{ type: "text", text }],
            });
          }
          await update({ sessionUpdate: "replay_complete" });
        }
        // Every resume ends with the session's state.
        await update({ sessionUpdate: "state_update", state: "idle", background: [] });
        return { configOptions: sessions.settings(sessionId).configOptionsV2() };
      })
      .onRequest("session/new", ({ params }) => {
        if (refuseNewSession) throw newSessionRefusal(refuseNewSession, acp.RequestError);
        const sessionId = sessions.open(params.cwd);
        return { sessionId, configOptions: sessions.settings(sessionId).configOptionsV2() };
      })
      .onRequest("session/set_config_option", ({ params }) => {
        const settings = sessions.settings(params.sessionId);
        const { value } = params;
        if (typeof value !== "string" && typeof value !== "boolean") {
          throw acp.RequestError.invalidParams({ configId: params.configId }, "Unknown value type");
        }
        settings.set(params.configId, value);
        return { configOptions: settings.configOptionsV2() };
      })
      .onRequest("session/prompt", async ({ params, client }) => {
        const { sessionId } = params;
        const key = params.idempotencyKey ?? null;
        // A key the session has inserts nothing and runs nothing.
        const inserted = sessions.insert(sessionId, promptText(params.prompt), key);
        if (inserted.known) return { messageId: inserted.messageId };
        const turn = sessions.startTurn(sessionId);
        const { messageId } = inserted;
        const update = (update: acp.SessionUpdate) =>
          client.notify("session/update", { sessionId, update });
        await update({ sessionUpdate: "user_message", messageId, content: params.prompt });
        // The turn runs after this answer is sent.
        setTimeout(async () => {
          try {
            await update({ sessionUpdate: "state_update", state: "running", background: [] });
            const end = await runTurn({
              steps: stepsFor(steps, promptText(params.prompt)),
              cwd: turn.cwd,
              link: promptLink(params.prompt),
              parts: promptParts(params.prompt),
              wire: wire(client, sessionId, sessions.settings(sessionId), turn.signal),
              signal: turn.signal,
            });
            await update(idle(end));
          } catch {
            // The connection closed mid-turn: nobody is left to tell.
          } finally {
            turn.end();
          }
        });
        return { messageId };
      })
      .onNotification("session/cancel", ({ params }) => sessions.cancel(params.sessionId))
      .onRequest("session/close", ({ params }) => {
        sessions.close(params.sessionId);
        return {};
      })
  );
}
