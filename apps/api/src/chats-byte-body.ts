import { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

export type ByteBody = { bytes: Readable; length: number };

/** Pass the stream through so routes can check the size before reading any bytes. */
export function acceptByteBodies(app: FastifyInstance): void {
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) =>
    done(null, payload),
  );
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
    const message = `Larger than ${Math.floor(limit / 1_048_576)} MB.`;
    void reply.code(413).send({ error: { code: "too-large", message } });
    return null;
  }
  // Fastify gives an empty request no body.
  const bytes = request.body instanceof Readable ? request.body : Readable.from([]);
  return { bytes, length };
}
