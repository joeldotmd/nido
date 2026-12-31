import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createNetServer, type Socket } from "node:net";
import { ChatsLimits } from "@nido/chats/contract";
import { ChatsRequestError, type ChatsRequestErrorCode } from "@nido/chats/server";
import type { ChatsServiceHealth } from "@nido/core";
import Fastify, { type FastifyInstance } from "fastify";
import { acceptByteBodies } from "./byte-body.js";

export type ChatsServerOptions = {
  /**
   * Whether each answer carries a `Date` header. On by default. Off for a service on a stepped clock,
   * where the header would read the clock in a race with the chats' own times.
   */
  dateHeader?: boolean;
};

export type ChatsServer = {
  /** Stops listening, ends open connections and closes the app. */
  close(): Promise<void>;
};

const errorStatus: Record<ChatsRequestErrorCode, number> = {
  "nest-not-found": 404,
  "thread-not-found": 404,
  "request-not-found": 404,
  "step-not-found": 404,
  "answer-not-offered": 409,
  "retry-not-offered": 409,
  "message-not-waiting": 409,
  "agent-not-found": 400,
  "model-not-offered": 409,
  "mode-not-offered": 409,
  "mode-not-allowed": 409,
  "program-not-installed": 409,
  "speech-model-not-found": 404,
  "speech-not-supported": 409,
  "speech-model-not-installed": 409,
  "not-enough-memory": 409,
  "dictation-stopped": 409,
  "too-many-dictations": 409,
  "transcription-failed": 409,
  "folder-not-found": 400,
  "attachment-not-found": 404,
  "too-large": 413,
  "uploads-full": 409,
  "favorites-full": 409,
  "disk-full": 409,
  "invalid-request": 400,
};

/**
 * Serves the service's health and the routes `register` adds on `socket`. An error answers with
 * its code; any other failure answers `internal-error` with no message, which could hold a path or
 * what an agent said.
 *
 * Bun's HTTP server can't listen on a Windows named pipe, while its `node:net` server can, so
 * `node:net` listens and hands each connection to Fastify's server, the same way on every system.
 */
export async function listenChatsServer(
  socket: string,
  health: () => ChatsServiceHealth,
  register: (app: FastifyInstance) => void = () => {},
  { dateHeader = true }: ChatsServerOptions = {},
): Promise<ChatsServer> {
  let httpServer: Server | undefined;
  const app = Fastify({
    logger: false,
    bodyLimit: ChatsLimits.messageBodyBytes,
    serverFactory: (handler) =>
      (httpServer = createHttpServer((request, response) => {
        response.sendDate = dateHeader;
        handler(request, response);
      })),
  });
  app.get("/v1/health", async () => health());
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ChatsRequestError) {
      const { code, message, attachments } = error;
      return reply
        .code(errorStatus[code])
        .send({ error: { code, message, ...(attachments ? { attachments } : {}) } });
    }
    const status = Reflect.get(Object(error), "statusCode");
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply
        .code(status)
        .send({ error: { code: "invalid-request", message: "Invalid request." } });
    }
    return reply.code(500).send({ error: { code: "internal-error" } });
  });
  acceptByteBodies(app);
  register(app);
  app.setNotFoundHandler(async (_request, reply) =>
    reply.code(404).send({ error: "not-found", message: "Route not found." }),
  );
  await app.ready();
  const http = httpServer;
  if (!http) throw new Error("Unable to start the Chats server.");

  const connections = new Set<Socket>();
  const listener = createNetServer((connection) => {
    connections.add(connection);
    connection.once("close", () => connections.delete(connection));
    http.emit("connection", connection);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(socket, () => {
        listener.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await app.close();
    throw error;
  }

  return {
    async close() {
      const closed = new Promise<void>((resolve) => listener.close(() => resolve()));
      for (const connection of connections) connection.destroy();
      await closed;
      await app.close();
    },
  };
}
