import type { FastifyInstance } from "fastify";

/** Starts `app` on a free local port and gives its base URL. */
export async function listenLocally(app: FastifyInstance): Promise<string> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return `http://127.0.0.1:${address.port}`;
}

export type EventStream = {
  response: Response;
  /**
   * Reads until `text` arrives, then gives everything read since the last call, up to the end of
   * the block holding `text`.
   */
  readUntil(text: string): Promise<string>;
  /** Reads until the server ends the stream. */
  readToEnd(): Promise<void>;
  cancel(): Promise<void>;
};

export async function openEventStream(
  url: string,
  headers: Record<string, string> = {},
): Promise<EventStream> {
  const response = await fetch(url, { headers });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("expected a response body");
  const decoder = new TextDecoder();
  let buffer = "";
  const read = async () => {
    const chunk = await reader.read();
    if (!chunk.done) buffer += decoder.decode(chunk.value, { stream: true });
    return chunk.done;
  };

  return {
    response,
    async readUntil(text) {
      for (;;) {
        const at = buffer.indexOf(text);
        const end = at === -1 ? -1 : buffer.indexOf("\n\n", at + text.length);
        if (end !== -1) {
          const block = buffer.slice(0, end + 2);
          buffer = buffer.slice(end + 2);
          return block;
        }
        if (await read()) throw new Error(`stream ended before ${text}`);
      }
    },
    async readToEnd() {
      while (!(await read()));
    },
    cancel: () => reader.cancel(),
  };
}
