import { resolve } from "node:path";
import { chatsServicePlaces, chatsStatePlaces } from "@nido/core";

// The Chats service with the fake agent, as its own process, as the daemon runs it.
const FAKE_SERVICE = resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "chats",
  "src",
  "testing",
  "fake-agent-service.ts",
);

export type FakeChatsService = { socket: string; stop(): Promise<void> };

export type FakeChatsServiceOptions = {
  /** Added to the service's environment, and so its agent's. */
  env?: Record<string, string>;
  /** Where its stepped clock starts, so its times are the same on every run. */
  clock?: string;
  /** The ACP Registry and npm its `claude-code` adapter installs from. Without, it has no such agent. */
  installFrom?: { registryUrl: string; npmUrl: string };
};

/**
 * Starts the Chats service with the fake agent for the Home at `homePath`, keeping its state in
 * `stateFolder`, and waits until it answers.
 */
export async function startFakeChatsService(
  homePath: string,
  stateFolder: string,
  { env = {}, clock, installFrom }: FakeChatsServiceOptions = {},
): Promise<FakeChatsService> {
  const flags = [
    ...(clock ? [`--clock=${clock}`] : []),
    ...(installFrom ? [`--install-from=${installFrom.registryUrl},${installFrom.npmUrl}`] : []),
  ];
  const child = Bun.spawn([process.execPath, FAKE_SERVICE, homePath, stateFolder, ...flags], {
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = child.stdout.getReader();
  let said = "";
  while (!said.includes("ready")) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error("The Chats service stopped before it was ready.");
    said += new TextDecoder().decode(chunk.value);
  }
  reader.releaseLock();
  return {
    socket: chatsServicePlaces(chatsStatePlaces(stateFolder).service).socket,
    async stop() {
      child.kill("SIGTERM");
      await child.exited;
    },
  };
}
