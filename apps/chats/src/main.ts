#!/usr/bin/env bun
// Starts the Chats service by hand: `bun run dev:chats [--home <path>] [--state-dir <path>]`.
import { chatsStateFolder, requireHomePath } from "@nido/core";
import { claudeCodeServiceAgent } from "./claude-code-agent.js";
import { startChatsService } from "./service.js";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const homePath = option("--home") ?? (await requireHomePath({ env: process.env }));
  const stateFolder = option("--state-dir") ?? chatsStateFolder(homePath);
  if (!stateFolder) throw new Error("Unable to start Chats: this computer has no state folder.");

  const service = await startChatsService({
    homePath,
    stateFolder,
    agents: [claudeCodeServiceAgent({ stateFolder })],
  });
  console.log(`Chats running on ${service.socket}`);
  const stop = () => {
    service.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
