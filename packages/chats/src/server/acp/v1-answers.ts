import { z } from "zod";

// The agent's answers to the version 1 driver's own requests. The SDK checks what the agent sends
// unasked (updates and requests) but passes its answers through as they came, so the driver checks
// the fields it reads here. Fields it doesn't read are dropped.

const ChoiceSchema = z.object({
  value: z.string(),
  name: z.string(),
  description: z.string().nullish(),
});

const ConfigOptionBase = {
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  category: z.string().nullish(),
};

const ConfigOptionSchema = z.discriminatedUnion("type", [
  z.object({
    ...ConfigOptionBase,
    type: z.literal("select"),
    currentValue: z.string(),
    options: z.union([
      z.array(ChoiceSchema),
      z.array(z.object({ group: z.string(), name: z.string(), options: z.array(ChoiceSchema) })),
    ]),
  }),
  z.object({ ...ConfigOptionBase, type: z.literal("boolean"), currentValue: z.boolean() }),
]);
export type V1ConfigOption = z.infer<typeof ConfigOptionSchema>;

/**
 * The config options that can be read. One the driver can't read is left out, and the rest still
 * count, as the SDK's own schema does for a `config_option_update`.
 */
export function readableConfigOptions(options: readonly unknown[]): V1ConfigOption[] {
  return options.flatMap((option) => {
    const parsed = ConfigOptionSchema.safeParse(option);
    return parsed.success ? [parsed.data] : [];
  });
}

const ConfigOptionsSchema = z.array(z.unknown()).transform(readableConfigOptions);

/** A capability the agent offers as an object, as `null` or left out when it doesn't. */
const Offered = z
  .unknown()
  .nullish()
  .transform((value) => typeof value === "object" && value !== null);

export const InitializeAnswerSchema = z.object({
  protocolVersion: z.int(),
  agentInfo: z
    .object({ name: z.string(), title: z.string().nullish(), version: z.string() })
    .nullish(),
  agentCapabilities: z
    .object({
      loadSession: z.boolean().nullish(),
      promptCapabilities: z.object({ image: z.boolean().nullish() }).nullish(),
      sessionCapabilities: z
        .object({ resume: Offered, options: Offered, close: Offered })
        .nullish(),
    })
    .nullish(),
});

/** The answer to `session/resume`, `session/load` and `session/options`: the session's settings. */
export const SessionAnswerSchema = z.object({
  modes: z
    .object({
      currentModeId: z.string(),
      availableModes: z.array(
        z.object({ id: z.string(), name: z.string(), description: z.string().nullish() }),
      ),
    })
    .nullish(),
  configOptions: ConfigOptionsSchema.nullish(),
});

export const NewSessionAnswerSchema = SessionAnswerSchema.extend({ sessionId: z.string().min(1) });

export type V1Modes = NonNullable<z.infer<typeof SessionAnswerSchema>["modes"]>;

export const SetConfigOptionAnswerSchema = z.object({ configOptions: ConfigOptionsSchema });

export const PromptAnswerSchema = z.object({
  stopReason: z.string().min(1),
  usage: z
    .object({
      totalTokens: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      thoughtTokens: z.number().nullish(),
      cachedReadTokens: z.number().nullish(),
      cachedWriteTokens: z.number().nullish(),
    })
    .nullish(),
});

/** `answer`, checked against `schema`. Fails with the method's name when it doesn't match. */
export function checkedAnswer<Schema extends z.ZodType>(
  method: string,
  schema: Schema,
  answer: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(answer);
  if (!parsed.success) {
    throw new Error(`The agent's answer to ${method} doesn't match ACP version 1.`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
