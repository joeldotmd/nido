import { z } from "zod";
import {
  AgentChoiceSchema,
  AgentIdSchema,
  ConversationIdSchema,
  CountSchema,
  KeySchema,
  PathSchema,
  TimeSchema,
  TurnIdSchema,
} from "./basics";
import { AttachmentSchema } from "./attachments";
import { ChatsLimits } from "./limits";

/** The mark a chat shows in the list. `waiting` means the agent waits for the user. */
export const ThreadStateSchema = z.enum(["idle", "running", "waiting", "interrupted", "failed"]);
export type ThreadState = z.infer<typeof ThreadStateSchema>;

/**
 * The chat list and every thread event carry the head, so it includes only the first
 * 200 characters of each message. `cut` means there's more text in the queue.
 */
export const WaitingMessageSchema = z.strictObject({
  key: KeySchema,
  turnId: TurnIdSchema,
  text: z.string().max(ChatsLimits.waitingTextChars),
  cut: z.boolean(),
  /** Omitted when the message has none. */
  files: z
    .array(AttachmentSchema.pick({ name: true, kind: true, dimensions: true }))
    .max(ChatsLimits.messageFiles)
    .optional(),
});
export type WaitingMessage = z.infer<typeof WaitingMessageSchema>;

/** One chat's head: what the list and the chat's top bar show, without its timeline. */
export const ThreadHeadSchema = z.strictObject({
  id: ConversationIdSchema,
  title: z.string().min(1).max(ChatsLimits.titleChars),
  /**
   * The working folder, as the transcript's `folder:` holds it: the item address for a folder in a
   * Nest, else the path with `~` for the home folder.
   */
  folder: PathSchema,
  /**
   * Path to the chat transcript relative to the Nest root. Null before the first turn. The path
   * can be available before the file is written.
   */
  path: PathSchema.nullable(),
  createdAt: TimeSchema,
  lastActivityAt: TimeSchema,
  archived: z.boolean(),
  state: ThreadStateSchema,
  /** What the next message goes to. */
  next: AgentChoiceSchema,
  /** If true, clients can skip asking again about risky modes in this chat. */
  riskyModesAllowed: z.boolean(),
  /** Every agent that took part, in the order they joined. */
  agents: z.array(AgentIdSchema).max(ChatsLimits.windowItems),
  /** The worktree's branch, when the chat works in one. */
  branch: z.string().min(1).max(ChatsLimits.labelChars).nullable(),
  turns: CountSchema,
  /** Messages waiting for the agent, in queue order. Omitted when none are waiting. */
  waiting: z.array(WaitingMessageSchema).max(ChatsLimits.windowItems).optional(),
});
export type ThreadHead = z.infer<typeof ThreadHeadSchema>;
