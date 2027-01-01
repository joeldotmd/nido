import { z } from "zod";
import {
  AgentIdSchema,
  CountSchema,
  FileChangesSchema,
  LabelSchema,
  PathSchema,
  TimeSchema,
  TurnIdSchema,
} from "./basics";
import { ChatsLimits } from "./limits";

/**
 * - `running`: the agent is working.
 * - `waiting`: the turn waits for the user, in the dock.
 * - `interrupted`: Chats or the agent stopped mid-turn; what arrived is kept.
 * - `refused`: the agent refused the prompt.
 * - `limit`: a usage limit stopped the turn.
 */
export const TurnStatusSchema = z.enum([
  "running",
  "waiting",
  "finished",
  "stopped",
  "interrupted",
  "failed",
  "refused",
  "limit",
]);
export type TurnStatus = z.infer<typeof TurnStatusSchema>;

/** What cut off an `interrupted` turn: Chats or its server restarted, or the agent's program quit. */
export const InterruptionSchema = z.enum(["server-restarted", "agent-stopped"]);
export type Interruption = z.infer<typeof InterruptionSchema>;

/** A commit in the hidden checkpoint database: SHA-1 or SHA-256. */
const CommitIdSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

/**
 * One message and its reply. The transcript's markers carry it, and the index mirrors all of
 * it but `interruption`; the checkpoints and `agentFiles` live in thread state only.
 */
export const TurnRecordSchema = z.strictObject({
  id: TurnIdSchema,
  /** The turn before it. Turns form a tree, so edits and forks branch off. */
  parent: TurnIdSchema.nullable(),
  agent: AgentIdSchema,
  adapterVersion: LabelSchema.nullable(),
  model: LabelSchema.nullable(),
  effort: LabelSchema.nullable(),
  mode: LabelSchema.nullable(),
  status: TurnStatusSchema,
  startedAt: TimeSchema,
  endedAt: TimeSchema.nullable(),
  /** The agent's own stop reason, kept as sent. */
  stopReason: LabelSchema.nullable(),
  /** Omitted unless the turn is `interrupted`, and when the cause is unknown, as in older chats. */
  interruption: InterruptionSchema.optional(),
  /** Tokens used and the context's size, when the agent reports them. */
  context: z.strictObject({ used: CountSchema, size: CountSchema }).nullable(),
  /** When the agent reports it. */
  cost: z
    .strictObject({
      amount: z.number().nonnegative(),
      currency: z.string().regex(/^[A-Z]{3}$/),
    })
    .nullable(),
  checkpointBefore: CommitIdSchema.nullable(),
  checkpointAfter: CommitIdSchema.nullable(),
  files: FileChangesSchema,
  /** The files the agent named in its tool calls. */
  agentFiles: z.array(PathSchema).max(ChatsLimits.filesPerTurn),
  /** Set on an edit of another turn. Turns that share it read "1 / 2". */
  editOf: TurnIdSchema.nullable(),
  /** The previous attempt at the same message. Omitted unless this turn is a retry. */
  retryOf: TurnIdSchema.optional(),
});
export type TurnRecord = z.infer<typeof TurnRecordSchema>;
