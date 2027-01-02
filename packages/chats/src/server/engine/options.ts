import type { RequestAnswer } from "../../contract";
import type { StartedAgent } from "../acp/connect";
import type { ClientInfo } from "../acp/v1";
import type { Uploads } from "../attachments/uploads";
import type { ChatsHost } from "../host";

/**
 * Log only IDs, counts, timings, and codes. Messages, replies, paths, and error text
 * can contain private data.
 */
export type EngineLogEvent =
  | { event: "chats.engine.events_not_saved"; thread: string; count: number }
  | { event: "chats.engine.transcript_not_written"; thread: string; turn: string }
  | {
      event: "chats.engine.turn_end_not_saved";
      thread: string;
      turn: string;
      what: "index" | "state";
    }
  | { event: "chats.engine.files_not_saved"; thread: string; turn: string; count: number }
  | { event: "chats.engine.step_not_saved"; thread: string; turn: string }
  | { event: "chats.steps.line_skipped"; thread: string; line: number }
  | { event: "chats.engine.turn_not_started"; thread: string; turn: string }
  | { event: "chats.engine.turn_failed"; thread: string; turn: string; agent: string; code: number }
  | { event: "chats.engine.hand_off_not_sent"; thread: string; turn: string }
  | { event: "chats.engine.stuck_agent_stopped"; thread: string; turn: string }
  | { event: "chats.engine.stuck_session_closed"; thread: string; turn: string }
  | { event: "chats.engine.idle_agent_stopped"; agent: string; chats: number }
  | { event: "chats.engine.agent_restarting"; agent: string; waitMs: number }
  | { event: "chats.uploads.not_removed"; count: number }
  | {
      event: "chats.speech.process_failed";
      model: string;
      reason: "exited" | "no-answer" | "bad-message";
      /** True if the process reported that the model was ready before it failed. */
      loaded: boolean;
      code: number;
      signal: string | null;
    };

export type EngineLog = (event: EngineLogEvent) => void;

/**
 * What tells one of an agent's processes from another: chats whose agent gives the same one share a
 * process. A different account, version or start setting needs a process of its own.
 */
export type ProcessIdentity = {
  /** The account: the agent's config folder, such as `CODEX_HOME`. */
  account: string;
  version: string;
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
};

/** Write a complete sentence. Chats shows the message as written. */
export class AgentStartError extends Error {}

/** The agent's program quit, or closed its output, before it finished starting. */
export class AgentQuitError extends Error {
  constructor() {
    super("The agent's program quit during startup.");
  }
}

/** Omit `name` to keep the name the agent reports. */
export type ModeWords = { name?: string; description: string };

/** The agent rejected the mode or acknowledged the request but kept its old mode. */
export class ModeRefusedError extends Error {}

/** How the engine runs one agent. The agent's own module gives it. */
export type EngineAgent = {
  /** The reply's heading in the transcript, such as "Claude Agent". */
  name: string;
  /**
   * Starts the agent for the first chat that needs it. Use that chat's `cwd` to check project
   * settings. Start the adapter in its own folder. ACP gives each session its chat's folder.
   * If the cause of a failure is known, throw an `AgentStartError` that explains it.
   */
  start(cwd: string): Promise<StartedAgent>;
  /**
   * Set when one process serves every chat with the same identity, as a Codex adapter can. Left
   * out, each chat starts its own process.
   */
  sharedProcess?: ProcessIdentity;
  /** The agent's option ID for each answer the user can give a permission request. */
  answers: Record<RequestAnswer, string>;
  /**
   * Set when the agent ends its turn after a deny, as Codex does with its "cancel" option. Left
   * out, the turn goes on after a deny, as with Claude Code's "reject".
   */
  denyEndsTurn?: boolean;
  /**
   * Use this mode before each turn if no mode was chosen or the choice needs approval.
   * Without it, the agent may start in a mode that asks for nothing. Chats can still use
   * the last known start mode to reset an unapproved choice.
   */
  startMode?: string;
  /** List modes that need approval once per chat. Use an empty list if none do. */
  riskyModes: readonly string[];
  /**
   * Mode descriptions and optional names by ID. For unlisted IDs, the API returns the
   * name and description the agent reported.
   */
  modeWords?: Readonly<Record<string, ModeWords>>;
  /**
   * Return `{ reason }` to reconnect on the next message and show the reason in the chat.
   * With `{ reason: null }`, the reply counts as interrupted unless the user stopped it.
   * Return null or omit this hook to show the original error and keep the connection.
   */
  sessionAfterError?(message: string): { reason: string | null } | null;
  /**
   * The process ID of the agent's own program when it still works on session `sessionId` with its
   * adapter gone, else null. Only an agent that can outlive its adapter has it.
   */
  orphan?(sessionId: string): Promise<number | null>;
};

export type EngineOptions = {
  host: Pick<ChatsHost, "writeTranscript" | "addFile" | "nestFolder" | "stateFolder">;
  /** The files uploaded for messages. */
  uploads: Pick<Uploads, "find" | "read" | "remove">;
  /** The agent with this ID, or undefined when Chats has none. */
  agent(agentId: string): EngineAgent | undefined;
  /** How Chats names itself to an agent in `initialize`. */
  clientInfo: ClientInfo;
  log: EngineLog;
  /**
   * How long an agent gets to end a stopped turn before its program is stopped. `stopWaitMs` when
   * left out.
   */
  stopWaitMs?: number;
  /** How often to look again for an orphaned agent. `orphanCheckMs` when left out. */
  orphanCheckMs?: number;
  /** How long an untouched chat keeps its agent running. `keepWarmMs` when left out. */
  keepWarmMs?: number;
  /** The waits before a crashed shared process starts again. `restartWait` when left out. */
  restartWait?: RestartWait;
};

/** How long an agent gets to end a stopped turn before its program is stopped. */
export const stopWaitMs = 5_000;

/** How long a reply that the agent cut off waits to learn whether Chats is stopping too. */
export const stopSignalMs = 250;

/** How often the engine looks again for an orphaned agent that holds a turn open. */
export const orphanCheckMs = 1_000;

/**
 * How long a chat nobody touches keeps its agent running once nothing runs. A constant
 * until Settings has a "Keep-warm time" row.
 */
export const keepWarmMs = 30 * 60_000;

/** The waits before a crashed shared process starts again, as the daemon waits for the service. */
export type RestartWait = {
  /** The wait after a first crash. Each crash in a row doubles it, up to `maxMs`. */
  firstMs: number;
  maxMs: number;
  /** A process that ran this long before it crashed counts as a first crash again. */
  steadyMs: number;
};

export const restartWait: RestartWait = { firstMs: 1_000, maxMs: 60_000, steadyMs: 60_000 };
