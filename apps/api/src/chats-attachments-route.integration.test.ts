import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, truncate } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  AttachmentSchema,
  ChatsLimits,
  NewThreadAnswerSchema,
  TimelineWindowSchema,
  type MessageFile,
} from "@nido/chats/contract";
import { removeFolder } from "@nido/chats/testing";
import { chatsStatePlaces } from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { untilSilent, UploadStalledError } from "./chats-byte-body.js";
import { createChatsServiceClient } from "./chats-service-client.js";
import { listenLocally } from "./testing/event-stream.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { startFakeChatsService, type FakeChatsService } from "./testing/fake-chats-service.js";

let dir: string;
let homePath: string;
let stateFolder: string;
let service: FakeChatsService;
let app: FastifyInstance;
let baseUrl: string;
let route: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-attachments-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  // Short, so the socket's path stays under macOS's limit.
  stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  homePath = home.homePath;
  service = await startFakeChatsService(homePath, stateFolder);
  app = await createSignedInApp({ homePath, chatsSocket: service.socket });
  baseUrl = await listenLocally(app);
  route = `/v1/nests/${home.nests[0]!.id}/chats/attachments`;
}, 20_000);

afterAll(async () => {
  await app.close();
  await service.stop();
  await removeFolder(dir);
  await removeFolder(stateFolder);
});

const uploads = () => chatsStatePlaces(stateFolder).uploads;
const uploaded = () => readdir(uploads()).catch(() => []);

async function upload(name: string, body: Uint8Array | string, type = "application/octet-stream") {
  const response = await fetch(`${baseUrl}${route}?${new URLSearchParams({ name })}`, {
    method: "POST",
    headers: { "content-type": type },
    body,
  });
  return { status: response.status, body: await response.json() };
}

/** Sends a request's head and `sent`, then answers with what came back, or null when it hung up. */
function raw(
  headers: string[],
  sent: string,
  leaveAfter?: () => Promise<void>,
): Promise<string | null> {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    let text = "";
    const connection = connect(Number(port), hostname, () => {
      const head = [`POST ${route}?name=a.bin HTTP/1.1`, `Host: ${hostname}:${port}`, ...headers];
      connection.write(`${head.join("\r\n")}\r\n\r\n${sent}`);
      void leaveAfter?.().then(() => connection.destroy());
    });
    connection.on("data", (chunk) => {
      text += chunk.toString();
      if (text.includes("\r\n\r\n")) {
        connection.destroy();
        resolve(text);
      }
    });
    connection.on("error", reject);
    connection.on("close", () => resolve(text || null));
  });
}

describe("attaching a file", () => {
  test("starts a chat with only a file, named after it, which the Nest then serves", async () => {
    const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(8)]);
    const file = AttachmentSchema.parse((await upload("loop.png", png)).body);
    const folder = join(dir, "work");
    await mkdir(folder);
    const nestUrl = `${baseUrl}${route.replace("/chats/attachments", "")}`;
    const post = async (path: string, payload: unknown) => {
      const response = await fetch(`${nestUrl}/chats/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body: unknown = await response.json();
      return { status: response.status, body };
    };
    const chat = (files: string[]) => ({
      folder,
      choice: { agent: "fake", model: null, effort: null, mode: null },
      message: { key: `message-${files.length}-${files[0]}`, text: "", files },
    });
    const gone = crypto.randomUUID();
    expect(await post("threads", chat([gone]))).toMatchObject({
      status: 404,
      body: {
        error: { code: "attachment-not-found", message: "File not found.", attachments: [gone] },
      },
    });
    expect((await post("threads", chat([]))).status).toBe(400);

    const created = await post("threads", chat([file.id]));
    expect(created).toMatchObject({ status: 200, body: { thread: { title: "loop.png" } } });
    const { id } = NewThreadAnswerSchema.parse(created.body).thread;
    const saved = async (count: number) => {
      let files: MessageFile[] = [];
      const until = Date.now() + 4_000;
      while (files.length < count && Date.now() < until) {
        await Bun.sleep(20);
        const timeline = await fetch(`${nestUrl}/chats/threads/${id}/timeline`);
        const { items } = TimelineWindowSchema.parse(await timeline.json());
        files = items.flatMap((item) => (item.kind === "message" ? (item.files ?? []) : []));
      }
      return files;
    };
    const files = await saved(1);
    const path = files[0]?.path ?? "";
    expect(files).toEqual([{ name: "loop.png", kind: "png", size: png.length, path }]);
    expect(path).toEndWith(`/${id}/attachments/loop.png`);
    const raw = await fetch(`${nestUrl}/raw?${new URLSearchParams({ path })}`);
    expect(raw.headers.get("content-type")).toBe("image/png");
    expect(Buffer.compare(Buffer.from(await raw.arrayBuffer()), png)).toBe(0);

    const later = AttachmentSchema.parse((await upload("notes.txt", "x")).body);
    const { message } = chat([later.id]);
    expect((await post(`threads/${id}/messages`, message)).status).toBe(200);
    const after = await saved(2);
    expect(after.map(({ name }) => name)).toEqual(["notes.txt", "loop.png"]);
    expect(after[0]?.path).toEndWith(`/${id}/attachments/notes.txt`);
  });

  test("deletes an unsent file, and refuses an ID that isn't one", async () => {
    const { id } = AttachmentSchema.parse((await upload("a.txt", "x")).body);
    const remove = async (upload: string) => {
      const response = await fetch(`${baseUrl}${route}/${upload}`, { method: "DELETE" });
      return { status: response.status, body: await response.json() };
    };
    expect(await uploaded()).toContain(id);
    expect(await remove(id)).toEqual({ status: 200, body: { removed: true } });
    expect(await uploaded()).not.toContain(id);
    expect((await remove("..%2Fthreads")).status).toBe(400);
  });

  test("still deletes a file from a new chat refused for its folder", async () => {
    const { id } = AttachmentSchema.parse((await upload("a.txt", "x")).body);
    const refused = await fetch(`${baseUrl}${route.replace("attachments", "threads")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        folder: join(dir, "missing"),
        choice: { agent: "fake", model: null, effort: null, mode: null },
        message: { key: `message-${id}`, text: "", files: [id] },
      }),
    });
    expect(await refused.json()).toMatchObject({ error: { code: "folder-not-found" } });
    const response = await fetch(`${baseUrl}${route}/${id}`, { method: "DELETE" });
    expect(await response.json()).toEqual({ removed: true });
  });

  test("keeps every byte of the largest file", async () => {
    const bytes = Buffer.alloc(ChatsLimits.attachmentBytes);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 31) % 251;
    const { status, body } = await upload("big.bin", bytes);
    expect(status).toBe(200);
    const { id, ...rest } = AttachmentSchema.parse(body);
    expect(rest).toEqual({ name: "big.bin", kind: "file", size: bytes.length });
    expect(Buffer.compare(await readFile(join(uploads(), id, "file")), bytes)).toBe(0);
  }, 20_000);

  test("takes an empty file, and only the last part of a name", async () => {
    expect(await upload("../../etc/pass wd.txt", "")).toMatchObject({
      status: 200,
      body: { name: "pass wd.txt", kind: "file", size: 0 },
    });
    expect(await upload("C:\\photos\\Übersicht.png", "x")).toMatchObject({
      status: 200,
      body: { name: "Übersicht.png" },
    });
  });

  test("refuses a file over the limit before its bytes arrive", async () => {
    const before = await uploaded();
    const answer = await raw(
      [
        "Content-Type: application/octet-stream",
        `Content-Length: ${ChatsLimits.attachmentBytes + 1}`,
      ],
      "",
    );
    expect(answer).toStartWith("HTTP/1.1 413");
    expect(answer).toContain('"code":"too-large"');
    expect(await uploaded()).toEqual(before);
  });

  test("refuses a name with no file in it, another type and an unknown length", async () => {
    for (const name of ["", "a/..", "a/"]) {
      expect((await upload(name, "x")).status).toBe(400);
    }
    expect(await upload("a.json", "{}", "application/json")).toMatchObject({
      status: 400,
      body: { error: { code: "invalid-request" } },
    });
    const chunked = await raw(
      ["Content-Type: application/octet-stream", "Transfer-Encoding: chunked"],
      "1\r\nx\r\n0\r\n\r\n",
    );
    expect(chunked).toStartWith("HTTP/1.1 400");
  });

  test("keeps nothing when the browser leaves part way", async () => {
    const before = await uploaded();
    const until = async (count: number) => {
      const deadline = Date.now() + 4_000;
      while ((await uploaded()).length !== count) {
        if (Date.now() > deadline) throw new Error(`Never saw ${count} uploads.`);
        await Bun.sleep(20);
      }
    };
    const answer = await raw(
      ["Content-Type: application/octet-stream", "Content-Length: 1000"],
      "only this much",
      () => until(before.length + 1),
    );
    expect(answer).toBeNull();
    await until(before.length);
    expect((await uploaded()).sort()).toEqual(before.sort());
  });

  test("lets go of the connection after an upload to an unknown Nest", async () => {
    // Repeat because the 404 can race with the last upload bytes.
    for (let tries = 0; tries < 8; tries += 1) {
      const other = await createSignedInApp({ homePath, chatsSocket: service.socket });
      const url = (await listenLocally(other)) + route.replace(/nests\/[^/]+/, "nests/unknown");
      const response = await fetch(`${url}?name=a.bin`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: Buffer.alloc(5 * 1_048_576),
      });
      expect(response.status).toBe(404);
      await other.close();
    }
  }, 20_000);

  test("tells an upload that stalls from a service that isn't running", async () => {
    const source = new PassThrough();
    source.write("half");
    const sent = createChatsServiceClient(service.socket).sendBytes(`${route}?name=a.bin`, {
      bytes: untilSilent(source, 100),
      length: 1_000,
    });
    await expect(sent).rejects.toThrow(UploadStalledError);
  });

  test("keeps an upload when the service starts again", async () => {
    const { body } = await upload("report.pdf", "%PDF-1.7 sample");
    const { id, kind } = AttachmentSchema.parse(body);
    expect(kind).toBe("pdf");
    await service.stop();
    // Unread bytes from the first upload can stall the second.
    const large = Buffer.alloc(5 * 1_048_576);
    expect((await upload("later.txt", large)).status).toBe(503);
    expect((await upload("later.txt", large)).status).toBe(503);
    service = await startFakeChatsService(homePath, stateFolder);
    expect(await readFile(join(uploads(), id, "file"), "utf8")).toBe("%PDF-1.7 sample");
  }, 20_000);

  test("refuses a file when too much waits, and lets go of the connection", async () => {
    const { body } = await upload("a.txt", "x");
    const { id } = AttachmentSchema.parse(body);
    // Use a sparse file so Chats counts 1 GB at startup without writing 1 GB.
    await truncate(join(uploads(), id, "file"), ChatsLimits.attachmentsWaitingBytes);
    await service.stop();
    service = await startFakeChatsService(homePath, stateFolder);
    for (const size of [5 * 1_048_576, ChatsLimits.attachmentBytes]) {
      expect(await upload("b.bin", Buffer.alloc(size))).toMatchObject({
        status: 409,
        body: { error: { code: "uploads-full" } },
      });
      expect((await fetch(`${baseUrl}${route.replace("attachments", "threads")}`)).status).toBe(
        200,
      );
    }
    // Shutdown hangs if the API leaves the rejected request open.
    await app.close();
  }, 20_000);
});
