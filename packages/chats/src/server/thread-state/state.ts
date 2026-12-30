import path from "node:path";
import type { ChatsThreadPlaces } from "@nido/core";
import { z } from "zod";
import {
  AgentChoiceSchema,
  AgentIdSchema,
  AttachmentSchema,
  ChatsLimits,
  KeySchema,
  PathSchema,
  SendMessageAnswerSchema,
  TurnIdSchema,
} from "../../contract";
import { inOrder, readJsonFile, readTextIfFile, writeTextFile, type WriteOptions } from "./files";

export const threadStateVersion = 1;

/** Keep this pattern in sync with `chatsStatePlaces`. */
const stateFiles = new Bun.Glob("nests/*/threads/*/state.json");

/** One agent's session in the chat. */
const AgentSessionSchema = z.strictObject({
  agent: AgentIdSchema,
  /** The agent's own ACP session ID. */
  sessionId: z.string().min(1).max(ChatsLimits.idChars),
  /** The ACP protocol version the session speaks. */
  protocolVersion: z.int().min(1),
  /** The last turn this agent has seen; null before its first. */
  syncedThrough: TurnIdSchema.nullable(),
});
export type AgentSessionState = z.infer<typeof AgentSessionSchema>;

/** A sent message whose turn hasn't started: it isn't in the transcript yet. */
const QueuedMessageSchema = z.strictObject({
  key: KeySchema,
  turnId: TurnIdSchema,
  text: z.string().max(ChatsLimits.textChars),
  /** Uploads to save in the Nest when the turn starts. Omitted when there are none. */
  files: z.array(AttachmentSchema).max(ChatsLimits.messageFiles).optional(),
  retryOf: TurnIdSchema.optional(),
});
export type StoredMessage = z.infer<typeof QueuedMessageSchema>;

/** How many sent messages' keys a chat keeps, so a retried send gets its first answer. */
export const sentKeys = ChatsLimits.windowItems;

/**
 * A chat's `state.json`: what this computer keeps to carry on the chat, outside the Nest. Later
 * changes add their own fields: additional folders, permission rules, the draft, pins, unread marks
 * and manual order.
 */
export const ThreadStateFileSchema = z.strictObject({
  version: z.literal(threadStateVersion),
  /** Each agent that took part, at most once. */
  sessions: z
    .array(AgentSessionSchema)
    .max(ChatsLimits.windowItems)
    .refine(
      (sessions) => new Set(sessions.map(({ agent }) => agent)).size === sessions.length,
      "An agent has more than one session.",
    ),
  /** The working folder's path on this computer. */
  folder: PathSchema,
  /** What the next message goes to. */
  next: AgentChoiceSchema,
  /** Approval belongs to the chat and survives session changes. */
  riskyModesAllowed: z.boolean().default(false),
  /** The answers to the last sent messages' keys, oldest first. */
  sent: z.array(SendMessageAnswerSchema).max(sentKeys).default([]),
  /** Sent messages waiting for their turn, in order. */
  queue: z.array(QueuedMessageSchema).max(sentKeys).default([]),
});
export type ThreadStateFile = z.infer<typeof ThreadStateFileSchema>;
/** A state to write. `sent` and `queue` can be left out when empty. */
export type NewThreadStateFile = z.input<typeof ThreadStateFileSchema>;

/** The chat's state, or null when it has none yet. */
export function readThreadState(places: ChatsThreadPlaces): Promise<ThreadStateFile | null> {
  return readJsonFile(places.state, ThreadStateFileSchema, threadStateVersion);
}

/**
 * Check every chat in every Nest for uploads that waiting messages may need.
 * Upload IDs are random, so a match protects the upload even if we can't parse the state file.
 */
export async function queuedUploads(
  stateFolder: string,
  uploads: readonly string[],
): Promise<ReadonlySet<string>> {
  const queued = new Set<string>();
  for await (const file of stateFiles.scan({ cwd: stateFolder, onlyFiles: true })) {
    const text = (await readTextIfFile(path.join(stateFolder, file))) ?? "";
    for (const id of uploads) if (text.includes(id)) queued.add(id);
  }
  return queued;
}

/** Replaces the chat's state. A state that doesn't match the schema is refused, not written. */
export function writeThreadState(
  places: ChatsThreadPlaces,
  state: NewThreadStateFile,
  options?: WriteOptions,
): Promise<void> {
  const checked = ThreadStateFileSchema.parse(state);
  return inOrder(places.state, () =>
    writeTextFile(places.state, `${JSON.stringify(checked, null, 2)}\n`, options),
  );
}
