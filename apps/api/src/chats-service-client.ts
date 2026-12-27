import { request, type IncomingMessage } from "node:http";
import { chatsServicePlaces, chatsStateFolder, chatsStatePlaces } from "@nido/core";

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
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<ChatsServiceAnswer>;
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
    body?: string,
  ): Promise<IncomingMessage> =>
    new Promise((resolve, reject) => {
      if (socket === null) return reject(new ChatsServiceUnavailableError());
      const outgoing = request({ socketPath: socket, method, path, headers }, resolve);
      outgoing.on("error", () => reject(new ChatsServiceUnavailableError()));
      outgoing.end(body);
    });

  return {
    async send(method, path, body) {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const headers: Record<string, string> = { host: "chats" };
      if (text !== undefined) {
        headers["content-type"] = "application/json";
        headers["content-length"] = String(Buffer.byteLength(text));
      }
      const answer = await open(method, path, headers, text);
      const read = await readText(answer);
      const status = answer.statusCode ?? 502;
      try {
        return { status, body: JSON.parse(read) };
      } catch {
        // Not JSON: the route answers that it can't read it.
        return { status, body: null };
      }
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
