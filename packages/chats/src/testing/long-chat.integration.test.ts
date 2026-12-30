import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { timelineWindow, windowTurns } from "../server/threads/timeline-window";
import { readThreadState } from "../server/thread-state/state";
import { readSteps, saveStep, StepsFile } from "../server/thread-state/steps";
import { transcriptPath } from "../server/transcript/place";
import {
  readTranscript,
  readTranscriptEnd,
  readTranscriptInPieces,
} from "../server/transcript/read";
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
    expect(await readTranscriptInPieces(text)).toEqual(chat.transcript);
    const windowsLineEnds = text.replaceAll("\n", "\r\n");
    expect(readTranscript(windowsLineEnds)).toEqual(chat.transcript);
    for (const each of [text, windowsLineEnds]) {
      const end = readTranscriptEnd(each, 50);
      expect(end.head).toEqual(chat.transcript.head);
      expect(end.turns).toEqual(chat.transcript.turns.slice(-end.turns.length));
      expect(end.turns.length).toBeLessThan(200);
      const rows = end.turns.slice(1).flatMap((turn) => turn.rows);
      expect(rows.length).toBeGreaterThanOrEqual(50);
    }
    expect(readTranscriptEnd(text, 1e6)).toEqual(chat.transcript);
    expect(steps).toEqual(chat.steps);
    expect((await readThreadState(places))?.next.agent).toBe("fake");

    const { items } = timelineWindow({ transcript, events: [], seq: 0 }, steps, { limit: 1e6 });
    const stepRows = items.filter(({ kind }) => kind === "step").map((item) => item.id);
    const details = steps.filter(({ title }) => title !== "Thinking").map((step) => step.id);
    expect(stepRows.toReversed()).toEqual(details);

    // Both windows should match the results from reading all steps.
    const moment = { transcript, events: [], seq: 0 };
    const file = new StepsFile(places);
    const windowOf = async (before?: string) => {
      const query = { limit: 50, ...(before === undefined ? {} : { before }) };
      const turns = new Set(windowTurns(moment, query).turns.map(({ record }) => record.id));
      const read = await file.read(turns);
      expect(read.length).toBeLessThan(steps.length);
      const window = timelineWindow(moment, read, query);
      expect(window).toEqual(timelineWindow(moment, steps, query));
      return window;
    };
    const newest = await windowOf();
    await windowOf(newest.items.at(-1)?.id);

    // Saving steps again in reverse order should leave steps and thoughts in place.
    const last = transcript.turns.at(-1)?.record.id;
    const again = steps.filter(({ turnId }) => turnId === last);
    expect(again.length).toBeGreaterThan(0);
    for (const { responseCut: _, ...step } of again.toReversed()) await saveStep(places, step);
    expect((await windowOf()).items).toEqual(newest.items);
    expect(await readSteps(places)).toEqual(steps);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
