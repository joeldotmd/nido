import type { z } from "zod";
import type { StepKindSchema, StepStatusSchema } from "../../contract";

// The engine's one way to talk to an agent, whatever ACP version the connection speaks. A driver
// (`v1.ts`, `v2.ts`) puts these calls on the wire and turns what the agent sends into `AgentEvent`s, so the
// rest of the engine never sees a protocol message.

export type StepKind = z.infer<typeof StepKindSchema>;
export type StepStatus = z.infer<typeof StepStatusSchema>;

/** The agent's name and version, as it gives them in `initialize`. */
export type AgentInfo = { name: string; title: string | null; version: string };

/** A place in a file that a step points to. */
export type StepLocation = { path: string; line: number | null };

/** A tool call as the agent first sends it. Its input and output are kept as sent. */
export type AgentStep = {
  id: string;
  title: string;
  kind: StepKind;
  status: StepStatus;
  locations: StepLocation[];
  rawInput: unknown;
  rawOutput: unknown;
};

/**
 * A command's output, as the agent's terminal shows it: the whole output so far, or `append`, more
 * of it.
 */
export type StepOutput = { text: string; append: boolean };

/** What changed on a tool call. A field left out didn't change. */
export type AgentStepChange = { id: string } & Partial<Omit<AgentStep, "id">> & {
    output?: StepOutput;
  };

export type PlanEntry = {
  text: string;
  status: "pending" | "in-progress" | "completed" | "cancelled";
};

/** One choice of a select option, such as a model. */
export type ConfigChoice = { value: string; name: string; description: string | null };

/** A setting the agent offers for a session: model, effort, mode, or a switch. */
export type ConfigOption = {
  id: string;
  name: string;
  description: string | null;
  /** The agent's own category, such as `model` or `mode`, when it gives one. */
  category: string | null;
} & (
  { type: "select"; value: string; choices: ConfigChoice[] } | { type: "boolean"; value: boolean }
);

/** The agent's modes, for agents that still list them apart from their config options. */
export type SessionModes = {
  current: string;
  available: { id: string; name: string; description: string | null }[];
};

/** A session the agent opened, with the settings it offers. */
export type AgentSession = {
  sessionId: string;
  config: ConfigOption[];
  modes: SessionModes | null;
};

/**
 * The ways the agent offers to pick up a saved session, whether it lists a session's options, and
 * whether it closes a session it keeps running.
 */
export type SessionSupport = { resume: boolean; load: boolean; options: boolean; close: boolean };

/** A setting a resumed or loaded session gets on the same call. */
export type InitialConfig = { id: string; value: string | boolean };

/**
 * Work the agent says still runs apart from the turn, such as a command a cancel left running: a
 * terminal, a step or another session, by its ID.
 */
export type BackgroundWork = { kind: "terminal" | "step" | "subagent"; id: string };

/** What the agent sends while a session runs. */
export type AgentEvent = { sessionId: string } & (
  | { type: "text"; messageId: string | null; text: string }
  | { type: "thinking"; messageId: string | null; text: string }
  | { type: "step"; step: AgentStep }
  | { type: "step-change"; change: AgentStepChange }
  | { type: "plan"; entries: PlanEntry[] }
  | { type: "title"; title: string }
  | { type: "config"; config: ConfigOption[] }
  | { type: "mode"; modeId: string }
  /** Everything that still runs apart from the turn, whenever the agent reports it. */
  | { type: "background"; work: BackgroundWork[] }
  | {
      type: "usage";
      used: number;
      size: number;
      cost: { amount: number; currency: string } | null;
    }
);

/**
 * The agent asks before a tool call. The engine picks an option by its ID. `step` is null when the
 * request names no tool call, which version 2 allows.
 */
export type PermissionRequest = {
  sessionId: string;
  title: string | null;
  description: string | null;
  step: AgentStepChange | null;
  options: { id: string; name: string }[];
};

/** The option the engine picked, or `cancelled` when the turn stopped first. */
export type PermissionAnswer = { optionId: string } | "cancelled";

export type TokenUsage = {
  total: number;
  input: number;
  output: number;
  thought: number | null;
  cachedRead: number | null;
  cachedWrite: number | null;
};

/** ACP's error code for an agent that needs sign-in, as when its sign-in ran out. */
export const authRequiredCode = -32000;

/** ACP's code for an agent's internal error. */
export const internalErrorCode = -32603;

/**
 * An agent error's own words, without the protocol library's "Internal error" label, which only
 * names the code: "Internal error: Invalid proxy URL." gives "Invalid proxy URL.", and a bare
 * "Internal error" gives "", as the agent gave no reason.
 */
export function agentErrorText(error: { message: string }): string {
  const internal = "code" in error && error.code === internalErrorCode;
  return internal ? error.message.replace(/^Internal error(: |$)/, "") : error.message;
}

/** Whether `error` is an agent's answer that it needs sign-in, from either protocol version. */
export function needsSignIn(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === authRequiredCode;
}

/** The same sign-in message applies at startup and during a reply. */
export const signInRequired = (agentName: string) =>
  `Sign-in required. You must sign in to ${agentName} to continue.`;

/**
 * How a turn ended. `stopReason` is the agent's own, kept as sent, or null when the agent gives
 * none, which version 2 allows. `failed` is a turn the agent ended with an error. `known` is a
 * prompt whose key the agent already had: it answered with the first message's ID and ran nothing.
 * `messageId` is the ID the agent gave the user's message, in version 2; version 1 gives none.
 */
export type TurnEnd = (
  | { outcome: "ended"; stopReason: string | null; usage: TokenUsage | null }
  | { outcome: "failed"; code: number; message: string }
  | { outcome: "known" }
) & { messageId: string | null };

/**
 * Every agent accepts text and file links (ACP's `resource_link`) and can open linked files itself.
 * When `takesImages` is true, a prompt can also include base64-encoded images.
 */
export type PromptPart =
  | { type: "text"; text: string }
  | { type: "resource_link"; uri: string; name: string; mimeType: string }
  | { type: "image"; data: string; mimeType: string };

/** What the engine handles for a connection. */
export type DriverHandlers = {
  onEvent(event: AgentEvent): void;
  /**
   * Answers a permission request. `signal` aborts when the request is withdrawn: the turn was
   * cancelled, or the agent took the request back. The answer is ignored then.
   */
  onPermission(request: PermissionRequest, signal: AbortSignal): Promise<PermissionAnswer>;
};

/** A connection to an agent, after `initialize`. */
export interface AgentDriver {
  readonly protocolVersion: number;
  readonly agent: AgentInfo | null;
  /** The agent's whole answer to `initialize`, kept to show what the agent says it can do. */
  readonly initializeAnswer: unknown;
  /** Whether the agent says it accepts images in prompts. */
  readonly takesImages: boolean;
  /** What the agent offers to pick up a saved session. */
  readonly sessions: SessionSupport;
  newSession(cwd: string): Promise<AgentSession>;
  /** The options a saved session would have once picked up, where `sessions.options` says so. */
  sessionOptions(sessionId: string, cwd: string): Promise<ConfigOption[]>;
  /**
   * Picks up a saved session with `config` set on the same call. With `replay`, which only version
   * 2 offers, the agent sends the session's history first, and this fails unless the whole history
   * arrived. Replayed events go to `onEvent` like any other.
   */
  resumeSession(
    sessionId: string,
    cwd: string,
    config: InitialConfig[],
    options?: { replay?: boolean },
  ): Promise<AgentSession>;
  /** Picks up a saved session in version 1, which sends its history first, with `config` set. */
  loadSession(sessionId: string, cwd: string, config: InitialConfig[]): Promise<AgentSession>;
  /**
   * Runs one turn and settles when it ends. Events arrive through `onEvent` meanwhile. Version 2
   * sends `key` so a prompt sent again isn't inserted twice; version 1 has no key.
   */
  prompt(sessionId: string, prompt: PromptPart[], key?: string): Promise<TurnEnd>;
  /** Asks the agent to stop the running turn, and withdraws that session's open requests. */
  cancel(sessionId: string): Promise<void>;
  /**
   * Asks the agent to close a session and free what it holds, where `sessions.close` says so. The
   * session stays saved, so it can be picked up again. A prompt still running in the session fails
   * at once, since a stuck agent may never end it.
   */
  closeSession(sessionId: string): Promise<void>;
  /** Sets a config option. Resolves to every option as the agent now has them. */
  setConfigOption(sessionId: string, id: string, value: string | boolean): Promise<ConfigOption[]>;
  /** Sets an old-style mode, for an agent that lists modes. */
  setMode(sessionId: string, modeId: string): Promise<void>;
  /** Settles when the connection closes. */
  readonly closed: Promise<void>;
  close(): void;
}
