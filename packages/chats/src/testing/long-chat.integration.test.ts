import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { timelineWindow } from "../server/threads/timeline-window";
import { readThreadState } from "../server/thread-state/state";
import { readSteps } from "../server/thread-state/steps";
import { transcriptPath } from "../server/transcript/place";
import { readTranscript } from "../server/transcript/read";
import { longChat, writeLongChat } from "./long-chat";

const image = "/v1/nests/nest-1/raw?path=photo.png";

test("the chat written into a Nest reads back whole, every step with its details", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "nido-long-chat-"));
  try {
    const chat = longChat({ turns: 200, image });
    const { id, createdAt } = chat.transcript.head;
    const nest = { id: "nest-1", path: path.join(folder, "nest"), stateFolder: folder };
    await writeLongChat(chat, nest);

    const text = await readFile(path.join(nest.path, transcriptPath(id, createdAt)), "utf8");
    const places = chatsStatePlaces(folder).thread(nest.id, id);
    const transcript = readTranscript(text);
    const steps = await readSteps(places);
    expect(transcript).toEqual(chat.transcript);
    expect(steps).toEqual(chat.steps);
    expect((await readThreadState(places))?.next.agent).toBe("fake");

    const { items } = timelineWindow({ transcript, events: [], seq: 0 }, steps, { limit: 1e6 });
    const stepRows = items.filter(({ kind }) => kind === "step").map((item) => item.id);
    const details = steps.filter(({ title }) => title !== "Thinking").map((step) => step.id);
    expect(stepRows.toReversed()).toEqual(details);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
