import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAdapter } from "@nido/chats/server";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
} from "@nido/chats/testing";

/** Creates a stand-in for `claude --version` that prints `answer` and exits with `code`. */
export async function writeFakeClaude(folder: string, answer: string, code = 0): Promise<string> {
  const program = join(folder, "claude");
  await writeFile(program, `#!/bin/sh\necho "${answer}"\nexit ${code}\n`);
  await chmod(program, 0o755);
  return program;
}

/**
 * Installs a sample Claude Code adapter in a new state folder and stops the test servers
 * before returning the folder path. The caller removes the folder.
 */
export async function installedClaudeCode({
  prelude = "",
  script = "reply",
} = {}): Promise<string> {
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
    if (!installed.ok)
      throw new Error(`The sample adapter didn't install: ${installed.failure.kind}.`);
  } finally {
    await servers.stop();
  }
  return stateFolder;
}
