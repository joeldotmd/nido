import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { fakeAgentReplayCommand } from "../../testing";
import { connectAgent } from "../acp/connect";
import type { AgentDriver, AgentEvent, PermissionAnswer, PermissionRequest } from "../acp/driver";
import { clientInfo, within } from "../acp/test-agents";
import { connectV1 } from "../acp/v1";
import { startAgentProcess, type AgentProcess } from "../process/agent-process";
import {
  applyClaudeCodeSettings,
  claudeCodeAnswer,
  claudeCodeCommand,
  claudeCodeStartMode,
  claudeCodeTodoTools,
  claudeCodeV1Capabilities,
  findClaudeProgram,
  readClaudeProgram,
  reportedClaudeCodeSettings,
} from "./claude-code";
import { userSetsClaudeVariable } from "./claude-user-settings";

// Claude Code's turns, written in its adapter's messages (`testing/fixtures/claude-code/`), replayed
// through the fake agent with the real drivers. The replay fails any request that differs from what
// the turn holds, so these tests also check what Chats sends: the settings after `session/new`, and
// each permission answer.

const fixtures = path.join(import.meta.dir, "../../testing/fixtures/claude-code");
const running: AgentProcess[] = [];
const drivers: AgentDriver[] = [];
const folders: string[] = [];

afterEach(async () => {
  for (const driver of drivers.splice(0)) driver.close();
  await Promise.all(running.splice(0).map((agent) => agent.stop()));
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** Starts the fake agent replaying `recordings`, in order. */
async function replay(recordings: string[]): Promise<AgentProcess> {
  const agent = await startAgentProcess({
    ...fakeAgentReplayCommand(recordings.map((name) => `claude-code/${name}`)),
    cwd: tmpdir(),
    log: () => {},
  });
  running.push(agent);
  return agent;
}

/** Handlers that keep the events, and answer each request with `answer`. */
function handlers(answer: (request: PermissionRequest) => PermissionAnswer) {
  const events: AgentEvent[] = [];
  const asked: PermissionRequest[] = [];
  return {
    events,
    asked,
    onEvent: (event: AgentEvent) => events.push(event),
    onPermission: async (request: PermissionRequest) => {
      asked.push(request);
      return answer(request);
    },
  };
}

/** The text of the first prompt in a turn. */
function recordedPrompt(turn: string): string {
  const PromptRowSchema = z.object({
    msg: z.object({ params: z.object({ prompt: z.array(z.object({ text: z.string() })) }) }),
  });
  const line = readFileSync(path.join(fixtures, turn), "utf8").split("\n")[0]!;
  return PromptRowSchema.parse(JSON.parse(line)).msg.params.prompt[0]!.text;
}

const reply = (events: AgentEvent[]) =>
  events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join("");

describe("Claude Code, replayed in version 2", () => {
  const live = "claude-v2-turns-then-kill.jsonl";

  test("sets mode, model and effort after session/new, replies, and allows a command once", async () => {
    const answers = handlers((request) => claudeCodeAnswer(request, "allow-once") ?? "cancelled");
    const { driver } = await within(
      connectAgent(() => replay([live]), answers, clientInfo, claudeCodeV1Capabilities),
    );
    drivers.push(driver);
    expect(driver.protocolVersion).toBe(2);

    const session = await within(driver.newSession("/work/repo"));
    // A new session starts in the user's own Claude Code settings.
    expect(reportedClaudeCodeSettings(session.config)).toEqual({
      mode: "auto",
      model: "opus",
      effort: "medium",
    });
    const settings = { mode: claudeCodeStartMode, model: "haiku", effort: "low" };
    const config = await within(applyClaudeCodeSettings(driver, session.sessionId, settings));
    expect(reportedClaudeCodeSettings(config)).toEqual(settings);

    const first = await within(
      driver.prompt(session.sessionId, [
        { type: "text", text: "Reply with the single word: ready" },
      ]),
    );
    expect(first).toMatchObject({ outcome: "ended", stopReason: "end_turn" });
    expect(reply(answers.events)).toBe("ready");

    // The adapter is killed while the allowed command runs: the turn ends there.
    const second = driver.prompt(session.sessionId, [
      {
        type: "text",
        text: "Run ./slow-check.sh in the foreground and wait for it to finish. Then reply with its last line only.",
      },
    ]);
    // Awaited before the check: Bun doesn't read the agent's output while
    // `expect(promise).rejects` waits for a pending promise (see `testing.md`).
    const cut = await within(second).catch((error: unknown) => error);
    expect(cut).toMatchObject({ message: expect.stringContaining("closed before the turn ended") });
    expect(answers.asked.map((request) => request.options.map(({ id }) => id))).toEqual([
      ["allow-once", "allow-with-updates", "reject"],
    ]);
  });

  test("leaves out settings the chat doesn't choose", async () => {
    const answers = handlers(() => "cancelled");
    const { driver } = await within(
      connectAgent(() => replay([live]), answers, clientInfo, claudeCodeV1Capabilities),
    );
    drivers.push(driver);
    const session = await within(driver.newSession("/work/repo"));
    // The turn sets the model next: a chat without one sends the effort, which the replay
    // refuses.
    const applied = applyClaudeCodeSettings(driver, session.sessionId, {
      mode: claudeCodeStartMode,
      model: null,
      effort: "low",
    });
    const refused = await within(applied).catch((error: unknown) => error);
    expect(refused).toMatchObject({ message: expect.stringContaining("The replay expected") });
  });
});

describe("Claude Code, replayed in version 1", () => {
  const start = ["claude-v1-initialize.json", "claude-v1-session-new.json"];

  async function connect(
    turns: string[],
    answer: (request: PermissionRequest) => PermissionAnswer,
  ) {
    const agent = await replay([...start, ...turns]);
    const answers = handlers(answer);
    const driver = await within(
      connectV1(agent.messages, answers, clientInfo, claudeCodeV1Capabilities),
    );
    drivers.push(driver);
    const { sessionId } = await within(driver.newSession("/work/repo"));
    const prompt = (turn: string) =>
      within(driver.prompt(sessionId, [{ type: "text", text: recordedPrompt(turn) }]));
    return { answers, prompt };
  }

  test("answers an edit with allow-once, and a command with reject", async () => {
    const allowEdit = "claude-v1-permission-allow-edit.jsonl";
    const rejectCommand = "claude-v1-permission-reject-command.jsonl";
    let choice: "allow-once" | "deny" = "allow-once";
    const { answers, prompt } = await connect([allowEdit, rejectCommand], (request) => {
      return claudeCodeAnswer(request, choice) ?? "cancelled";
    });
    // Each turn's end carries its token counts, read into the driver's own names.
    expect(await prompt(allowEdit)).toEqual({
      outcome: "ended",
      stopReason: "end_turn",
      usage: { total: 135, input: 10, output: 5, thought: null, cachedRead: 100, cachedWrite: 20 },
      messageId: null,
    });
    choice = "deny";
    // Claude Code's turn goes on after a reject.
    expect(await prompt(rejectCommand)).toEqual({
      outcome: "ended",
      stopReason: "end_turn",
      usage: { total: 128, input: 12, output: 6, thought: null, cachedRead: 110, cachedWrite: 0 },
      messageId: null,
    });
    expect(answers.asked).toHaveLength(2);
  });

  test("reads the model plan mode moved to, and leaves the plan to the user", async () => {
    const planRejected = "claude-v1-plan-rejected.jsonl";
    let byRule: PermissionAnswer | null | undefined;
    const { answers, prompt } = await connect([planRejected], (request) => {
      byRule = claudeCodeAnswer(request, "allow-once");
      // The user's answer: "No, keep planning".
      return { optionId: "reject" };
    });
    expect(await prompt(planRejected)).toEqual({
      outcome: "ended",
      stopReason: "cancelled",
      usage: { total: 112, input: 8, output: 4, thought: null, cachedRead: 90, cachedWrite: 10 },
      messageId: null,
    });
    expect(byRule).toBeNull();
    const reported = answers.events.flatMap((event) =>
      event.type === "config" ? [reportedClaudeCodeSettings(event.config).model] : [],
    );
    expect(reported[0]).toBe("sonnet");
  });
});

/** An adapter as Chats installs it, with a value of its own already set. */
const adapter = {
  command: process.execPath,
  args: ["/state/agents/claude-code/0.119.2/node_modules/adapter/main.js", "--acp"],
  env: { FROM_ENTRY: "1", CLAUDE_CODE_EXECUTABLE: "/elsewhere/claude" },
};

describe("Claude Code's adapter, as installed", () => {
  test("configures the adapter to use the installed claude with thinking summaries and to-do tools", () => {
    const program = { path: "/usr/local/bin/claude", version: null };
    expect(
      claudeCodeCommand(program, adapter, { askForThinking: true, askForTodoTools: true }),
    ).toEqual({
      command: process.execPath,
      args: adapter.args,
      env: {
        FROM_ENTRY: "1",
        CLAUDE_CODE_EXECUTABLE: "/usr/local/bin/claude",
        CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
        CLAUDE_CODE_THINKING_DISPLAY: "summarized",
        CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
      },
    });
    // The user's own values then reach it from the environment, or from their settings.
    expect(
      claudeCodeCommand(program, adapter, { askForThinking: false, askForTodoTools: false }).env,
    ).toEqual({
      FROM_ENTRY: "1",
      CLAUDE_CODE_EXECUTABLE: "/usr/local/bin/claude",
      CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
    });
  });
});

describe("Claude Code's task tools", () => {
  test.each([
    ["for every folder", (home: string) => path.join(home, ".claude", "settings.json")],
    [
      "for the chat's folder",
      (_: string, chat: string) => path.join(chat, ".claude", "settings.json"),
    ],
  ])("stay as the user set them in their Claude Code settings, %s", async (_, file) => {
    const home = await mkdtemp(path.join(tmpdir(), "nido-claude-"));
    const chat = await mkdtemp(path.join(tmpdir(), "nido-claude-"));
    folders.push(home, chat);
    const program = { path: "/usr/local/bin/claude", version: null };
    const launch = async () => {
      const askForTodoTools = !(await userSetsClaudeVariable(claudeCodeTodoTools, chat, {}, home));
      return claudeCodeCommand(program, adapter, { askForThinking: false, askForTodoTools }).env;
    };
    expect(await launch()).toMatchObject({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" });

    const settings = file(home, chat);
    await mkdir(path.dirname(settings), { recursive: true });
    await writeFile(settings, JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" } }));
    // Omit the variable so Claude Code can read "0" from settings.
    expect(await launch()).not.toHaveProperty("CLAUDE_CODE_ENABLE_TODO_TOOLS");
  });
});

describe("the machine's claude", () => {
  async function folder() {
    const made = await mkdtemp(path.join(tmpdir(), "nido-claude-"));
    folders.push(made);
    return made;
  }

  async function fakeClaude(where: string, script: string) {
    await mkdir(where, { recursive: true });
    const program = path.join(where, "claude");
    await writeFile(program, `#!/bin/sh\n${script}\n`);
    await chmod(program, 0o755);
    return program;
  }

  test.skipIf(process.platform === "win32")("is found on the PATH, with its version", async () => {
    const bin = await folder();
    const program = await fakeClaude(bin, 'echo "2.1.327 (Claude Code)"');
    const found = findClaudeProgram({ PATH: bin }, await folder());
    expect(found).toBe(program);
    expect(await readClaudeProgram(program)).toEqual({ path: program, version: "2.1.327" });
  });

  test.skipIf(process.platform === "win32")(
    "is found where its installer puts it, when the PATH misses it",
    async () => {
      const home = await folder();
      const program = await fakeClaude(path.join(home, ".local", "bin"), "exit 1");
      expect(findClaudeProgram({ PATH: await folder() }, home)).toBe(program);
      // A claude that fails to answer has no known version.
      expect(await readClaudeProgram(program)).toEqual({ path: program, version: null });
    },
  );

  test("has no known version when its interpreter is missing", async () => {
    const program = path.join(await folder(), "claude");
    // The script is executable, but the system can't start it without its interpreter.
    await writeFile(program, "#!/no/such/interpreter\n");
    await chmod(program, 0o755);
    expect(await readClaudeProgram(program)).toEqual({ path: program, version: null });
  });

  test("is missing when it's in neither place", async () => {
    expect(findClaudeProgram({ PATH: await folder() }, await folder())).toBeNull();
  });
});
