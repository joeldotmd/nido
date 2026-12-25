import { z } from "zod";

// Agents send one JSON-RPC 2.0 message per stdout line. Check size, JSON syntax and message shape
// before use. Drop and log invalid lines without throwing so a broken agent can't crash the
// engine. The driver validates ACP method parameters and results.

/**
 * The largest agent message, in bytes: enough for a replay with a pasted transcript
 * (`ChatsLimits.textChars`) or base64 image. To keep one runaway line from exhausting memory, the
 * reader stops buffering at this limit and discards the line at its newline.
 */
export const agentMessageMaxBytes = 16 * 1024 * 1024;

const JsonRpcIdSchema = z.union([z.string(), z.int()]);
const MethodSchema = z.string().min(1);
// JSON-RPC params are an object or an array. Their shape is the ACP schema's to check.
const ParamsSchema = z.custom<object>((value) => typeof value === "object" && value !== null);
// `result` may be any JSON value, `null` included, but must be there.
const ResultSchema = z.custom<unknown>((value) => value !== undefined);

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  method: MethodSchema,
  params: ParamsSchema.optional(),
});

const JsonRpcNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: MethodSchema,
  params: ParamsSchema.optional(),
});

const JsonRpcResultSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  result: ResultSchema,
});

const JsonRpcErrorSchema = z.object({
  jsonrpc: z.literal("2.0"),
  // The id is null when the agent couldn't read the request's id.
  id: JsonRpcIdSchema.nullable(),
  error: z.object({ code: z.int(), message: z.string(), data: z.unknown().optional() }),
});

// A request is tried before a notification: zod drops unknown keys, so a request would also pass
// as a notification without its id.
export const JsonRpcMessageSchema = z.union([
  JsonRpcRequestSchema,
  JsonRpcNotificationSchema,
  JsonRpcResultSchema,
  JsonRpcErrorSchema,
]);
export type JsonRpcMessage = z.infer<typeof JsonRpcMessageSchema>;

/** Why a line from an agent was dropped. */
export type DropReason = "too_large" | "not_json" | "not_json_rpc";

/**
 * Turns an agent's stdout into checked messages. `onDrop` hears about each dropped line with its
 * size only, never its text: an agent's output can hold the user's secrets.
 */
export function messageReader(
  onDrop: (reason: DropReason, bytes: number) => void,
  maxBytes = agentMessageMaxBytes,
): TransformStream<Uint8Array, JsonRpcMessage> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let parts: Uint8Array[] = [];
  let size = 0;
  let tooLarge = false;

  function take(piece: Uint8Array) {
    size += piece.length;
    if (tooLarge) return;
    if (size > maxBytes) {
      tooLarge = true;
      parts = [];
      return;
    }
    if (piece.length > 0) parts.push(piece);
  }

  function endLine(controller: TransformStreamDefaultController<JsonRpcMessage>) {
    const bytes = size;
    const line = tooLarge ? undefined : Buffer.concat(parts);
    parts = [];
    size = 0;
    tooLarge = false;
    if (!line) return onDrop("too_large", bytes);

    let text: string;
    try {
      text = decoder.decode(line);
    } catch {
      return onDrop("not_json", bytes);
    }
    if (text.trim() === "") return;

    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return onDrop("not_json", bytes);
    }
    const message = JsonRpcMessageSchema.safeParse(value);
    if (!message.success) return onDrop("not_json_rpc", bytes);
    controller.enqueue(message.data);
  }

  return new TransformStream({
    transform(chunk, controller) {
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(0x0a, start);
        if (newline === -1) {
          take(chunk.subarray(start));
          return;
        }
        take(chunk.subarray(start, newline));
        endLine(controller);
        start = newline + 1;
      }
    },
    flush(controller) {
      // A last line without a newline still counts.
      if (size > 0) endLine(controller);
    },
  });
}

/** One message as a line for the agent's stdin. */
export function messageLine(message: JsonRpcMessage): string {
  return `${JSON.stringify(message)}\n`;
}
