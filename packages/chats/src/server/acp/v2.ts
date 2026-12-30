import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type {
  AgentDriver,
  AgentEvent,
  BackgroundWork,
  ConfigOption,
  DriverHandlers,
  InitialConfig,
  TurnEnd,
} from "./driver";
import {
  configOptions,
  locations,
  planStatus,
  stepKind,
  stepChange,
  stepStatus,
  terminalBytes,
  tokenUsage,
  type AgentConfigOption,
} from "./mapping";
import { ClosingSessions, OpenRequests, permissionOutcome, unlessWithdrawn } from "./open-requests";
import type { ClientInfo } from "./v1";

// The driver for ACP version 2. `session/prompt` answers at once with the user message's ID, and
// `state_update` says when the turn ends: the first `idle` after the prompt. Every tool call comes
// as `tool_call_update`; the first one for an ID starts the step. The mode is only a config option.
// The SDK checks both what the agent sends unasked and its answers against the version 2 schema.

/**
 * What Chats tells a version 2 agent it can do. Plans and boolean config options need no
 * capability in version 2. Every other capability is left out until the engine can use it.
 */
const clientCapabilities: acp.ClientCapabilities = {};

/** The config options the engine can read: selects and switches. Others are left out. */
function readableConfigOptions(options: acp.SessionConfigOption[]): ConfigOption[] {
  return configOptions(
    options.flatMap((option): AgentConfigOption[] => {
      const base = {
        id: option.configId,
        name: option.name,
        description: option.description,
        category: option.category,
      };
      if (acp.SessionConfigOption.isSelect(option)) {
        return [
          { ...base, type: "select", currentValue: option.currentValue, options: option.options },
        ];
      }
      if (acp.SessionConfigOption.isBoolean(option)) {
        return [{ ...base, type: "boolean", currentValue: option.currentValue }];
      }
      return [];
    }),
  );
}

/**
 * The tool calls each session has started, so a later update for one changes it, and the terminal
 * each tool call shows, so the terminal's output goes to its step.
 */
export class KnownSteps {
  readonly #bySession = new Map<string, Set<string>>();
  readonly #terminals = new Map<string, string>();

  /** Notes the step, and says whether it is new. */
  add(sessionId: string, toolCallId: string): boolean {
    const known = this.#bySession.get(sessionId) ?? new Set();
    this.#bySession.set(sessionId, known);
    if (known.has(toolCallId)) return false;
    known.add(toolCallId);
    return true;
  }

  /** Remember which tool call displays this terminal. */
  showTerminal(sessionId: string, toolCallId: string, terminalId: string): void {
    this.#terminals.set(`${sessionId} ${terminalId}`, toolCallId);
  }

  /**
   * The step whose terminal this is: the tool call that shows it, else the tool call with the
   * terminal's ID. Return undefined if neither matches.
   */
  stepOfTerminal(sessionId: string, terminalId: string): string | undefined {
    const shown = this.#terminals.get(`${sessionId} ${terminalId}`);
    if (shown !== undefined) return shown;
    return this.#bySession.get(sessionId)?.has(terminalId) ? terminalId : undefined;
  }
}

/**
 * The engine event for a session update, or undefined for an update the engine doesn't use yet,
 * such as available commands, a whole message, a chunk that isn't text, or a plan in Markdown.
 * `state_update` is the driver's own: it ends a turn.
 */
export function eventFromUpdate(
  { sessionId, update }: acp.UpdateSessionNotification,
  steps: KnownSteps,
): AgentEvent | undefined {
  const { SessionUpdate } = acp;
  if (SessionUpdate.isAgentMessageChunk(update) || SessionUpdate.isAgentThoughtChunk(update)) {
    if (!acp.ContentBlock.isText(update.content)) return undefined;
    return {
      sessionId,
      type: update.sessionUpdate === "agent_message_chunk" ? "text" : "thinking",
      messageId: update.messageId,
      text: update.content.text,
    };
  }
  if (SessionUpdate.isToolCallUpdate(update)) {
    for (const content of update.content ?? []) {
      if (acp.ToolCallContent.isTerminal(content)) {
        steps.showTerminal(sessionId, update.toolCallId, content.terminalId);
      }
    }
    if (!steps.add(sessionId, update.toolCallId)) {
      return { sessionId, type: "step-change", change: stepChange(update) };
    }
    return {
      sessionId,
      type: "step",
      step: {
        id: update.toolCallId,
        title: update.title ?? update.name ?? "",
        kind: stepKind(update.kind ?? "other"),
        status: stepStatus(update.status ?? "pending") ?? "pending",
        locations: locations(update.locations ?? []),
        rawInput: update.rawInput,
        rawOutput: update.rawOutput,
      },
    };
  }
  // A command's output: a whole new copy, or the next bytes.
  if (SessionUpdate.isTerminalUpdate(update) || SessionUpdate.isTerminalOutputChunk(update)) {
    const id = steps.stepOfTerminal(sessionId, update.terminalId);
    const output = SessionUpdate.isTerminalUpdate(update)
      ? update.output && { text: terminalBytes(update.output.data), append: false }
      : { text: terminalBytes(update.data), append: true };
    if (id === undefined || !output) return undefined;
    return { sessionId, type: "step-change", change: { id, output } };
  }
  if (SessionUpdate.isPlanUpdate(update)) {
    if (!acp.PlanUpdateContent.isItems(update.plan)) return undefined;
    return {
      sessionId,
      type: "plan",
      entries: update.plan.entries.map((entry) => ({
        text: entry.content,
        status: planStatus(entry.status) ?? "pending",
      })),
    };
  }
  if (SessionUpdate.isSessionInfoUpdate(update)) {
    return update.title ? { sessionId, type: "title", title: update.title } : undefined;
  }
  if (SessionUpdate.isConfigOptionUpdate(update)) {
    return { sessionId, type: "config", config: readableConfigOptions(update.configOptions) };
  }
  if (SessionUpdate.isUsageUpdate(update)) {
    return {
      sessionId,
      type: "usage",
      used: update.used,
      size: update.size,
      cost: update.cost ? { amount: update.cost.amount, currency: update.cost.currency } : null,
    };
  }
  return undefined;
}

/**
 * The background work a state update lists, or undefined when the update reports none: another
 * update, or an agent that doesn't report background work. Work of a type Chats doesn't know is
 * left out.
 */
export function backgroundWork(update: acp.SessionUpdate): BackgroundWork[] | undefined {
  if (!acp.SessionUpdate.isStateUpdate(update)) return undefined;
  const { StateUpdate } = acp;
  const state =
    StateUpdate.isRunning(update) ||
    StateUpdate.isIdle(update) ||
    StateUpdate.isRequiresAction(update)
      ? update
      : undefined;
  if (!state?.background) return undefined;
  return state.background.flatMap((work): BackgroundWork[] => {
    if (work.type === "terminal" && "terminalId" in work && typeof work.terminalId === "string") {
      return [{ kind: "terminal", id: work.terminalId }];
    }
    if (work.type === "tool_call" && "toolCallId" in work && typeof work.toolCallId === "string") {
      return [{ kind: "step", id: work.toolCallId }];
    }
    if (work.type === "subagent" && "sessionId" in work && typeof work.sessionId === "string") {
      return [{ kind: "subagent", id: work.sessionId }];
    }
    return [];
  });
}

/** The `idle` state an update reports, if it reports one. It ends the session's turn. */
export function idleState(update: acp.SessionUpdate): Idle | undefined {
  if (!acp.SessionUpdate.isStateUpdate(update)) return undefined;
  return acp.StateUpdate.isIdle(update) ? update : undefined;
}

type Idle = acp.IdleStateUpdate;

/** How a turn ended, from its `idle` state. */
export function turnEnd(idle: Idle, messageId: string): TurnEnd {
  if (acp.IdleStateUpdate.isError(idle)) {
    const error = idle.error;
    return {
      outcome: "failed",
      code: error?.code ?? -32603,
      message: error?.message ?? "The agent ended the turn with an error.",
      messageId,
    };
  }
  return {
    outcome: "ended",
    stopReason: idle.stopReason ?? null,
    usage: idle.usage ? tokenUsage(idle.usage) : null,
    messageId,
  };
}

/** The turns waiting for their session's next `idle`. */
class RunningTurns {
  readonly #bySession = new Map<string, Set<PromiseWithResolvers<Idle>>>();

  /** Waits for the session's next `idle`. `stop` gives up waiting. */
  wait(sessionId: string): { idle: Promise<Idle>; stop(): void } {
    const turn = Promise.withResolvers<Idle>();
    const waiting = this.#bySession.get(sessionId) ?? new Set();
    waiting.add(turn);
    this.#bySession.set(sessionId, waiting);
    return { idle: turn.promise, stop: () => waiting.delete(turn) };
  }

  /** Ends every turn of the session. A second prompt sent while one runs ends with it. */
  idle(sessionId: string, idle: Idle) {
    const waiting = this.#bySession.get(sessionId);
    this.#bySession.delete(sessionId);
    for (const turn of waiting ?? []) turn.resolve(idle);
  }

  /** Fails every turn: the connection closed. */
  closed() {
    const error = new Error("The connection to the agent closed before the turn ended.");
    for (const waiting of this.#bySession.values()) for (const turn of waiting) turn.reject(error);
    this.#bySession.clear();
  }
}

/**
 * The user messages each session has had on this connection, by the IDs the agent gave them, live
 * or replayed. A prompt answered with one of them was inserted before: the agent knew its key.
 */
class UserMessages {
  readonly #bySession = new Map<string, Set<string>>();

  add(sessionId: string, messageId: string) {
    const known = this.#bySession.get(sessionId) ?? new Set();
    this.#bySession.set(sessionId, known);
    known.add(messageId);
  }

  /** The IDs the session has now, kept apart from any added later. */
  now(sessionId: string): ReadonlySet<string> {
    return new Set(this.#bySession.get(sessionId));
  }
}

function initialConfig(config: InitialConfig[]): acp.InitialSessionConfigOption[] {
  return config.map(({ id, value }) =>
    typeof value === "boolean"
      ? { configId: id, type: "boolean", value }
      : { configId: id, type: "id", value },
  );
}

/** The step a permission request names, if any. */
function subjectStep(subject: acp.RequestPermissionSubject | null | undefined) {
  if (!subject) return null;
  if (acp.RequestPermissionSubject.isToolCall(subject)) return stepChange(subject.toolCall);
  if (acp.RequestPermissionSubject.isCommand(subject) && subject.toolCallId) {
    return { id: subject.toolCallId };
  }
  return null;
}

/**
 * Connects to a version 2 agent and runs `initialize`. Fails when the agent refuses or answers
 * with another version; the SDK closes its connection then, but not the stream it was given.
 */
export async function connectV2(
  stream: acp.Stream,
  handlers: DriverHandlers,
  clientInfo: ClientInfo,
): Promise<AgentDriver> {
  const requests = new OpenRequests();
  const closing = new ClosingSessions();
  const steps = new KnownSteps();
  const turns = new RunningTurns();
  const messages = new UserMessages();
  /** The sessions whose replay runs now, each true once `replay_complete` arrived. */
  const replays = new Map<string, boolean>();
  const connection = acp
    .client()
    .onNotification("session/update", ({ params }) => {
      const { sessionId, update } = params;
      if (acp.SessionUpdate.isUserMessage(update)) messages.add(sessionId, update.messageId);
      if (acp.SessionUpdate.isReplayComplete(update)) {
        if (replays.has(sessionId)) replays.set(sessionId, true);
        return;
      }
      // Before the turn ends, so the work a cancel left running is known when it does.
      const work = backgroundWork(params.update);
      if (work) handlers.onEvent({ sessionId: params.sessionId, type: "background", work });
      const idle = idleState(params.update);
      if (idle) {
        turns.idle(params.sessionId, idle);
        return;
      }
      const event = eventFromUpdate(params, steps);
      if (event) handlers.onEvent(event);
    })
    .onRequest("session/request_permission", async ({ params, signal }) => {
      const withdraw = requests.open(params.sessionId, signal);
      try {
        const asked = handlers.onPermission(
          {
            sessionId: params.sessionId,
            title: params.title,
            description: params.description ?? null,
            step: subjectStep(params.subject),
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
  void connection.closed.then(() => turns.closed());
  const agent = connection.agent;

  let initialized;
  try {
    initialized = await agent.request("initialize", {
      protocolVersion: acp.PROTOCOL_VERSION,
      info: clientInfo,
      capabilities: clientCapabilities,
    });
  } catch (error) {
    connection.close();
    throw error;
  }
  const { info } = initialized;

  return {
    protocolVersion: acp.PROTOCOL_VERSION,
    agent: { name: info.name, title: info.title ?? null, version: info.version },
    initializeAnswer: initialized,
    takesImages: Boolean(initialized.capabilities?.session?.prompt?.image),
    // Every version 2 agent resumes a session; none loads one.
    sessions: {
      resume: true,
      load: false,
      options: Boolean(initialized.capabilities?.session?.options),
      // Every version 2 agent closes a session.
      close: true,
    },
    async newSession(cwd) {
      const created = await agent.request("session/new", { cwd, mcpServers: [] });
      return {
        sessionId: created.sessionId,
        config: readableConfigOptions(created.configOptions ?? []),
        modes: null,
      };
    },
    async sessionOptions(sessionId, cwd) {
      const answer = await agent.request("session/options", { sessionId, cwd });
      return readableConfigOptions(answer.configOptions ?? []);
    },
    async resumeSession(sessionId, cwd, config, { replay = false } = {}) {
      if (replay) {
        if (replays.has(sessionId)) throw new Error("The session's replay runs already.");
        replays.set(sessionId, false);
      }
      let answer;
      try {
        answer = await agent.request("session/resume", {
          sessionId,
          cwd,
          mcpServers: [],
          ...(replay ? { replayFrom: { type: "start" } } : {}),
          ...(config.length > 0 ? { configOptions: initialConfig(config) } : {}),
        });
      } finally {
        if (replay && !replays.get(sessionId)) replays.delete(sessionId);
      }
      if (replay && !replays.get(sessionId)) {
        throw new Error("The agent answered session/resume before its replay was complete.");
      }
      replays.delete(sessionId);
      return { sessionId, config: readableConfigOptions(answer.configOptions ?? []), modes: null };
    },
    async loadSession() {
      throw new Error("Version 2 has no session/load: a session is resumed.");
    },
    async prompt(sessionId, prompt, key) {
      // Waits before sending: the turn can end before the answer arrives.
      const turn = turns.wait(sessionId);
      const known = messages.now(sessionId);
      // A prompt the session closed under gives up; the agent may still answer it.
      const closed = closing.wait(sessionId);
      let messageId;
      try {
        const sent = agent.request("session/prompt", {
          sessionId,
          prompt,
          ...(key === undefined ? {} : { idempotencyKey: key }),
        });
        sent.catch(() => {});
        ({ messageId } = await Promise.race([sent, closed.promise]));
        if (known.has(messageId)) {
          // The agent had the message already, from the same key, and runs nothing for it.
          turn.stop();
          return { outcome: "known", messageId };
        }
        return turnEnd(await Promise.race([turn.idle, closed.promise]), messageId);
      } catch (error) {
        turn.stop();
        // The connection may have closed and failed the turn already, before this catch ran.
        turn.idle.catch(() => {});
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
      const answer = await agent.request(
        "session/set_config_option",
        typeof value === "boolean"
          ? { sessionId, configId, type: "boolean", value }
          : { sessionId, configId, type: "id", value },
      );
      return readableConfigOptions(answer.configOptions);
    },
    async setMode() {
      throw new Error("Version 2 has no old-style modes: the mode is a config option.");
    },
    closed: connection.closed,
    close: () => connection.close(),
  };
}
