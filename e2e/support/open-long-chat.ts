// `bun run long-chat` starts Nido with a fake agent in a temporary Home.
// Use --turns and --seed to change the chat. Ctrl+C stops the servers and deletes the Home.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chatsStateFolder } from "@nido/core";
import { nestSegment } from "@nido/core/addresses";
import { buildSampleHome } from "@nido/core/testing";
import { longChat, writeLongChat } from "../../packages/chats/src/testing/long-chat.js";
import { serverEnv, startFakeChats, startNido } from "./nido-servers.js";

const { values } = parseArgs({
  options: {
    turns: { type: "string", default: "3000" },
    seed: { type: "string", default: "1" },
  },
});
const turns = Number(values.turns);
const seed = Number(values.seed);
if (!Number.isInteger(turns) || turns < 1 || !Number.isInteger(seed)) {
  console.error(
    "Unable to make the chat: --turns takes a positive whole number, --seed a whole one.",
  );
  process.exit(1);
}

// Writing to a closed terminal can fail. Let cleanup finish anyway.
process.stdout.on("error", () => {});
const stopped = new Promise<void>((resolve) => {
  let stopping = false;
  // Keep listening so a second Ctrl+C can't interrupt cleanup.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (!stopping) console.log("Stopping servers and removing the temporary Home.");
      stopping = true;
      resolve();
    });
  }
});
const dir = await mkdtemp(join(tmpdir(), "nido-long-chat-"));
const cleanups = [() => rm(dir, { recursive: true, force: true })];
try {
  const { homePath, nests } = await buildSampleHome(join(dir, "home"), { variant: "full" });
  const nest = nests[0]!;
  const config = join(dir, "config");
  const stateFolder = chatsStateFolder(homePath, { env: await serverEnv(homePath, config) });
  if (stateFolder === null) throw new Error("No state folder for the Chats service.");
  const image = `/v1/nests/${nest.id}/raw?path=resources/samples/photo.png`;
  const chat = longChat({ turns, seed, image });
  await writeLongChat(chat, { id: nest.id, path: nest.path, stateFolder });

  cleanups.unshift(await startFakeChats(homePath, config));
  const nido = await startNido(homePath, config);
  cleanups.unshift(nido.stop);
  const address = `/n/${nestSegment(nest.displayName, nest.id)}/chats/${chat.transcript.head.id}`;
  console.log(`The long chat is at ${nido.webUrl}${address}\nPress Ctrl+C to stop.`);
  await stopped;
} finally {
  for (const cleanup of cleanups) await cleanup();
}
