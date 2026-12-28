import { homedir } from "node:os";
import path from "node:path";
import {
  authRequiredCode,
  signInRequired,
  type AgentDriver,
  type ConfigOption,
  type PermissionAnswer,
  type PermissionRequest,
} from "../acp/driver";
import type { V1AgentCapabilities } from "../acp/v1";
import type { ModeWords } from "../engine/options";
import type { AdapterCommand } from "./adapter-install";
import { adapterEntrypoint } from "./claude-code-sessions";

// Everything Chats knows about Claude Code: how to start it, which mode it starts in, what its
// permission options do, and what to say when it can't start. Chats talks to it through its ACP
// adapter, the version Chats installed into its state folder, and the adapter always runs the
// `claude` installed on the machine, at whatever version it is: Chats and the terminal share one
// install, with the same sign-in, settings and sessions.

/** The `claude` program on this machine. `version` is null when it doesn't say. */
export type ClaudeProgram = { path: string; version: string | null };

/**
 * The `claude` on the `PATH`, else where Claude Code's own installer puts it. The service that
 * runs agents may start with a shorter `PATH` than a terminal.
 */
export function findClaudeProgram(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  const installerFolder = path.join(home, ".local", "bin");
  const searched = [env.PATH, installerFolder].filter(Boolean).join(path.delimiter);
  return Bun.which("claude", { PATH: searched });
}

/** The version in `claude --version`'s answer, such as `2.1.327 (Claude Code)`. */
export function claudeVersion(answer: string): string | null {
  return /^\s*(\d+\.\d+\.\d+)\b/.exec(answer)?.[1] ?? null;
}

/**
 * Keep the agent listed even if `claude --version` fails. If the agent can't start,
 * Chats shows the error with the message so the user can retry.
 */
export async function readClaudeProgram(programPath: string): Promise<ClaudeProgram> {
  const unknown = { path: programPath, version: null };
  try {
    const run = Bun.spawn([programPath, "--version"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 10_000,
    });
    const [answer, code] = await Promise.all([new Response(run.stdout).text(), run.exited]);
    return code === 0 ? { path: programPath, version: claudeVersion(answer) } : unknown;
  } catch {
    return unknown;
  }
}

/**
 * Chats requests thinking summaries by default. An existing display preference takes priority.
 */
export const claudeCodeThinkingDisplay = "CLAUDE_CODE_THINKING_DISPLAY";

/**
 * Request Claude Code's to-do tools so the adapter can send list updates to Chats.
 */
export const claudeCodeTodoTools = "CLAUDE_CODE_ENABLE_TODO_TOOLS";

/**
 * How to start the installed `adapter` for one chat, one adapter per chat. `CLAUDE_CODE_EXECUTABLE`
 * makes it run the machine's `claude`, never a copy of its own. `CLAUDE_CODE_ENTRYPOINT` marks its
 * agent's live-session file as an adapter's, even when Nido was started from a Claude Code
 * terminal, which passes its own value down. `askForThinking` adds
 * `CLAUDE_CODE_THINKING_DISPLAY=summarized` and `askForTodoTools` adds
 * `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, when requested. The caller checks each variable separately
 * for overrides in the environment and Claude Code settings.
 */
export function claudeCodeCommand(
  program: ClaudeProgram,
  adapter: AdapterCommand,
  { askForThinking, askForTodoTools }: { askForThinking: boolean; askForTodoTools: boolean },
): AdapterCommand {
  const env = { ...adapter.env, ...claudeProgramEnv(program.path) };
  if (askForThinking) env[claudeCodeThinkingDisplay] = "summarized";
  if (askForTodoTools) env[claudeCodeTodoTools] = "1";
  return { ...adapter, env };
}

/** What Claude Code's adapter needs to run the `claude` at `programPath`. */
export function claudeProgramEnv(programPath: string): Record<string, string> {
  return { CLAUDE_CODE_EXECUTABLE: programPath, CLAUDE_CODE_ENTRYPOINT: adapterEntrypoint };
}

/**
 * What Chats adds to the version 1 capabilities: command output on each step
 * (`_meta.terminal_info`, `terminal_output`, `terminal_exit`), rewind points and suggested next
 * messages. Version 2 sends all three without asking.
 */
export const claudeCodeV1Capabilities: V1AgentCapabilities = {
  session: { cursors: {}, promptSuggestions: {} },
  _meta: { terminal_output: true },
};

/** Claude Code's modes, with the names it shows. */
export const claudeCodeModes = [
  { id: "default", name: "Manual", risky: false },
  { id: "acceptEdits", name: "Accept edits", risky: false },
  { id: "plan", name: "Plan", risky: false },
  { id: "auto", name: "Auto", risky: false },
  { id: "bypassPermissions", name: "Bypass permissions", risky: true },
] as const;

/** Chats describes each mode and calls the starting mode "Standard" instead of "Manual". */
export const claudeCodeModeWords: Readonly<Record<string, ModeWords>> = {
  default: { name: "Standard", description: "Asks before running commands" },
  acceptEdits: { description: "Edits files without asking" },
  plan: { description: "Makes a plan for you to approve" },
  auto: { description: "Asks only when needed" },
  bypassPermissions: { description: "Runs almost everything without asking" },
};

/** In these modes, Claude Code can run commands and edit files without asking. */
export const claudeCodeRiskyModes = claudeCodeModes.flatMap(({ id, risky }) => (risky ? [id] : []));

/**
 * Chats starts Claude Code in `default` ("Manual"), so every edit asks and Chats' own rules answer
 * it. In `acceptEdits` no request arrives, not even for `.env`.
 */
export const claudeCodeStartMode = "default";

/** The model, effort and mode a chat runs with. Null keeps what the agent started with. */
export type ClaudeCodeSettings = { mode: string; model: string | null; effort: string | null };

/**
 * Sets the chat's mode, model and effort, right after `session/new`: a new session starts in the
 * user's own Claude Code settings instead. The model comes before the effort, since the efforts
 * offered can change with the model. Resolves to every option as the agent then has them.
 */
export async function applyClaudeCodeSettings(
  driver: AgentDriver,
  sessionId: string,
  settings: ClaudeCodeSettings,
): Promise<ConfigOption[]> {
  let config = await driver.setConfigOption(sessionId, "mode", settings.mode);
  if (settings.model !== null) {
    config = await driver.setConfigOption(sessionId, "model", settings.model);
  }
  if (settings.effort !== null) {
    config = await driver.setConfigOption(sessionId, "effort", settings.effort);
  }
  return config;
}

/**
 * The mode, model and effort the agent last reported. The model can change by itself: plan mode
 * moves to another model when its first turn starts, and says so with `config_option_update`.
 */
export function reportedClaudeCodeSettings(config: ConfigOption[]): {
  mode: string | null;
  model: string | null;
  effort: string | null;
} {
  const value = (id: string) => {
    const option = config.find((each) => each.id === id);
    return option?.type === "select" ? option.value : null;
  };
  return { mode: value("mode"), model: value("model"), effort: value("effort") };
}

/** What one of Claude Code's permission options does. */
export type ClaudeCodeOption =
  "allow-once" | "deny" | "allow-always" | "plan-manual" | "plan-auto" | "plan-bypass";

/**
 * Claude Code's permission options, by ID. Chats picks by ID, never by kind: the kind doesn't say
 * what an option does.
 * - `reject` lets the turn go on, except on a plan, where it ends the turn ("No, keep planning").
 * - `allow-with-updates` is never sent. On an edit it allows every later edit, `.env` too, while
 *   the mode still says "Manual"; on a command it writes `.claude/settings.local.json` into the
 *   working folder, which binds the terminal too.
 * - The `exit-plan-*` options answer a plan from plan mode.
 */
export const claudeCodeOptions: Readonly<Record<string, ClaudeCodeOption>> = {
  "allow-once": "allow-once",
  reject: "deny",
  "allow-with-updates": "allow-always",
  "exit-plan-default": "plan-manual",
  "exit-plan-auto": "plan-auto",
  "exit-plan-bypass": "plan-bypass",
};

/** What each option of a request does, or null for an ID the table doesn't know. */
export function claudeCodeRequestOptions(request: PermissionRequest): (ClaudeCodeOption | null)[] {
  return request.options.map(({ id }) =>
    Object.hasOwn(claudeCodeOptions, id) ? (claudeCodeOptions[id] ?? null) : null,
  );
}

/**
 * The answer Chats sends for `choice`. Chats answers only "allow once" or "deny". Null when Chats
 * can't answer by rule: the request offers an option the table doesn't know (a newer adapter), or
 * it is a plan, which the user answers. Then the request shows with the agent's own labels.
 */
export function claudeCodeAnswer(
  request: PermissionRequest,
  choice: "allow-once" | "deny",
): PermissionAnswer | null {
  const options = claudeCodeRequestOptions(request);
  if (options.some((option) => option === null || option.startsWith("plan-"))) return null;
  const index = options.indexOf(choice);
  return index === -1 ? null : { optionId: request.options[index]!.id };
}

/** The oldest `claude` that Chats has run a turn with through the Tested adapter. */
export const oldestCheckedClaude = "2.1.327";

/** The command that updates the machine's `claude`, the way it was installed. */
export const claudeUpdateCommand = "claude update";

function versionParts(version: string): number[] {
  return version.split(".").map(Number);
}

/** Whether `version` is older than the oldest one Chats has checked. */
export function claudeIsTooOld(version: string): boolean {
  const have = versionParts(version);
  const oldest = versionParts(oldestCheckedClaude);
  for (const [index, part] of oldest.entries()) {
    const own = have[index] ?? 0;
    if (own !== part) return own < part;
  }
  return false;
}

/** A chat notice with an optional terminal command. */
export type ClaudeCodeNotice = { text: string; command: string | null };

/**
 * The notice for a `claude` older than the oldest one Chats has checked, or null. Chats never
 * updates it without asking: the notice offers the update command.
 */
export function claudeTooOldNotice(program: ClaudeProgram): ClaudeCodeNotice | null {
  if (program.version === null || !claudeIsTooOld(program.version)) return null;
  return {
    text: `Claude Code ${program.version} may not work in Chats. Update it to ${oldestCheckedClaude} or later.`,
    command: claudeUpdateCommand,
  };
}

/**
 * The adapter can keep running after `claude` exits and reject every prompt until the session
 * resumes. Only the end of the message tells us to resume. "Then resume …" follows a reason
 * worth showing, such as a request to sign in to a gateway.
 */
export function claudeCodeSessionAfterError(message: string): { reason: string | null } | null {
  // These endings match adapter version 0.120.1. If the wording changes, Chats will show
  // the error and keep using a session that rejects every message.
  if (message.endsWith("Resume the session to continue.")) return { reason: null };
  const then = "Then resume the session to continue.";
  // The next message resumes the session, so leave out the instruction.
  return message.endsWith(then) ? { reason: message.slice(0, -then.length).trim() } : null;
}

/** Why Claude Code didn't start, for the notice in the chat. */
export type ClaudeCodeStartFailure =
  { reason: "not-installed" } | { reason: "error"; code: number; message: string };

/**
 * Use the agent's own reason unless Claude Code is missing or needs sign-in.
 * The sign-in notice names the agent without suggesting a command.
 */
export function claudeCodeStartNotice(
  failure: ClaudeCodeStartFailure,
  agentName: string,
): ClaudeCodeNotice {
  if (failure.reason === "not-installed") {
    return { text: "`claude` isn't installed.", command: null };
  }
  if (failure.code === authRequiredCode) {
    return { text: signInRequired(agentName), command: null };
  }
  return { text: failure.message, command: null };
}
