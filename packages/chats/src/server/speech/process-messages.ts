import { z } from "zod";

// The speech process reads requests from stdin and writes replies to stdout, one JSON object per
// line.

/** Chats passes the startup configuration as a single JSON argument. */
export const SpeechStartSchema = z.strictObject({
  runtimeFolder: z.string(),
  main: z.string(),
  modelFolder: z.string(),
  load: z.strictObject({
    kind: z.literal("transducer"),
    modelType: z.string(),
    encoder: z.string(),
    decoder: z.string(),
    joiner: z.string(),
    tokens: z.string(),
  }),
});
export type SpeechStart = z.infer<typeof SpeechStartSchema>;

/** Base64-encoded audio with signed 16-bit little-endian samples. */
export const DecodeRequestSchema = z.strictObject({ id: z.int(), sound: z.string() });
export type DecodeRequest = z.infer<typeof DecodeRequestSchema>;

export const SpeechMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready") }),
  z.strictObject({ type: z.literal("text"), id: z.int(), text: z.string(), ms: z.number() }),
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
