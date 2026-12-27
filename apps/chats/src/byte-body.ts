import { ChatsRequestError, type ByteBody } from "@nido/chats/server";
import type { FastifyInstance, FastifyRequest } from "fastify";

/** Pass the stream through so routes can check the size before reading any bytes. */
export function acceptByteBodies(app: FastifyInstance): void {
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) =>
    done(null, payload),
  );
}

/** Content-Length lets both servers reject oversized requests early and detect a body cut short. */
export function byteBody(request: FastifyRequest, limit: number): ByteBody {
  if (request.headers["content-type"] !== "application/octet-stream") {
    throw new ChatsRequestError("invalid-request", "Send the bytes as application/octet-stream.");
  }
  const length = Number(request.headers["content-length"] ?? Number.NaN);
  if (!Number.isSafeInteger(length)) {
    throw new ChatsRequestError("invalid-request", "Send the length of the bytes.");
  }
  if (length > limit) {
    throw new ChatsRequestError("too-large", `Larger than ${Math.floor(limit / 1_048_576)} MB.`);
  }
  // Fastify gives an empty request no body.
  return { bytes: (request.body as ByteBody["bytes"] | undefined) ?? emptyBody(), length };
}

async function* emptyBody(): AsyncGenerator<Uint8Array> {}
