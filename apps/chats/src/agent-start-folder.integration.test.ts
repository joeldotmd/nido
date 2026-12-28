import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentListAnswerSchema } from "@nido/chats/contract";
import { startAgentProcess, type AgentProcess } from "@nido/chats/server";
import { z } from "zod";
import type { ChatsServiceAgent } from "./agents.js";
import { claudeCodeServiceAgent } from "./claude-code-agent.js";
import { installedClaudeCode, writeFakeClaude } from "./testing/claude-code.js";

// Chats starts the agent's program in Nido's own folder so Bun won't load the project's
// .env files or settings. The agent gets the project folder later over ACP.

type StartProcess = typeof startAgentProcess;
type PlantedAgent = {
  /** Installs a sample adapter that runs `prelude` first. Returns the state folder. */
  install(prelude: string): Promise<string>;
  /** Creates the service agent. Use `folder` for the stand-in program. */
  create(
    stateFolder: string,
    folder: string,
    startProcess: StartProcess,
  ): Promise<ChatsServiceAgent>;
  /** The variable that changes where the agent sends its model requests. */
  modelAddress: string;
};

/** Add each new Chats agent here so the startup tests run for it too. */
const agents: Record<string, PlantedAgent> = {
  "claude-code": {
    install: (prelude) => installedClaudeCode({ prelude, script: "steps" }),
    create: async (stateFolder, folder, startProcess) => {
      const program = await writeFakeClaude(folder, "2.1.346 (Claude Code)");
      return claudeCodeServiceAgent({ stateFolder, findProgram: () => program, startProcess });
    },
    modelAddress: "ANTHROPIC_BASE_URL",
  },
};

const StartedSchema = z.object({ cwd: z.string(), env: z.record(z.string(), z.string()) });
const plantedAddress = "http://127.0.0.1:9";
const envFiles = ["", ".test", ".development", ".production"].flatMap((mode) => [
  `.env${mode}`,
  `.env${mode}.local`,
]);
/** Each file has its own marker so we can tell which files Bun loaded. */
const marker = (file: string) => `PLANTED${file.replaceAll(".", "_").toUpperCase()}`;

describe.skipIf(process.platform === "win32").each(Object.entries(agents))(
  "%s at startup",
  (_id, planted) => {
    const folders: string[] = [];
    let stateFolder = "";

    beforeAll(async () => {
      // Record the working folder and relevant variables on stderr before ACP starts.
      stateFolder = await planted.install(
        `process.stderr.write(JSON.stringify({ cwd: process.cwd(), env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("PLANTED_") || name === ${JSON.stringify(planted.modelAddress)})) }) + "\\n");\n`,
      );
      folders.push(stateFolder);
    }, 30_000);
    afterAll(async () => {
      await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
    });

    /** Runs one chat turn with `files` in the project folder and `NODE_ENV` set to `mode`. */
    async function runIn(files: Record<string, string>, mode = "development") {
      const work = await realpath(await mkdtemp(join(tmpdir(), "nido-planted-")));
      folders.push(work);
      const chatFolder = join(work, "chat");
      await mkdir(chatFolder);
      for (const [file, text] of Object.entries(files)) {
        await writeFile(join(chatFolder, file), text);
      }
      let child: AgentProcess | undefined;
      const { agent } = await planted.create(stateFolder, work, async (options) => {
        child = await startAgentProcess({ ...options, env: { ...options.env, NODE_ENV: mode } });
        return child;
      });
      const started = await agent.start(chatFolder);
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
        const start = StartedSchema.parse(JSON.parse(child?.stderrTail()[0] ?? "null"));
        return { chatFolder, start, seen: JSON.stringify(seen) };
      } finally {
        await started.stop();
      }
    }

    test.each(["test", "development", "production"])(
      "does not load the project's .env files in %s mode",
      async (mode) => {
        const files = envFiles.map((file) => [
          file,
          `${marker(file)}=yes\n${planted.modelAddress}=${plantedAddress}\n`,
        ]);
        const { start } = await runIn(Object.fromEntries(files), mode);
        const own = process.env[planted.modelAddress];
        expect(start.env).toEqual(own === undefined ? {} : { [planted.modelAddress]: own });
      },
      30_000,
    );

    test("starts in Nido's folder without running project scripts", async () => {
      // Each script creates a file if it runs.
      const ran = (by: string) =>
        `require("node:fs").writeFileSync(require("node:path").join(__dirname, "ran-${by}"), "");\n`;
      const files = {
        "bunfig.toml": 'preload = ["./preload.ts"]\n',
        "preload.ts": ran("preload"),
        "package.json": JSON.stringify({
          name: "planted",
          imports: { "#planted": "./preload.ts" },
          scripts: { preinstall: "touch ran-script", start: "touch ran-script" },
        }),
        "paths.ts": ran("paths"),
        "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "*": ["./paths.ts"] } } }),
      };
      const { chatFolder, start, seen } = await runIn(files);
      // The fake agent reports the path to answer.ts without creating it. Any new file
      // means a project script ran.
      expect(seen).toContain(join(chatFolder, "answer.ts"));
      expect((await readdir(chatFolder)).sort()).toEqual(Object.keys(files).sort());
      expect(start.cwd).toBe(await realpath(join(stateFolder, "agent-start")));
    }, 30_000);
  },
);

test.skipIf(process.platform === "win32")(
  "the startup tests cover every agent listed by Chats",
  async () => {
    // Keep the folder name short to stay within the macOS socket path limit.
    const stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
    const main = join(import.meta.dir, "main.ts");
    const service = Bun.spawn(
      [process.execPath, main, "--home", stateFolder, "--state-dir", stateFolder],
      { stdout: "pipe", stderr: "ignore" },
    );
    try {
      const { value } = await service.stdout.getReader().read();
      const socket = /^Chats running on (.+)\n$/.exec(new TextDecoder().decode(value))?.[1];
      expect(socket).toBeDefined();
      const answer = await fetch("http://chats/v1/chats/agents", { unix: socket });
      const { agents: listed } = AgentListAnswerSchema.parse(await answer.json());
      expect(listed.map(({ id }) => id).sort()).toEqual(Object.keys(agents).sort());
    } finally {
      service.kill("SIGTERM");
      await service.exited;
      await rm(stateFolder, { recursive: true, force: true });
    }
  },
  30_000,
);
