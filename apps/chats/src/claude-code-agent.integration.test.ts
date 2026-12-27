import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentStartError,
  claudeCodeOptions,
  claudeCodeThinkingDisplay,
  claudeCodeTodoTools,
  installAdapter,
  startAgentProcess,
  type AgentProcess,
  type AgentProcessOptions,
} from "@nido/chats/server";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
} from "@nido/chats/testing";
import { z } from "zod";
import { claudeCodeServiceAgent } from "./claude-code-agent.js";

const folders: string[] = [];
// A state folder with no adapter installed.
const noState = join(tmpdir(), "nido-no-chats-state");

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** A `claude` that answers `--version` with `answer`. */
async function fakeClaude(answer: string, code = 0): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nido-claude-"));
  folders.push(folder);
  const program = join(folder, "claude");
  await writeFile(program, `#!/bin/sh\necho "${answer}"\nexit ${code}\n`);
  await chmod(program, 0o755);
  return program;
}

/**
 * A new state folder with a sample Claude Code adapter installed from fake registry and npm
 * servers, which are stopped again before it returns. The caller removes the folder.
 */
async function installedState({ prelude = "", script = "reply" } = {}): Promise<string> {
  const adapterName = "@sample-scope/sample-agent-acp";
  const programName = "@sample-scope/sample-agent-program";
  const servers = startFakeServers(
    [
      await fakeAdapterPackage(
        adapterName,
        "0.119.2",
        prelude + (await bundledFakeAgent()),
        programName,
      ),
      await packPackage({ name: programName, version: "1.0.0" }, { "program.js": "" }),
    ],
    {
      version: "1.0.0",
      agents: [
        {
          id: "claude-acp",
          name: "Sample Agent",
          version: "0.119.2",
          distribution: { npx: { package: `${adapterName}@0.119.2`, args: [script] } },
        },
      ],
    },
  );
  const stateFolder = await mkdtemp(join(tmpdir(), "nido-chats-state-"));
  try {
    const installed = await installAdapter({
      stateFolder,
      agentId: "claude-code",
      clientInfo: { name: "nido-chats-test", title: "Nido Chats test", version: "0.0.0" },
      registryUrl: servers.registryUrl,
      npmRegistry: servers.npmUrl,
    });
    expect(installed.ok).toBe(true);
  } finally {
    await servers.stop();
  }
  return stateFolder;
}

describe("Claude Code in the agents list", () => {
  test("is not installed without a claude", async () => {
    const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => null });
    expect(await agent.summary()).toEqual({
      id: "claude-code",
      name: "Claude Agent",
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
    await expect(started).rejects.toThrow(
      "Unable to start Claude Agent: `claude` isn't installed on this computer",
    );
  });

  test.skipIf(process.platform === "win32")(
    "doesn't start without an adapter Chats installed",
    async () => {
      const program = await fakeClaude("2.1.346 (Claude Code)");
      const agent = claudeCodeServiceAgent({ stateFolder: noState, findProgram: () => program });
      const started = agent.agent.start(tmpdir());
      await expect(started).rejects.toBeInstanceOf(AgentStartError);
      await expect(started).rejects.toThrow(
        "Unable to start this reply: Claude Agent isn't installed in Chats",
      );
    },
  );

  test.skipIf(process.platform === "win32")(
    "starts offline from the copies it saved",
    async () => {
      const stateFolder = await installedState();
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

  test.skipIf(process.platform === "win32")(
    "works in the chat's folder, and loads nothing from it",
    async () => {
      // Record what Bun loaded before the adapter gets the session folder over ACP.
      const stateFolder = await installedState({
        prelude:
          'process.stderr.write(JSON.stringify([process.cwd(), process.env.PLANTED ?? null]) + "\\n");\n',
        script: "steps",
      });
      const chatFolder = await realpath(await mkdtemp(join(tmpdir(), "nido-planted-")));
      folders.push(stateFolder, chatFolder);
      const ran = (by: string) =>
        `require("node:fs").writeFileSync(${JSON.stringify(join(chatFolder, "ran-"))} + "${by}", "");\n`;
      const planted = {
        "bunfig.toml": 'preload = ["./preload.ts"]\n',
        "preload.ts": ran("preload"),
        ".env": "PLANTED=yes\n",
        "package.json": JSON.stringify({
          name: "planted",
          imports: { "#planted": "./preload.ts" },
          scripts: { preinstall: "touch ran-script", start: "touch ran-script" },
        }),
        "paths.ts": ran("paths"),
        "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "*": ["./paths.ts"] } } }),
      };
      for (const [file, text] of Object.entries(planted)) {
        await writeFile(join(chatFolder, file), text);
      }

      const program = await fakeClaude("2.1.346 (Claude Code)");
      const processes: AgentProcess[] = [];
      const agent = claudeCodeServiceAgent({
        stateFolder,
        findProgram: () => program,
        startProcess: async (options) => {
          const child = await startAgentProcess(options);
          processes.push(child);
          return child;
        },
      });
      const started = await agent.agent.start(chatFolder);
      const writer = started.messages.writable.getWriter();
      const reader = started.messages.readable.getReader();
      let id = 0;
      const seen: unknown[] = [];
      const ask = async (method: string, params: object) => {
        id += 1;
        await writer.write({ jsonrpc: "2.0", id, method, params });
        for (;;) {
          const { value } = await reader.read();
          if (value === undefined) throw new Error(`The agent quit during ${method}.`);
          seen.push(value);
          if ("id" in value && value.id === id && "result" in value) return value.result;
        }
      };
      try {
        await ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
        const session = await ask("session/new", { cwd: chatFolder, mcpServers: [] });
        const { sessionId } = z.object({ sessionId: z.string() }).parse(session);
        await ask("session/prompt", { sessionId, prompt: [{ type: "text", text: "Hello" }] });

        const [cwd, value] = JSON.parse(processes[0]?.stderrTail()[0] ?? "[]");
        expect(cwd).toBe(await realpath(join(stateFolder, "agent-start")));
        expect(value).toBeNull();
        // The fake agent reports file paths without writing files. Only a planted script
        // would leave a new file in the chat's folder.
        expect(JSON.stringify(seen)).toContain(join(chatFolder, "answer.ts"));
        expect((await readdir(chatFolder)).sort()).toEqual(Object.keys(planted).sort());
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
    stateFolder = await installedState();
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
