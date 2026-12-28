import { Readable } from "node:stream";
import { ChatsRequestError, type ByteBody } from "@nido/chats/server";
import type { FastifyInstance, FastifyRequest } from "fastify";

/** Pass the stream through so routes can check the size before reading any bytes. */
export function acceptByteBodies(app: FastifyInstance): void {
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) =>
    done(null, payload),
  );
}

/** Content-Length lets both servers reject oversized requests early and detect a body cut short. */
export async function withByteBody<Result>(
  request: FastifyRequest,
  limit: number,
  use: (body: ByteBody) => Promise<Result>,
): Promise<Result> {
  if (request.headers["content-type"] !== "application/octet-stream") {
    throw new ChatsRequestError("invalid-request", "Send the bytes as application/octet-stream.");
  }
  const length = Number(request.headers["content-length"] ?? Number.NaN);
  if (!Number.isSafeInteger(length)) {
    throw new ChatsRequestError("invalid-request", "Send the length of the bytes.");
  }
  if (length > limit) {
    throw new ChatsRequestError(
      "too-large",
      `The file is larger than ${Math.floor(limit / 1_048_576)} MB.`,
    );
  }
  // Fastify gives an empty request no body.
  const stream = request.body instanceof Readable ? request.body : Readable.from([]);
  try {
    // Keep the stream open after a failed save so we can drain it before replying.
    // Unread bytes can stall the error response or the next request.
    return await use({ bytes: stream.iterator({ destroyOnReturn: false }), length });
  } catch (error) {
    await readRest(stream).catch(() => {});
    throw error;
  }
}

async function readRest(stream: Readable): Promise<void> {
  for await (const _chunk of stream);
}
