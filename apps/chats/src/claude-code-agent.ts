import { homedir } from "node:os";
import { chatsStatePlaces } from "@nido/core";
import {
  AgentStartError,
  claudeCodeCommand,
  claudeCodeTodoTools,
  claudeCodeModeWords,
  claudeCodeRiskyModes,
  claudeCodeSessionAfterError,
  claudeCodeStartMode,
  claudeCodeStartNotice,
  claudeProgramEnv,
  claudeIsTooOld,
  findClaudeAgent,
  findClaudeProgram,
  installableAgentName,
  inOwnFolder,
  installedAdapterCommand,
  readClaudeProgram,
  supportedAgent,
  startAgentProcess,
  claudeCodeThinkingDisplay,
  userSetsClaudeVariable,
  type AgentProcessEvent,
} from "@nido/chats/server";
import type { AgentProgramSummary, ChatsServiceAgent } from "./agents.js";

export const claudeCodeId = "claude-code";
/** The agent's own program, as the screens name it where they mean the program. */
const programName = "Claude Code";

function logLine(event: AgentProcessEvent): void {
  process.stderr.write(`${JSON.stringify(event)}\n`);
}

/**
 * Claude Code, as the service runs it: the ACP adapter Chats installed into `stateFolder`, with the
 * `claude` installed on this computer. Both are looked for again at each start and each listing, so
 * an install or an update shows without a restart. `findProgram`, `startProcess`, `env` and `home`
 * are this computer's unless a test gives its own.
 */
export function claudeCodeServiceAgent({
  stateFolder,
  findProgram = () => findClaudeProgram(),
  log = logLine,
  startProcess = startAgentProcess,
  env = process.env,
  home = homedir(),
}: {
  stateFolder: string;
  findProgram?: () => string | null;
  log?: (event: AgentProcessEvent) => void;
  startProcess?: typeof startAgentProcess;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): ChatsServiceAgent {
  // The agent's name as the ACP Registry gives it, from Chats' saved copy: read again for each
  // listing and each start, so a chat names the agent as the list does.
  let name = supportedAgent(claudeCodeId)?.name ?? programName;
  const readName = async () => {
    name = (await installableAgentName(stateFolder, claudeCodeId)) ?? name;
    return name;
  };
  return {
    id: claudeCodeId,
    agent: {
      get name() {
        return name;
      },
      start: async (cwd) => {
        await readName();
        const found = findProgram();
        if (found === null) {
          throw new AgentStartError(claudeCodeStartNotice({ reason: "not-installed" }, name).text);
        }
        const adapter = await installedAdapterCommand(stateFolder, claudeCodeId);
        if (adapter === null) {
          throw new AgentStartError(`${name} isn't installed.`);
        }
        const program = await readClaudeProgram(found);
        // Request thinking summaries and the task tools unless the user already set them.
        const unset = async (name: string) => !(await userSetsClaudeVariable(name, cwd, env, home));
        const [askForThinking, askForTodoTools] = await Promise.all([
          unset(claudeCodeThinkingDisplay),
          unset(claudeCodeTodoTools),
        ]);
        const command = claudeCodeCommand(program, adapter, { askForThinking, askForTodoTools });
        const { agentStart } = chatsStatePlaces(stateFolder);
        return startProcess({ ...(await inOwnFolder(agentStart, command)), log });
      },
      // Claude Code's own option IDs (`claudeCodeOptions`).
      answers: { "allow-once": "allow-once", deny: "reject" },
      // Manual, so every edit asks and Chats' own rules answer it, whatever the user's default.
      startMode: claudeCodeStartMode,
      sessionAfterError: claudeCodeSessionAfterError,
      riskyModes: claudeCodeRiskyModes,
      modeWords: claudeCodeModeWords,
      // Its agent finishes a turn alone when the adapter dies.
      orphan: (sessionId) => findClaudeAgent(sessionId),
    },
    programEnv: async () => {
      const found = findProgram();
      return found === null ? null : claudeProgramEnv(found);
    },
    summary: async (): Promise<AgentProgramSummary> => {
      const named = {
        id: claudeCodeId,
        name: await readName(),
        shortName: supportedAgent(claudeCodeId)?.shortName,
        programName,
      };
      const found = findProgram();
      if (found === null) return { ...named, version: null, status: "not-installed" };
      const { version } = await readClaudeProgram(found);
      // A `claude` that can't tell its version may still run; its start says what's wrong.
      const status = version !== null && claudeIsTooOld(version) ? "too-old" : "ready";
      return { ...named, version, status };
    },
  };
}
