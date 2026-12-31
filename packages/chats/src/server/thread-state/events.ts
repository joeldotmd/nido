import { rm, stat } from "node:fs/promises";
import type { ChatsThreadPlaces } from "@nido/core";
import { z } from "zod";
import { ChatsEventSchema, type ChatsEvent } from "../../contract";
import { inOrder, jsonLines, readJsonLines, writeTextFile, type WriteOptions } from "./files";

export const eventsVersion = 1;

const ThreadEventSchema = z.looseObject({ type: z.literal("thread"), head: z.looseObject({}) });

/**
 * Older thread events may lack a transcript path or a record of consent to risky modes.
 * As in `state.json`, missing consent means Chats must ask again.
 */
function withNewerFields(event: unknown): unknown {
  const { data } = ThreadEventSchema.safeParse(event);
  if (!data) return event;
  return { ...data, head: { path: null, riskyModesAllowed: false, ...data.head } };
}

/**
 * One line of `events.jsonl`: a live event of the running turn. A browser that reconnects, or the
 * engine after a crash, reads them back. The Nest's monitor never sees this file.
 */
const EventLineSchema = z.strictObject({
  version: z.literal(eventsVersion),
  event: z.preprocess(withNewerFields, ChatsEventSchema),
});

/** The running turn's events, in the order they were added. */
export async function readEvents(places: ChatsThreadPlaces): Promise<ChatsEvent[]> {
  const lines = await readJsonLines(places.events, EventLineSchema, eventsVersion);
  return lines.map(({ event }) => event);
}

/** Returns the events file's modification time, or null if it's unavailable. */
export async function eventsSavedAt(places: ChatsThreadPlaces): Promise<Date | null> {
  return (await stat(places.events).catch(() => null))?.mtime ?? null;
}

/** Adds `events` after the saved ones. Events that don't match the contract are refused. */
export function appendEvents(
  places: ChatsThreadPlaces,
  events: readonly ChatsEvent[],
  options?: WriteOptions,
): Promise<void> {
  const added = events.map((event) => ({
    version: eventsVersion,
    event: ChatsEventSchema.parse(event),
  }));
  return inOrder(places.events, async () => {
    const saved = await readEvents(places);
    const lines = [...saved.map((event) => ({ version: eventsVersion, event })), ...added];
    await writeTextFile(places.events, jsonLines(lines), options);
  });
}

/** Forgets the events once their turn has ended and the transcript holds it. */
export function clearEvents(places: ChatsThreadPlaces): Promise<void> {
  return inOrder(places.events, () => rm(places.events, { force: true }));
}
