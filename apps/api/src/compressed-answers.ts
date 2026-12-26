import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { FastifyReply, FastifyRequest } from "fastify";

// Skip gzip for small responses to avoid compression overhead.
export const MIN_COMPRESSED_BYTES = 1024;

const gzipAsync = promisify(gzip);

/**
 * Whether an `Accept-Encoding` header takes gzip: named, or through `*`, with a `q` above 0.
 * `gzip;q=0` refuses it even when `*` is accepted.
 */
export function acceptsGzip(header: string | undefined): boolean {
  if (header === undefined) return false;
  let gzipAccepted: boolean | undefined;
  let anyAccepted = false;
  for (const part of header.split(",")) {
    const [name = "", ...params] = part.split(";").map((piece) => piece.trim().toLowerCase());
    const quality = params.find((param) => param.startsWith("q="));
    const accepted = quality === undefined || Number(quality.slice(2)) > 0;
    if (name === "gzip") gzipAccepted = accepted;
    else if (name === "*") anyAccepted = accepted;
  }
  return gzipAccepted ?? anyAccepted;
}

function addVaryAcceptEncoding(reply: FastifyReply): void {
  const vary = reply.getHeader("vary");
  const current = Array.isArray(vary) ? vary.join(", ") : String(vary ?? "");
  if (/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(current)) return;
  reply.header("vary", current ? `${current}, Accept-Encoding` : "Accept-Encoding");
}

/**
 * Compress large JSON responses when the browser accepts gzip. File streams pass through
 * unchanged. Live updates and Chats bypass this hook with `reply.hijack()`.
 */
export async function compressJsonAnswer(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): Promise<unknown> {
  if (typeof payload !== "string" && !Buffer.isBuffer(payload)) return payload;
  const type = String(reply.getHeader("content-type") ?? "");
  if (!type.startsWith("application/json") || reply.hasHeader("content-encoding")) return payload;
  if (Buffer.byteLength(payload) < MIN_COMPRESSED_BYTES) return payload;
  addVaryAcceptEncoding(reply);
  if (!acceptsGzip(request.headers["accept-encoding"])) return payload;
  const compressed = await gzipAsync(payload);
  reply.header("content-encoding", "gzip");
  // Fastify sets the length of what this hook returns.
  reply.removeHeader("content-length");
  return compressed;
}
