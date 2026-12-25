import type { FastifyReply } from "fastify";

export type ServerSentEventStream = {
  send(event: string, data: unknown, id?: string): void;
  close(): void;
  onClose(listener: () => void): void;
};

export type ServerSentEventOptions = {
  /** How long the browser waits before reconnecting after the stream drops. */
  retryMs?: number;
  /** Comment lines that keep proxies from closing an idle stream. */
  heartbeatMs?: number;
  /**
   * The stream's position before any event, so a browser that reconnects sends `Last-Event-ID`
   * even when no event came.
   */
  id?: string;
};

/** Takes over `reply` and keeps it open as a `text/event-stream`. */
export function openServerSentEvents(
  reply: FastifyReply,
  { retryMs = 2_000, heartbeatMs = 25_000, id }: ServerSentEventOptions = {},
): ServerSentEventStream {
  reply.hijack();
  const response = reply.raw;
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.write(`retry: ${retryMs}\n${id === undefined ? "" : `id: ${id}\n`}\n`);

  const listeners: Array<() => void> = [];
  let closed = false;
  const heartbeat = setInterval(() => response.write(": ping\n\n"), heartbeatMs);
  heartbeat.unref();

  function finish(): void {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    for (const listener of listeners) listener();
  }
  response.on("close", finish);
  // The browser may have gone while the stream was being set up.
  if (response.destroyed) finish();

  return {
    send(event, data, id) {
      if (closed) return;
      const idLine = id === undefined ? "" : `id: ${id}\n`;
      response.write(`${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    close() {
      response.end();
      finish();
    },
    onClose(listener) {
      if (closed) listener();
      else listeners.push(listener);
    },
  };
}
