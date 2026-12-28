import type { AgentMode, AgentOptionsAnswer } from "../contract";

/** The line under the message box while the agent runs in a risky mode. */
export const bypassingWords = (agentName: string) => `${agentName} is bypassing permissions`;

/** Warn the user before granting access for all risky modes in this chat. */
export const riskyModeWarning =
  "The agent can run commands and change any file on your computer without asking.";

/** Fall back to the mode in the options response. Return null if neither ID is listed. */
export function currentMode(options: AgentOptionsAnswer, chosen: string | null): AgentMode | null {
  const listed = (id: string | null) => options.modes.find((mode) => mode.id === id) ?? null;
  return listed(chosen) ?? listed(options.mode);
}

/** Wrap around in the agent's order. Return null if no other mode qualifies after skipping risky modes. */
export function nextMode(modes: readonly AgentMode[], current: AgentMode | null): AgentMode | null {
  const at = modes.findIndex(({ id }) => id === current?.id);
  const others = [...modes.slice(at + 1), ...modes.slice(0, Math.max(at, 0))];
  return others.find(({ risky }) => !risky) ?? null;
}
