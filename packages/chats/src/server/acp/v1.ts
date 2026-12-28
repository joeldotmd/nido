import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  AgentDriver,
  AgentEvent,
  AgentSession,
  DriverHandlers,
  InitialConfig,
  SessionModes,
  TurnEnd,
} from "./driver";
import {
  configOptions,
  locations,
  metaOutput,
  planStatus,
  stepChange,
  stepKind,
  stepStatus,
  tokenUsage,
} from "./mapping";
import { ClosingSessions, OpenRequests, permissionOutcome, unlessWithdrawn } from "./open-requests";
import {
  checkedAnswer,
  InitializeAnswerSchema,
  NewSessionAnswerSchema,
  PromptAnswerSchema,
  readableConfigOptions,
  SessionAnswerSchema,
  SetConfigOptionAnswerSchema,
  type V1Modes,
} from "./v1-answers";

// The driver for ACP version 1. `session/prompt` stays open for the whole turn and answers with its
// stop reason. Modes come two ways: old-style modes, and a config option. The SDK checks what the
// agent sends unasked against the version 1 schema; `v1-answers.ts` checks its answers.

export type ClientInfo = { name: string; title: string; version: string };

/**
 * What Chats tells a version 1 agent it can do. Only what this driver handles: every other
 * capability is left out until the engine can use it.
 */
const clientCapabilities: acp.ClientCapabilities = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  plan: {},
  session: { configOptions: { boolean: {} } },
};

/**
 * What an agent's module adds to the version 1 capabilities: unstable session features, and the
 * agent's own `_meta` flags. Version 2 needs none of them.
 */
export type V1AgentCapabilities = {
  session?: Omit<acp.ClientSessionCapabilities, "configOptions">;
  _meta?: Record<string, unknown>;
};

function withAgentCapabilities(agent: V1AgentCapabilities): acp.ClientCapabilities {
  return {
    ...clientCapabilities,
    session: { ...clientCapabilities.session, ...agent.session },
    ...(agent._meta ? { _meta: agent._meta } : {}),
  };
}

function sessionModes(modes: V1Modes): SessionModes {
  return {
    current: modes.currentModeId,
    available: modes.availableModes.map(({ id, name, description }) => ({
      id,
      name,
      description: description ?? null,
    })),
  };
}

/**
 * The engine event for a session update, or undefined for an update the engine doesn't use yet,
 * such as available commands, or a chunk that isn't text.
 */
export function eventFromUpdate({
  sessionId,
  update,
}: acp.SessionNotification): AgentEvent | undefined {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
    case "agent_thought_chunk":
      if (update.content.type !== "text") return undefined;
      return {
        sessionId,
        type: update.sessionUpdate === "agent_message_chunk" ? "text" : "thinking",
        messageId: update.messageId ?? null,
        text: update.content.text,
      };
    case "tool_call":
      return {
        sessionId,
        type: "step",
        step: {
          id: update.toolCallId,
          title: update.title,
          kind: stepKind(update.kind ?? "other"),
          status: stepStatus(update.status ?? "pending") ?? "pending",
          locations: locations(update.locations ?? []),
          rawInput: update.rawInput,
          rawOutput: update.rawOutput,
        },
      };
    case "tool_call_update": {
      // Claude Code sends a command's output in its own `_meta` keys (`claude-code.ts`).
      const output = metaOutput(update._meta);
      const change = stepChange(update);
      return { sessionId, type: "step-change", change: output ? { ...change, output } : change };
    }
    case "plan":
      return {
        sessionId,
        type: "plan",
        entries: update.entries.map((entry) => ({
          text: entry.content,
          status: planStatus(entry.status) ?? "pending",
        })),
      };
    case "session_info_update":
      return update.title ? { sessionId, type: "title", title: update.title } : undefined;
    case "config_option_update":
      return {
        sessionId,
        type: "config",
        config: configOptions(readableConfigOptions(update.configOptions)),
      };
    case "current_mode_update":
      return { sessionId, type: "mode", modeId: update.currentModeId };
    case "usage_update":
      return {
        sessionId,
        type: "usage",
        used: update.used,
        size: update.size,
        cost: update.cost ? { amount: update.cost.amount, currency: update.cost.currency } : null,
      };
    default:
      return undefined;
  }
}

/** The session's settings from an answer to `session/resume`, `session/load` or `session/options`. */
function sessionSettings(method: string, sessionId: string, answer: unknown): AgentSession {
  const settings = checkedAnswer(method, SessionAnswerSchema, answer);
  return {
    sessionId,
    config: configOptions(settings.configOptions ?? []),
    modes: settings.modes ? sessionModes(settings.modes) : null,
  };
}

function initialConfig(config: InitialConfig[]): acp.InitialSessionConfigOption[] {
  return config.map(({ id, value }) =>
    typeof value === "boolean" ? { configId: id, type: "boolean", value } : { configId: id, value },
  );
}

function turnEnd(answer: unknown): TurnEnd {
  const { stopReason, usage } = checkedAnswer("session/prompt", PromptAnswerSchema, answer);
  return { outcome: "ended", stopReason, usage: usage ? tokenUsage(usage) : null, messageId: null };
}

/**
 * Connects to a version 1 agent and runs `initialize`. Fails when the agent answers with another
 * version.
 */
export async function connectV1(
  stream: acp.Stream,
  handlers: DriverHandlers,
  clientInfo: ClientInfo,
  agentCapabilities: V1AgentCapabilities = {},
): Promise<AgentDriver> {
  const requests = new OpenRequests();
  const closing = new ClosingSessions();
  const connection = acp
    .client()
    .onNotification("session/update", ({ params }) => {
      const event = eventFromUpdate(params);
      if (event) handlers.onEvent(event);
    })
    .onRequest("session/request_permission", async ({ params, signal }) => {
      const withdraw = requests.open(params.sessionId, signal);
      try {
        const asked = handlers.onPermission(
          {
            sessionId: params.sessionId,
            title: params.toolCall.title ?? null,
            description: null,
            step: stepChange(params.toolCall),
            options: params.options.map(({ optionId, name }) => ({ id: optionId, name })),
          },
          withdraw.signal,
        );
        return permissionOutcome(await unlessWithdrawn(asked, withdraw.signal));
      } finally {
        requests.close(params.sessionId, withdraw);
      }
    })
    .connect(stream);
  const agent = connection.agent;

  let answer: unknown;
  let initialized;
  try {
    answer = await agent.request("initialize", {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientInfo,
      clientCapabilities: withAgentCapabilities(agentCapabilities),
    });
    initialized = checkedAnswer("initialize", InitializeAnswerSchema, answer);
  } catch (error) {
    connection.close();
    throw error;
  }
  if (initialized.protocolVersion !== acp.PROTOCOL_VERSION) {
    connection.close();
    throw new Error(
      `The agent answered initialize with protocol version ${initialized.protocolVersion}, not 1.`,
    );
  }
  const info = initialized.agentInfo;
  const offered = initialized.agentCapabilities;

  return {
    protocolVersion: acp.PROTOCOL_VERSION,
    agent: info ? { name: info.name, title: info.title ?? null, version: info.version } : null,
    initializeAnswer: answer,
    takesImages: offered?.promptCapabilities?.image ?? false,
    sessions: {
      resume: offered?.sessionCapabilities?.resume ?? false,
      load: offered?.loadSession ?? false,
      options: offered?.sessionCapabilities?.options ?? false,
      close: offered?.sessionCapabilities?.close ?? false,
    },
    async newSession(cwd) {
      const created = checkedAnswer(
        "session/new",
        NewSessionAnswerSchema,
        await agent.request("session/new", { cwd, mcpServers: [] }),
      );
      return {
        sessionId: created.sessionId,
        config: configOptions(created.configOptions ?? []),
        modes: created.modes ? sessionModes(created.modes) : null,
      };
    },
    async sessionOptions(sessionId, cwd) {
      const answer = await agent.request("session/options", { sessionId, cwd });
      return sessionSettings("session/options", sessionId, answer).config;
    },
    async resumeSession(sessionId, cwd, config, { replay = false } = {}) {
      if (replay) throw new Error("Version 1 replays a session only with session/load.");
      const answer = await agent.request("session/resume", {
        sessionId,
        cwd,
        mcpServers: [],
        ...(config.length > 0 ? { configOptions: initialConfig(config) } : {}),
      });
      return sessionSettings("session/resume", sessionId, answer);
    },
    async loadSession(sessionId, cwd, config) {
      const answer = await agent.request("session/load", {
        sessionId,
        cwd,
        mcpServers: [],
        ...(config.length > 0 ? { configOptions: initialConfig(config) } : {}),
      });
      return sessionSettings("session/load", sessionId, answer);
    },
    async prompt(sessionId, prompt) {
      const sent = agent.request("session/prompt", { sessionId, prompt });
      // A prompt the session closed under gives up; the agent may still answer it.
      sent.catch(() => {});
      const closed = closing.wait(sessionId);
      try {
        return turnEnd(await Promise.race([sent, closed.promise]));
      } catch (error) {
        if (error instanceof acp.RequestError) {
          return { outcome: "failed", code: error.code, message: error.message, messageId: null };
        }
        throw error;
      } finally {
        closed.stop();
      }
    },
    async cancel(sessionId) {
      // ACP asks the client to answer the session's open requests "cancelled" once it cancels.
      requests.withdrawAll(sessionId);
      await agent.notify("session/cancel", { sessionId });
    },
    async closeSession(sessionId) {
      requests.withdrawAll(sessionId);
      // A stuck agent may never end the turn: it fails here, before the agent answers the close.
      closing.close(sessionId);
      await agent.request("session/close", { sessionId });
    },
    async setConfigOption(sessionId, configId, value) {
      const params: acp.SetSessionConfigOptionRequest =
        typeof value === "boolean"
          ? { sessionId, configId, type: "boolean", value }
          : { sessionId, configId, value };
      const answer = checkedAnswer(
        "session/set_config_option",
        SetConfigOptionAnswerSchema,
        await agent.request("session/set_config_option", params),
      );
      return configOptions(answer.configOptions);
    },
    async setMode(sessionId, modeId) {
      await agent.request("session/set_mode", { sessionId, modeId });
    },
    closed: connection.closed,
    close: () => connection.close(),
  };
}
