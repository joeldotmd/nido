import type { AgentSummary } from "@nido/chats/contract";
import type { EngineAgent } from "@nido/chats/server";

/** What an agent says about itself and its own program. The service adds its adapter. */
export type AgentProgramSummary = Omit<AgentSummary, "adapter">;

/** An agent the service runs: how the engine starts it, and what the agents list says about it. */
export type ChatsServiceAgent = {
  id: string;
  agent: EngineAgent;
  /** Its name, its program's version and whether that's ready, for `GET /v1/chats/agents`. */
  summary(): Promise<AgentProgramSummary>;
  /**
   * What its adapter needs to find its own program, for the install's start check; null when the
   * program isn't on this computer. Only agents Chats installs have it.
   */
  programEnv?(): Promise<Record<string, string> | null>;
};
