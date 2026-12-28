import { PassThrough, pipeline, Readable } from "node:stream";
import { finished } from "node:stream/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

export type ByteBody = { bytes: Readable; length: number };

/** The client stayed connected but stopped sending data. */
export class UploadStalledError extends Error {
  constructor() {
    super("The upload stalled.");
    this.name = "UploadStalledError";
  }
}

/** Each chunk resets the upload timeout. */
const silenceMs = 60_000;

/** Pass the stream through so routes can check the size before reading any bytes. */
export function acceptByteBodies(app: FastifyInstance): void {
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) =>
    done(null, payload),
  );
  // Unread bytes can delay shutdown until the 72s keep-alive timeout.
  // Drain only streams that passed the size check so oversized files stay unread.
  app.addHook("onSend", async ({ body }) => {
    if (!(body instanceof PassThrough) || body.readableEnded || body.destroyed) return;
    body.resume();
    await finished(body, { writable: false }).catch(() => {});
  });
}

/** Content-Length lets both servers reject oversized requests early and detect a body cut short. */
export function byteBody(
  request: FastifyRequest,
  reply: FastifyReply,
  limit: number,
): ByteBody | null {
  const length = Number(request.headers["content-length"] ?? Number.NaN);
  if (
    request.headers["content-type"] !== "application/octet-stream" ||
    !Number.isSafeInteger(length)
  ) {
    void reply.code(400).send({
      error: {
        code: "invalid-request",
        message: "Send the bytes as application/octet-stream, with their length.",
      },
    });
    return null;
  }
  if (length > limit) {
    const message = `The file is larger than ${Math.floor(limit / 1_048_576)} MB.`;
    void reply.code(413).send({ error: { code: "too-large", message } });
    return null;
  }
  // Fastify gives an empty request no body.
  const bytes = request.body instanceof Readable ? request.body : Readable.from([]);
  const limited = untilSilent(bytes, silenceMs);
  request.body = limited;
  return { bytes: limited, length };
}

/** Treat a stalled upload as a disconnect so Chats removes the partial file. */
export function untilSilent(source: Readable, ms: number): Readable {
  const bytes = new PassThrough();
  const timer = setTimeout(() => bytes.destroy(new UploadStalledError()), ms);
  source.on("data", () => timer.refresh());
  // Propagate the timeout to the incoming request.
  pipeline(source, bytes, () => clearTimeout(timer));
  return bytes;
}
