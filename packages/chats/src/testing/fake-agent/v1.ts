import { RequestError } from "@agentclientprotocol/sdk";
import * as acp from "@agentclientprotocol/sdk/unstable";
import { runTurn, type ToolCall, type TurnWire } from "./run";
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

// The fake agent in ACP version 1: `session/prompt` stays open for the whole turn and answers with
// its stop reason, and a tool call starts with `tool_call`.

function toolContent(tool: ToolCall): acp.ToolCallContent[] {
  if (tool.diff && tool.path) return [{ type: "diff", path: tool.path, ...tool.diff }];
  if (tool.text) return [{ type: "content", content: { type: "text", text: tool.text } }];
  return [];
}

function toolFields(tool: ToolCall) {
  return {
    toolCallId: tool.id,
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
  return {
    say: (chunk, messageId) =>
      update({ sessionUpdate: "agent_message_chunk", content: text(chunk), messageId }),
    think: (chunk, messageId) =>
      update({ sessionUpdate: "agent_thought_chunk", content: text(chunk), messageId }),
    title: (title) => update({ sessionUpdate: "session_info_update", title }),
    startTool: (tool) =>
      update({ sessionUpdate: "tool_call", status: "pending", ...toolFields(tool) }),
    // A command's output comes in Claude Code's `_meta` keys, under the tool call's ID, not as
    // its raw output.
    finishTool: (tool, status) => {
      const finished: acp.SessionUpdate = {
        sessionUpdate: "tool_call_update",
        toolCallId: tool.id,
        status,
      };
      if (tool.kind === "execute") {
        finished._meta = {
          terminal_info: { terminal_id: tool.id },
          terminal_output: { terminal_id: tool.id, data: tool.output },
          terminal_exit: {
            terminal_id: tool.id,
            exit_code: status === "completed" ? 0 : 1,
            signal: null,
          },
        };
      } else {
        finished.rawOutput = tool.output;
      }
      return update(finished);
    },
    async askPermission(tool, options) {
      const request: acp.RequestPermissionRequest = {
        sessionId,
        toolCall: { status: "pending", ...toolFields(tool) },
        options: [...options],
      };
      const answer = await client.request("session/request_permission", request, {
        cancellationSignal: signal,
      });
      return permissionAnswer(answer);
    },
    askQuestion: (question, toolCallId) =>
      askQuestion(client, sessionId, question, toolCallId, signal),
    changeMode: async (mode) => {
      settings.set("mode", mode);
      await modeChanged(client, sessionId, settings);
    },
    plan: (entries) =>
      update({
        sessionUpdate: "plan",
        entries: entries.map(({ text, status }) => ({ content: text, priority: "medium", status })),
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

function modeChanged(client: acp.AgentContext, sessionId: string, settings: SessionSettings) {
  return client.notify("session/update", {
    sessionId,
    update: { sessionUpdate: "current_mode_update", currentModeId: settings.mode },
  });
}

/** The settings sent with a picked-up session. */
function initialSettings(options: acp.InitialSessionConfigOption[] = []): InitialSetting[] {
  return options.map(({ configId, value }) => ({ configId, value }));
}

/** The session's settings, as `session/new`, `session/resume` and `session/load` answer them. */
function settingsAnswer(settings: SessionSettings) {
  return { modes: settings.modes(), configOptions: settings.configOptions() };
}

/** How the version 1 side behaves, beyond its script. */
export type FakeAgentV1Options = {
  /** Fails an `initialize` after the first, as an agent that takes only one would. */
  refuseSecondInitialize?: boolean;
  /**
   * The folder its sessions are saved in. With one, it offers to resume and load a session, and
   * to list a session's options, unless `resume` or `load` is false.
   */
  store?: string | null;
  resume?: boolean;
  load?: boolean;
  /** Tells the client the agent accepts images in prompts. */
  images?: boolean;
  /** Refuses every new session, as `newSessionRefusal` says. */
  refuseNewSession?: NewSessionRefusal | null;
};

/** The fake agent's version 1 side, playing `steps` in every turn. */
export function fakeAgentV1(
  steps: TurnSteps,
  {
    refuseSecondInitialize = false,
    store = null,
    resume = true,
    load = true,
    images = false,
    refuseNewSession = null,
  }: FakeAgentV1Options = {},
): acp.AgentApp {
  const sessions = new Sessions(store);
  let initialized = false;
  return (
    acp
      .agent()
      .onRequest("initialize", () => {
        if (initialized && refuseSecondInitialize) {
          throw acp.RequestError.invalidRequest(undefined, "Already initialized");
        }
        initialized = true;
        return {
          protocolVersion: acp.PROTOCOL_VERSION,
          agentInfo,
          agentCapabilities: {
            promptCapabilities: { embeddedContext: true, ...(images ? { image: true } : {}) },
            ...(store
              ? {
                  loadSession: load,
                  sessionCapabilities: {
                    ...(resume ? { resume: {} } : {}),
                    options: {},
                    close: {},
                  },
                }
              : { sessionCapabilities: { close: {} } }),
          },
          authMethods: [],
        };
      })
      .onRequest("session/new", ({ params }) => {
        if (refuseNewSession) throw newSessionRefusal(refuseNewSession, acp.RequestError);
        const sessionId = sessions.open(params.cwd);
        const settings = sessions.settings(sessionId);
        return { sessionId, ...settingsAnswer(settings) };
      })
      // Options show the defaults even when a saved session resumes with a different model.
      .onRequest("session/options", () => settingsAnswer(new SessionSettings()))
      .onRequest("session/resume", ({ params }) => {
        if (!store || !resume) throw RequestError.methodNotFound("session/resume");
        const settings = initialSettings(params.configOptions);
        sessions.pickUp(params.sessionId, params.cwd, "session/resume", settings, false);
        return settingsAnswer(sessions.settings(params.sessionId));
      })
      .onRequest("session/load", async ({ params, client }) => {
        if (!store || !load) throw RequestError.methodNotFound("session/load");
        const settings = initialSettings(params.configOptions);
        const history = sessions.pickUp(
          params.sessionId,
          params.cwd,
          "session/load",
          settings,
          true,
        );
        for (const { messageId, text } of history) {
          await client.notify("session/update", {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "user_message_chunk",
              content: { type: "text", text },
              messageId,
            },
          });
        }
        return settingsAnswer(sessions.settings(params.sessionId));
      })
      .onRequest("session/set_config_option", async ({ params, client }) => {
        const settings = sessions.settings(params.sessionId);
        const mode = settings.mode;
        settings.set(params.configId, params.value);
        if (settings.mode !== mode) await modeChanged(client, params.sessionId, settings);
        return { configOptions: settings.configOptions() };
      })
      .onRequest("session/set_mode", async ({ params, client }) => {
        const settings = sessions.settings(params.sessionId);
        settings.set("mode", params.modeId);
        await modeChanged(client, params.sessionId, settings);
        // Its answer carries no options, so the changed list follows as an update.
        await client.notify("session/update", {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "config_option_update",
            configOptions: settings.configOptions(),
          },
        });
      })
      .onRequest("session/prompt", async ({ params, client }) => {
        const turn = sessions.startTurn(params.sessionId);
        sessions.insert(params.sessionId, promptText(params.prompt), null);
        try {
          const end = await runTurn({
            steps: stepsFor(steps, promptText(params.prompt)),
            cwd: turn.cwd,
            link: promptLink(params.prompt),
            parts: promptParts(params.prompt),
            wire: wire(client, params.sessionId, sessions.settings(params.sessionId), turn.signal),
            signal: turn.signal,
          });
          if ("failed" in end) throw new acp.RequestError(end.code, end.failed);
          return { stopReason: end.stopReason };
        } finally {
          turn.end();
        }
      })
      .onNotification("session/cancel", ({ params }) => sessions.cancel(params.sessionId))
      .onRequest("session/close", ({ params }) => {
        sessions.close(params.sessionId);
        return {};
      })
  );
}
