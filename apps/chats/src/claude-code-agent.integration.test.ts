import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentStartError,
  claudeCodeOptions,
  claudeCodeThinkingDisplay,
  claudeCodeTodoTools,
  type AgentProcessOptions,
} from "@nido/chats/server";
import { claudeCodeServiceAgent } from "./claude-code-agent.js";
import { installedClaudeCode, writeFakeClaude } from "./testing/claude-code.js";

const folders: string[] = [];
// A state folder with no adapter installed.
const noState = join(tmpdir(), "nido-no-chats-state");

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** A `claude` that answers `--version` with `answer`, removed after the test. */
async function fakeClaude(answer: string, code = 0): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nido-claude-"));
  folders.push(folder);
  return writeFakeClaude(folder, answer, code);
}

describe("Claude Code in the agents list", () => {
  test("is not installed without a claude", async () => {
    const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => null });
    expect(await agent.summary()).toEqual({
      id: "claude-code",
      name: "Claude Agent",
      shortName: "Claude",
      programName: "Claude Code",
      version: null,
      status: "not-installed",
    });
  });

  test.skipIf(process.platform === "win32")("is ready with a checked claude", async () => {
    const program = await fakeClaude("2.1.346 (Claude Code)");
    const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => program });
    expect(await agent.summary()).toEqual({
      id: "claude-code",
      name: "Claude Agent",
      shortName: "Claude",
      programName: "Claude Code",
      version: "2.1.346",
      status: "ready",
    });
  });

  test.skipIf(process.platform === "win32")("is too old with an older claude", async () => {
    const program = await fakeClaude("2.1.300 (Claude Code)");
    const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => program });
    expect(await agent.summary()).toMatchObject({ version: "2.1.300", status: "too-old" });
  });

  test.skipIf(process.platform === "win32")(
    "is ready with no version when claude can't tell it",
    async () => {
      const program = await fakeClaude("", 1);
      const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => program });
      expect(await agent.summary()).toMatchObject({ version: null, status: "ready" });
    },
  );
});

describe("Claude Code's start", () => {
  test("says claude isn't installed when there's none", async () => {
    const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => null });
    const started = agent.agent.start(tmpdir());
    await expect(started).rejects.toBeInstanceOf(AgentStartError);
    await expect(started).rejects.toThrow("`claude` isn't installed.");
  });

  test.skipIf(process.platform === "win32")(
    "doesn't start without an adapter Chats installed",
    async () => {
      const program = await fakeClaude("2.1.346 (Claude Code)");
      const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => program });
      const started = agent.agent.start(tmpdir());
      await expect(started).rejects.toBeInstanceOf(AgentStartError);
      await expect(started).rejects.toThrow("Claude Agent isn't installed.");
    },
  );

  test.skipIf(process.platform === "win32")(
    "starts without restarting Chats once claude and its adapter are installed",
    async () => {
      const stateFolder = await installedClaudeCode();
      folders.push(stateFolder);
      const adapters = join(stateFolder, "agents", "agents.json");
      const aside = `${adapters}.aside`;
      await rename(adapters, aside);
      let program: string | null = null;
      const { agent } = claudeCodeServiceAgent({ stateFolder, findProgram: () => program });
      await expect(agent.start(tmpdir())).rejects.toThrow("`claude` isn't installed.");
      program = await fakeClaude("2.1.346 (Claude Code)");
      await expect(agent.start(tmpdir())).rejects.toThrow("Sample Agent isn't installed.");
      await rename(aside, adapters);
      const started = await agent.start(tmpdir());
      await started.stop();
    },
    30_000,
  );

  test.skipIf(process.platform === "win32")(
    "starts offline from the copies it saved",
    async () => {
      const stateFolder = await installedClaudeCode();
      folders.push(stateFolder);
      const program = await fakeClaude("2.1.346 (Claude Code)");

      // The registry and npm are gone, so a start that asked either would fail: the saved
      // registry copy and the installed adapter are all it needs.
      const agent = claudeCodeServiceAgent({ stateFolder, findProgram: () => program });
      const started = await agent.agent.start(tmpdir());
      // Named as the saved registry copy names it, in the chat and in the list.
      expect(agent.agent.name).toBe("Sample Agent");
      expect((await agent.summary()).name).toBe("Sample Agent");
      try {
        const writer = started.messages.writable.getWriter();
        await writer.write({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: 1, clientCapabilities: {} },
        });
        const { value } = await started.messages.readable.getReader().read();
        expect(value).toMatchObject({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } });
      } finally {
        await started.stop();
      }
    },
    30_000,
  );

  test("starts a chat with no mode of its own in Manual", () => {
    expect(claudeCodeServiceAgent({ stateFolder: noState }).agent.startMode).toBe("default");
  });

  test("answers with Claude Code's own option IDs", () => {
    const { answers } = claudeCodeServiceAgent({ stateFolder: noState }).agent;
    expect(claudeCodeOptions[answers["allow-once"]]).toBe("allow-once");
    expect(claudeCodeOptions[answers.deny]).toBe("deny");
  });
});

describe.each([
  { what: "thinking display", variable: claudeCodeThinkingDisplay, asked: "summarized" },
  { what: "task tools", variable: claudeCodeTodoTools, asked: "1" },
])("Claude Code's $what at launch", ({ variable, asked }) => {
  let stateFolder = noState;
  beforeAll(async () => {
    stateFolder = await installedClaudeCode();
  }, 30_000);
  afterAll(async () => {
    await rm(stateFolder, { recursive: true, force: true });
  });

  /** A new empty folder, removed after the test. */
  async function emptyFolder(): Promise<string> {
    const folder = await mkdtemp(join(tmpdir(), "nido-start-"));
    folders.push(folder);
    return folder;
  }

  /** Writes `{ env: { <variable>: "0" } }` to `file` under `folder`. */
  async function writeUserSetting(folder: string, file: string): Promise<void> {
    await mkdir(join(folder, ".claude"), { recursive: true });
    await writeFile(join(folder, ".claude", file), JSON.stringify({ env: { [variable]: "0" } }));
  }

  /** Starts Claude Code in `cwd` and returns the environment Chats adds to its launch. */
  async function launchEnv({
    env = {},
    home,
    cwd,
  }: {
    env?: NodeJS.ProcessEnv;
    home: string;
    cwd: string;
  }): Promise<Readonly<Record<string, string>> | undefined> {
    const program = await fakeClaude("2.1.346 (Claude Code)");
    const launched: AgentProcessOptions[] = [];
    const agent = claudeCodeServiceAgent({
      stateFolder,
      findProgram: () => program,
      env,
      home,
      startProcess: async (options) => {
        launched.push(options);
        throw new Error("not started in a test");
      },
    });
    await expect(agent.agent.start(cwd)).rejects.toThrow("not started in a test");
    expect(launched).toHaveLength(1);
    return launched[0]?.env;
  }

  test.skipIf(process.platform === "win32")("sets the default when unset", async () => {
    const env = await launchEnv({ home: await emptyFolder(), cwd: await emptyFolder() });
    expect(env?.[variable]).toBe(asked);
  });

  test.skipIf(process.platform === "win32")(
    "respects the user's value in the environment",
    async () => {
      const env = await launchEnv({
        env: { [variable]: "0" },
        home: await emptyFolder(),
        cwd: await emptyFolder(),
      });
      expect(env).not.toHaveProperty(variable);
    },
  );

  test.skipIf(process.platform === "win32")(
    "respects the user's value in their Claude Code settings",
    async () => {
      const home = await emptyFolder();
      await writeUserSetting(home, "settings.json");
      const env = await launchEnv({ home, cwd: await emptyFolder() });
      expect(env).not.toHaveProperty(variable);
    },
  );

  test.skipIf(process.platform === "win32")(
    "respects the user's value in the chat folder's settings",
    async () => {
      const cwd = await emptyFolder();
      await writeUserSetting(cwd, "settings.local.json");
      const env = await launchEnv({ home: await emptyFolder(), cwd });
      expect(env).not.toHaveProperty(variable);
    },
  );
});
