import { z } from "zod";

// The speech process reads requests from stdin and writes replies to stdout, one JSON object per
// line.

/** Duration of one piece of audio and the time it took to transcribe it, both in milliseconds. */
export const DecodeSchema = z.strictObject({ soundMs: z.number(), ms: z.number() });
export type Decode = z.infer<typeof DecodeSchema>;

/** Chats passes the startup configuration as a single JSON argument. */
export const SpeechStartSchema = z.strictObject({
  runtimeFolder: z.string(),
  main: z.string(),
  modelFolder: z.string(),
  /** File name of the voice detector model. */
  detector: z.string(),
  load: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("transducer"),
      modelType: z.string(),
      encoder: z.string(),
      decoder: z.string(),
      joiner: z.string(),
      tokens: z.string(),
    }),
    z.strictObject({
      kind: z.literal("whisper"),
      encoder: z.string(),
      decoder: z.string(),
      tokens: z.string(),
    }),
  ]),
  /** Saved timings let the process decide whether to preview the first piece. */
  decodes: z.array(DecodeSchema),
});
export type SpeechStart = z.infer<typeof SpeechStartSchema>;

const requestBase = { id: z.int(), session: z.string() };

export const SpeechRequestSchema = z.discriminatedUnion("type", [
  /** Base64-encoded audio with signed 16-bit little-endian samples. */
  z.strictObject({ ...requestBase, type: z.literal("sound"), sound: z.string() }),
  z.strictObject({ ...requestBase, type: z.literal("finish") }),
  z.strictObject({ ...requestBase, type: z.literal("drop") }),
]);
export type SpeechRequest = z.infer<typeof SpeechRequestSchema>;

export const SpeechMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready") }),
  z.strictObject({
    type: z.literal("text"),
    id: z.int(),
    text: z.string(),
    tail: z.string(),
    decodes: z.array(DecodeSchema),
  }),
  z.strictObject({ type: z.literal("failed"), id: z.int() }),
]);
export type SpeechMessage = z.infer<typeof SpeechMessageSchema>;

/** Yields the last line even if it has no trailing newline. */
export async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  if (rest) yield rest;
}
