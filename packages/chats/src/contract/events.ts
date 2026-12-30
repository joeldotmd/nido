import { z } from "zod";
import { ConversationIdSchema, ItemIdSchema, KeySchema } from "./basics";
import { ChatsLimits } from "./limits";
import { ThreadHeadSchema } from "./thread";
import { PendingRequestSchema, RequestAnswerSchema, TimelineItemSchema } from "./timeline";
import { TurnRecordSchema } from "./turn";

/**
 * Every event carries its chat and a number that counts up from 1 in that chat. The browser
 * reconnects with the last number it saw per chat and gets what it missed.
 */
const eventBase = {
  thread: ConversationIdSchema,
  seq: z.int().min(1),
};

export const ChatsEventSchema = z.discriminatedUnion("type", [
  /** The chat's head changed: title, state, next agent. The list follows these. */
  z.strictObject({ ...eventBase, type: z.literal("thread"), head: ThreadHeadSchema }),
  /** A turn started or its record changed. */
  z.strictObject({ ...eventBase, type: z.literal("turn"), turn: TurnRecordSchema }),
  /** A timeline item was added or replaced, matched by its ID. */
  z.strictObject({ ...eventBase, type: z.literal("item"), item: TimelineItemSchema }),
  /** More text for a reply-text or thinking item already sent. */
  z.strictObject({
    ...eventBase,
    type: z.literal("text"),
    itemId: ItemIdSchema,
    append: z.string().min(1).max(ChatsLimits.textPieceChars),
  }),
  /** The agent asks, and the turn waits in the dock. */
  z.strictObject({ ...eventBase, type: z.literal("request"), request: PendingRequestSchema }),
  /** The request left the dock: answered, or cancelled when the turn stopped. */
  z.strictObject({
    ...eventBase,
    type: z.literal("request-closed"),
    requestId: KeySchema,
    answer: z.union([RequestAnswerSchema, z.literal("cancelled")]),
  }),
  /** The events after the browser's number are gone: load the chat's timeline again. */
  z.strictObject({ ...eventBase, type: z.literal("resync") }),
]);
export type ChatsEvent = z.infer<typeof ChatsEventSchema>;
export type ChatsEventType = ChatsEvent["type"];

const LastSeenSchema = z
  .string()
  .regex(/^CONV-[0-9a-f]{24}:\d{1,15}$/)
  .transform((pair) => {
    const [thread = "", seq = "0"] = pair.split(":");
    return [thread, Number(seq)] as const;
  });

// A repeated chat would be followed twice, so every event would reach the stream twice.
const isDistinct = (ids: string[]) => new Set(ids).size === ids.length;

/**
 * Example query for `GET events` with the optional `start` omitted:
 * `threads=CONV-…,CONV-…&after=CONV-…:12,CONV-…:4`. A chat missing from `after` starts at the
 * beginning of its running turn. Event numbers restart at 1 when Chats restarts. If `start` differs
 * from the current service ID, Chats sends `resync` for each chat listed in `after`.
 */
export const ChatsEventsQuerySchema = z
  .strictObject({
    threads: z
      .string()
      .transform((list) => list.split(","))
      .pipe(z.array(ConversationIdSchema).min(1).max(ChatsLimits.streamThreads))
      .refine(isDistinct, "A chat is named more than once."),
    after: z
      .string()
      .optional()
      .transform((list) => (list ? list.split(",") : []))
      .pipe(z.array(LastSeenSchema).max(ChatsLimits.streamThreads))
      .refine(
        (pairs) => isDistinct(pairs.map(([thread]) => thread)),
        "A chat is named more than once.",
      )
      .transform((pairs) => Object.fromEntries(pairs)),
    start: z.uuid().optional(),
  })
  .refine(({ threads, after }) => Object.keys(after).every((id) => threads.includes(id)), {
    message: "Every chat in `after` must be in `threads`.",
    path: ["after"],
  });
export type ChatsEventsQuery = z.output<typeof ChatsEventsQuerySchema>;
