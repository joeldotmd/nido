import { afterEach, expect, test } from "bun:test";
import { request } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpeechAnswerSchema } from "@nido/chats/contract";
import {
  fakeRuntimePackages,
  startFakeSpeech,
  testModel,
  testPlatform,
  type FakeSpeech,
} from "@nido/chats/testing";
import { startChatsService, type ChatsService } from "./service.js";

let stateFolder: string;
let fake: FakeSpeech;
let service: ChatsService;

afterEach(async () => {
  await service.stop();
  await fake.stop();
  await rm(stateFolder, { recursive: true, force: true, maxRetries: 5 });
});

async function send(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
  const { promise, resolve, reject } = Promise.withResolvers<{ status: number; body: unknown }>();
  const text = body === undefined ? undefined : JSON.stringify(body);
  const headers = { host: "chats", ...(text && { "content-type": "application/json" }) };
  const outgoing = request({ socketPath: service.socket, method, path, headers }, (answer) => {
    let read = "";
    answer.setEncoding("utf8");
    answer.on("data", (chunk: string) => (read += chunk));
    answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body: JSON.parse(read) }));
  });
  outgoing.on("error", reject);
  outgoing.end(text);
  return promise;
}

/** Collects events until the stream contains `text`. */
function eventsUntil(text: string): { opened: Promise<void>; read: Promise<string> } {
  const opened = Promise.withResolvers<void>();
  const read = Promise.withResolvers<string>();
  const outgoing = request(
    { socketPath: service.socket, path: "/v1/chats/agents/events", headers: { host: "chats" } },
    (answer) => {
      opened.resolve();
      let all = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => {
        all += chunk;
        if (!all.includes(text)) return;
        read.resolve(all);
        outgoing.destroy();
      });
      answer.on("error", () => {});
    },
  );
  outgoing.on("error", () => {});
  outgoing.end();
  return { opened: opened.promise, read: read.promise };
}

test("reports model installation on the agent event stream and supports removal", async () => {
  fake = startFakeSpeech(await fakeRuntimePackages());
  // Keep the socket path short enough for macOS.
  stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  service = await startChatsService({
    homePath: stateFolder,
    stateFolder,
    log: () => {},
    speech: {
      models: fake.models,
      detector: fake.detector,
      runtime: fake.runtime,
      platform: testPlatform,
      npmRegistry: fake.servers.npmUrl,
    },
  });
  const model = `/v1/chats/speech/models/${testModel}`;

  expect(
    (await send("POST", "/v1/chats/speech/models/missing/install", { fromScreen: true })).status,
  ).toBe(404);
  expect(
    (await send("POST", "/v1/chats/speech/models/Not%20an%20ID/install", { fromScreen: true }))
      .status,
  ).toBe(400);
  // Reject requests without `fromScreen: true` before starting a download.
  expect((await send("POST", `${model}/install`)).status).toBe(400);
  expect((await send("POST", `${model}/install`, { extra: true })).status).toBe(400);
  expect(fake.servers.requests).toEqual([]);

  const { opened, read } = eventsUntil('"install-ended"');
  await opened;
  const started = await send("POST", `${model}/install`, { fromScreen: true });
  expect(started).toMatchObject({ status: 200, body: { models: [{ state: "installing" }, {}] } });
  const events = await read;
  expect(events).toContain("event: speech-install\n");
  expect(events).toContain('"end":{"kind":"installed"}');
  expect(SpeechAnswerSchema.parse((await send("GET", "/v1/chats/speech")).body)).toMatchObject({
    inUse: testModel,
    models: [{ state: "installed" }, { state: "not-installed" }],
  });

  expect((await send("DELETE", `${model}/install`)).status).toBe(200);
  expect(await send("DELETE", model)).toMatchObject({
    status: 200,
    body: { inUse: null, models: [{ state: "not-installed" }, {}] },
  });
}, 30_000);
