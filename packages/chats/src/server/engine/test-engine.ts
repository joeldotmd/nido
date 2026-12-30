// `engine.integration.test.ts` kills this stand-in service mid-turn. The first JSON argument names
// a chat whose thread state is already saved. With `earlier`, read its transcript from the Nest.
// Send one message using `script` (default `stuck`). Print "replying" to stdout once
// `events.jsonl` contains reply text or, with `prompted`, once the agent saves the message in its
// session. Then wait to be killed.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces, writeTranscript } from "@nido/core";
import { z } from "zod";
import { fakeAgentCommand, readSavedSession } from "../../testing";
import { clientInfo } from "../acp/test-agents";
import { Uploads } from "../attachments/uploads";
import { openChatIndex } from "../index/open";
import { startAgentProcess } from "../process/agent-process";
import { readEvents } from "../thread-state/events";
import { readThreadState } from "../thread-state/state";
import { transcriptPath } from "../transcript/place";
import { readTranscript } from "../transcript/read";
import { ChatsEngine } from "./engine";

const ArgsSchema = z.object({
  nest: z.string(),
  nestId: z.string(),
  stateFolder: z.string(),
  head: z.object({
    id: z.string(),
    title: z.string(),
    folder: z.string(),
    createdAt: z.string(),
    archived: z.boolean(),
  }),
  script: z.enum(["stuck", "silent"]).default("stuck"),
  protocol: z
    .object({
      v1Only: z.boolean().optional(),
      sessions: z.object({ folder: z.string() }).optional(),
    })
    .default({}),
  prompted: z.boolean().default(false),
  earlier: z.boolean().default(false),
});
const { nest, nestId, stateFolder, head, script, protocol, prompted, earlier } = ArgsSchema.parse(
  JSON.parse(process.argv[2] ?? ""),
);

const places = chatsStatePlaces(stateFolder);
const { index } = await openChatIndex(places, nestId, async () => []);
const engine = new ChatsEngine({
  uploads: new Uploads(places.uploads),
  host: {
    stateFolder,
    addFile: () => Promise.reject(new Error("This engine saves no files.")),
    nestFolder: async () => nest,
    writeTranscript: (_nest, file, text) => writeTranscript(path.join(nest, file), text),
  },
  agent: () => ({
    name: "Claude Code",
    start: (cwd) =>
      startAgentProcess({ ...fakeAgentCommand(script, protocol), cwd, log: () => {} }),
    answers: { "allow-once": "allow-once", deny: "reject" },
    riskyModes: [],
  }),
  clientInfo,
  log: () => {},
});
const transcript = earlier
  ? readTranscript(await readFile(path.join(nest, transcriptPath(head.id, head.createdAt)), "utf8"))
  : { head, turns: [] };
const chat = await engine.open({ nestId, transcript, index });
await chat.send({ key: "take-your-time", text: "Take your time" });

const thread = places.thread(nestId, head.id);
const savedMessage = async () => {
  const sessionId = (await readThreadState(thread))?.sessions[0]?.sessionId;
  const folder = protocol.sessions?.folder;
  return sessionId && folder ? readSavedSession(folder, sessionId)?.messages.length : 0;
};
const replying = async () => (await readEvents(thread)).some((event) => event.type === "text");
while (!(await (prompted ? savedMessage() : replying()))) await Bun.sleep(20);
process.stdout.write("replying\n");
setInterval(() => {}, 60_000);
