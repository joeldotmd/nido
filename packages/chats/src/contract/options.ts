import { z } from "zod";
import { AgentIdSchema, LabelSchema } from "./basics";
import { ChatsLimits } from "./limits";

/** The ID and name the agent gives an effort level. */
export const AgentEffortSchema = z.strictObject({ id: LabelSchema, name: LabelSchema });
export type AgentEffort = z.infer<typeof AgentEffortSchema>;

/** The agent supplies the model ID, name, and optional description. */
export const AgentModelSchema = z.strictObject({
  id: LabelSchema,
  name: LabelSchema,
  description: z.string().max(ChatsLimits.titleChars).nullable(),
  /**
   * Effort levels follow the agent's order. An empty list means the model has no levels.
   * A null value means no session has reported levels for this model yet.
   */
  efforts: z.array(AgentEffortSchema).max(ChatsLimits.windowItems).nullable(),
  /** The model's default effort level, or null if unknown. */
  defaultEffort: LabelSchema.nullable(),
});
export type AgentModel = z.infer<typeof AgentModelSchema>;

/** A permission mode the agent offers. The agent supplies the ID, name, and optional description. */
export const AgentModeSchema = z.strictObject({
  id: LabelSchema,
  name: LabelSchema,
  description: z.string().max(ChatsLimits.titleChars).nullable(),
  /** Chats decides which modes require explicit approval for each agent. */
  risky: z.boolean(),
});
export type AgentMode = z.infer<typeof AgentModeSchema>;

/** The agent, model, and effort level used for a turn. */
export const RecentChoiceSchema = z.strictObject({
  agent: AgentIdSchema,
  model: LabelSchema.nullable(),
  effort: LabelSchema.nullable(),
});
export type RecentChoice = z.infer<typeof RecentChoiceSchema>;

/** Maximum number of distinct choices to keep per Home. */
export const recentChoices = 3;

/**
 * `GET /v1/chats/agents/:agentId/options` and `GET threads/:id/options` share this response.
 * The model list stays empty until a session reports the available models.
 */
export const AgentOptionsAnswerSchema = z.strictObject({
  /**
   * For a new chat, the agent's default model. For an existing chat, the last model the agent
   * reported in that chat, falling back to its default. Null if neither is known.
   */
  model: LabelSchema.nullable(),
  models: z.array(AgentModelSchema).max(ChatsLimits.windowItems),
  /**
   * The starting mode for a new chat or the current mode for an existing chat.
   * Null if unknown.
   */
  mode: LabelSchema.nullable(),
  /** Modes appear in the order the agent reports them. The list starts empty. */
  modes: z.array(AgentModeSchema).max(ChatsLimits.windowItems),
  /** Recent choices across all agents in this Home, newest first. */
  recent: z.array(RecentChoiceSchema).max(recentChoices),
});
export type AgentOptionsAnswer = z.infer<typeof AgentOptionsAnswerSchema>;

/**
 * `PATCH threads/:id` returns the updated thread head. Mode changes take effect immediately,
 * even during a turn. Model and effort changes take effect on the next turn.
 *
 * Set the model or effort to null to use the agent's default. Chats saves the effort as null
 * if the model doesn't offer that level.
 */
export const ChangeThreadBodySchema = z.strictObject({
  next: z.union([
    z.strictObject({ model: LabelSchema.nullable(), effort: LabelSchema.nullable() }),
    z.strictObject({
      mode: LabelSchema,
      /** Send true when the user first approves risky modes for this chat. */
      allowRiskyModes: z.literal(true).optional(),
    }),
  ]),
});
export type ChangeThreadBody = z.infer<typeof ChangeThreadBodySchema>;
