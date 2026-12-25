import { z } from "zod";
import { ChatsLimits } from "./limits";

/** A chat's ID: `CONV-` and 24 hex characters, as the conversation capture workflow names them. */
export const ConversationIdSchema = z.string().regex(/^CONV-[0-9a-f]{24}$/);

/** A turn's ID. UUIDv7, so turns sort by when they started. */
export const TurnIdSchema = z.uuid({ version: "v7" });

/**
 * A timeline item's ID. A step row's ID is its turn's ID and its place in the turn
 * (`0193…:3`), so a rebuilt index makes the same IDs again.
 */
export const ItemIdSchema = z
  .string()
  .min(1)
  .max(ChatsLimits.idChars)
  .regex(/^[A-Za-z0-9:_-]+$/);

/** IDs the engine makes for open requests, and the keys a device makes for its messages. */
export const KeySchema = z
  .string()
  .min(8)
  .max(ChatsLimits.idChars)
  .regex(/^[A-Za-z0-9_-]+$/);

/** An agent Chats knows, such as `claude-code` or `codex`. */
export const AgentIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

/** A time in UTC, such as `2026-12-01T14:02:11Z`. */
export const TimeSchema = z.iso.datetime();

export const LabelSchema = z.string().min(1).max(ChatsLimits.labelChars);

export const PathSchema = z.string().min(1).max(ChatsLimits.pathChars);

export const CountSchema = z.int().min(0);

/**
 * The agent, model, effort and mode for a turn or the next message. Model, effort and mode are the
 * agent's own IDs; null means the agent's default.
 */
export const AgentChoiceSchema = z.strictObject({
  agent: AgentIdSchema,
  model: LabelSchema.nullable(),
  effort: LabelSchema.nullable(),
  mode: LabelSchema.nullable(),
});
export type AgentChoice = z.infer<typeof AgentChoiceSchema>;

/** A file a turn changed. Chats' own conversation folder is never counted. */
export const FileChangeSchema = z.strictObject({
  path: PathSchema,
  added: CountSchema,
  removed: CountSchema,
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const FileChangesSchema = z.array(FileChangeSchema).max(ChatsLimits.filesPerTurn);
