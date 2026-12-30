import { request, type IncomingMessage } from "node:http";
import type { Readable } from "node:stream";
import { chatsServicePlaces, chatsStateFolder, chatsStatePlaces } from "@nido/core";
import { UploadStalledError } from "./chats-byte-body.js";

/** The Chats service didn't answer: it isn't running, or it stopped mid-request. */
export class ChatsServiceUnavailableError extends Error {
  constructor() {
    super("Chats isn't running.");
    this.name = "ChatsServiceUnavailableError";
  }
}

export type ChatsServiceAnswer = { status: number; body: unknown };

export type ChatsServiceClient = {
  /** Sends a request and reads its JSON answer. */
  send(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<ChatsServiceAnswer>;
  /** Posts `length` bytes as they arrive and reads the JSON answer. */
  sendBytes(path: string, body: { bytes: Readable; length: number }): Promise<ChatsServiceAnswer>;
  /** Opens a stream of server-sent events. The caller reads the answer and destroys it when done. */
  stream(path: string): Promise<IncomingMessage>;
};

/** The socket, or the named pipe on Windows, the Home's Chats service answers on. */
export function chatsServiceSocket(homePath: string): string | null {
  const stateFolder = chatsStateFolder(homePath);
  return stateFolder ? chatsServicePlaces(chatsStatePlaces(stateFolder).service).socket : null;
}

/**
 * Talks to the Chats service over HTTP on its socket. Every failure to reach it, including a
 * service that stops before it answers, throws `ChatsServiceUnavailableError`.
 */
export function createChatsServiceClient(socket: string | null): ChatsServiceClient {
  const open = (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: string | Readable,
  ): Promise<IncomingMessage> =>
    new Promise((resolve, reject) => {
      if (socket === null) return reject(new ChatsServiceUnavailableError());
      const outgoing = request({ socketPath: socket, method, path, headers }, resolve);
      outgoing.on("error", () => reject(new ChatsServiceUnavailableError()));
      if (body === undefined || typeof body === "string") return void outgoing.end(body);
      // Close incomplete requests so Chats deletes the partial file.
      body.on("error", (error) => {
        // Report the stall before closing the socket can trigger a service error.
        if (error instanceof UploadStalledError) reject(error);
        outgoing.destroy();
      });
      body.on("close", () => {
        if (!body.readableEnded) outgoing.destroy();
      });
      // If Chats stops or replies early, unread bytes can block the next request
      // on this connection or keep the API from shutting down.
      const readRest = () => {
        if (body.readableEnded || body.destroyed) return;
        body.unpipe(outgoing);
        outgoing.destroy();
        body.resume();
      };
      outgoing.on("error", readRest);
      outgoing.on("response", (answer) => answer.on("end", readRest));
      body.pipe(outgoing);
    });

  const readAnswer = async (answer: IncomingMessage): Promise<ChatsServiceAnswer> => {
    const read = await readText(answer);
    const status = answer.statusCode ?? 502;
    try {
      return { status, body: JSON.parse(read) };
    } catch {
      // Not JSON: the route answers that it can't read it.
      return { status, body: null };
    }
  };

  return {
    async send(method, path, body) {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const headers: Record<string, string> = { host: "chats" };
      if (text !== undefined) {
        headers["content-type"] = "application/json";
        headers["content-length"] = String(Buffer.byteLength(text));
      }
      return readAnswer(await open(method, path, headers, text));
    },
    async sendBytes(path, { bytes, length }) {
      const headers = {
        host: "chats",
        "content-type": "application/octet-stream",
        "content-length": String(length),
      };
      return readAnswer(await open("POST", path, headers, bytes));
    },
    stream(path) {
      return open("GET", path, { host: "chats", accept: "text/event-stream" });
    },
  };
}

/** The rest of `answer` as text. A service that stops mid-answer isn't running. */
export async function readText(answer: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of answer) chunks.push(Buffer.from(chunk));
  } catch {
    throw new ChatsServiceUnavailableError();
  }
  return Buffer.concat(chunks).toString("utf8");
}
