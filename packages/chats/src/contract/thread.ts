import { z } from "zod";
import {
  AgentChoiceSchema,
  AgentIdSchema,
  ConversationIdSchema,
  CountSchema,
  PathSchema,
  TimeSchema,
} from "./basics";
import { ChatsLimits } from "./limits";

/** The mark a chat shows in the list. `waiting` means the agent waits for the user. */
export const ThreadStateSchema = z.enum(["idle", "running", "waiting", "interrupted", "failed"]);
export type ThreadState = z.infer<typeof ThreadStateSchema>;

/** One chat's head: what the list and the chat's top bar show, without its timeline. */
export const ThreadHeadSchema = z.strictObject({
  id: ConversationIdSchema,
  title: z.string().min(1).max(ChatsLimits.titleChars),
  /**
   * The working folder, as the transcript's `folder:` holds it: the item address for a folder in a
   * Nest, else the path with `~` for the home folder.
   */
  folder: PathSchema,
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
});
export type ThreadHead = z.infer<typeof ThreadHeadSchema>;
