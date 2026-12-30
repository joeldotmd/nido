// All chats in a Home share the speech models at `/v1/chats/speech`.

import { z } from "zod";
import { CountSchema, LabelSchema, TimeSchema } from "./basics";
import { ChatsLimits } from "./limits";

/**
 * Only Nido screens may send `fromScreen: true` when the user requests this large download.
 * The install route requires the flag, but any caller can set it.
 */
export const SpeechInstallBodySchema = z.strictObject({ fromScreen: z.literal(true) });

/** The catalog ID doubles as the model folder name. */
export const SpeechModelIdSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/);

/**
 * `live` shows words as you speak and `pauses` shows them at each pause.
 * With `slow`, decoding takes longer than the clip itself.
 */
export const SpeechSpeedSchema = z.strictObject({
  kind: z.enum(["live", "pauses", "slow"]),
  /** Median time for one decode. */
  sentenceMs: CountSchema,
});
export type SpeechSpeed = z.infer<typeof SpeechSpeedSchema>;

export const SpeechModelSchema = z.strictObject({
  id: SpeechModelIdSchema,
  name: LabelSchema,
  /** The list uses this name. The details show the full name. */
  shortName: LabelSchema,
  maker: LabelSchema,
  license: LabelSchema,
  /** Attribution required by the license, if any. */
  credit: LabelSchema.nullable(),
  /** Estimated download size, including the runtime only if needed. */
  downloadBytes: CountSchema,
  /** Bytes on disk for the model and the shared runtime, or null unless installed. */
  installedBytes: CountSchema.nullable(),
  /** Memory the loaded model holds. The catalog's memoryBytes is the minimum total memory required. */
  memoryBytes: CountSchema,
  /** Percentage of words wrong in a published English test, or null if no figure was found. */
  wordErrorRate: z.number().min(0).max(100).nullable(),
  /** Null until the installed model has run on this computer. */
  speed: SpeechSpeedSchema.nullable(),
  languages: z.array(LabelSchema).max(ChatsLimits.windowItems),
  state: z.enum(["not-installed", "installing", "installed"]),
});
export type SpeechModel = z.infer<typeof SpeechModelSchema>;

/** Every speech model route returns the current catalog and install status. */
export const SpeechAnswerSchema = z.strictObject({
  /** The runtime must support this computer, and at least one model must fit in memory or be installed. */
  supported: z.boolean(),
  /** The installed model that dictation uses. */
  inUse: SpeechModelIdSchema.nullable(),
  models: z.array(SpeechModelSchema).max(ChatsLimits.windowItems),
});
export type SpeechAnswer = z.infer<typeof SpeechAnswerSchema>;

export const DictationIdSchema = z.uuid();

/** The server returns the ID once the active model is ready. */
export const DictationStartedSchema = z.strictObject({ id: DictationIdSchema });
export type DictationStarted = z.infer<typeof DictationStartedSchema>;

/** Append `text` to the final words and show `tail` after them. Final words never change. */
export const DictatedTextSchema = z.strictObject({
  text: z.string().max(ChatsLimits.textChars),
  /** Each reply replaces the entire tail, even when it is empty. */
  tail: z.string().max(ChatsLimits.textChars),
});
export type DictatedText = z.infer<typeof DictatedTextSchema>;

export const SpeechInstallStepSchema = z.strictObject({
  kind: z.literal("downloading"),
  bytes: CountSchema,
  totalBytes: CountSchema,
});
export type SpeechInstallStep = z.infer<typeof SpeechInstallStepSchema>;

export const SpeechInstallFailureReasonSchema = z.enum([
  "unreachable",
  "timeout",
  "integrity",
  "disk-full",
  "failed",
]);
export type SpeechInstallFailureReason = z.infer<typeof SpeechInstallFailureReasonSchema>;

export const SpeechInstallEndSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("installed") }),
  z.strictObject({ kind: z.literal("failed"), reason: SpeechInstallFailureReasonSchema }),
  z.strictObject({ kind: z.literal("canceled") }),
]);
export type SpeechInstallEnd = z.infer<typeof SpeechInstallEndSchema>;

const installBase = {
  modelId: SpeechModelIdSchema,
  startedAt: TimeSchema,
  elapsedMs: CountSchema,
};

/** Clients receive `speech-install` events over the existing agent event stream. */
export const SpeechInstallEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...installBase,
    type: z.literal("install-step"),
    step: SpeechInstallStepSchema,
  }),
  z.strictObject({ ...installBase, type: z.literal("install-ended"), end: SpeechInstallEndSchema }),
  /** Other windows need to refresh their model lists after removal. */
  z.strictObject({ type: z.literal("removed"), modelId: SpeechModelIdSchema }),
  /** Tell other windows to refresh their model lists. */
  z.strictObject({ type: z.literal("in-use"), modelId: SpeechModelIdSchema }),
]);
export type SpeechInstallEvent = z.infer<typeof SpeechInstallEventSchema>;
