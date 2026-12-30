import { afterEach, expect, test } from "bun:test";
import { request } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatsLimits, DictationStartedSchema, SpeechAnswerSchema } from "@nido/chats/contract";
import {
  fakeRuntimePackages,
  standInSpeechProgram,
  startFakeSpeech,
  otherModel,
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
  const bytes = body instanceof Uint8Array ? body : null;
  const text = bytes ?? (body === undefined ? undefined : JSON.stringify(body));
  const headers = {
    host: "chats",
    ...(text && { "content-type": bytes ? "application/octet-stream" : "application/json" }),
    ...(bytes && { "content-length": bytes.length }),
  };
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

async function startService(): Promise<void> {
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
    speechProcess: { program: standInSpeechProgram },
  });
}

test("reports model installation on the agent event stream and supports removal", async () => {
  await startService();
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

test("previews words after the first pause and makes them final on stop", async () => {
  await startService();
  const dictations = "/v1/chats/speech/dictations";
  const code = (answer: { body: unknown }) =>
    (answer.body as { error: { code: string } }).error.code;
  const refused = await send("POST", dictations);
  expect(refused.status).toBe(409);
  expect(code(refused)).toBe("speech-model-not-installed");

  const { opened, read } = eventsUntil('"install-ended"');
  await opened;
  const model = `/v1/chats/speech/models/${testModel}`;
  await send("POST", `${model}/install`, { fromScreen: true });
  await read;

  const started = await send("POST", dictations);
  expect(started.status).toBe(200);
  const { id } = DictationStartedSchema.parse(started.body);
  const spoken = new Uint8Array(new Int16Array(1_024).fill(9).buffer);
  const sound = (bytes: Uint8Array) => send("POST", `${dictations}/${id}/sound`, bytes);
  expect(await sound(spoken)).toEqual({ status: 200, body: { text: "", tail: "" } });
  expect(await sound(new Uint8Array(8_000))).toEqual({
    status: 200,
    body: { text: "1024 samples", tail: "" },
  });
  expect((await sound(new Uint8Array(3))).status).toBe(400);
  expect(await sound(spoken)).toEqual({ status: 200, body: { text: "", tail: "1024 samples" } });
  expect(await send("POST", `${dictations}/${id}/finish`)).toEqual({
    status: 200,
    body: { text: "1024 samples", tail: "" },
  });
  const ended = await sound(spoken);
  expect(ended.status).toBe(409);
  expect(code(ended)).toBe("dictation-stopped");
  expect((await sound(new Uint8Array(ChatsLimits.speechSoundBytes + 2))).status).toBe(413);

  // Only timings belong in state.json. Sound and text stay out of it.
  // The finish route returns the text before saving the last timing so a slow write
  // can't delay the response. Wait for the second timing before checking the file.
  const readState = async () =>
    JSON.parse(await readFile(join(stateFolder, "speech", "state.json"), "utf8"));
  let state = await readState();
  for (let tries = 0; tries < 100 && state.decodes[testModel]?.length !== 2; tries += 1) {
    await Bun.sleep(20);
    state = await readState();
  }
  expect(state).toMatchObject({ inUse: testModel });
  expect(state.decodes[testModel]).toHaveLength(2);
  expect(state.decodes[testModel][0]).toEqual({
    soundMs: expect.any(Number),
    ms: expect.any(Number),
  });

  const again = DictationStartedSchema.parse((await send("POST", dictations)).body).id;
  expect((await send("DELETE", `${dictations}/${again}`)).status).toBe(200);
  expect(code(await send("POST", `${dictations}/${again}/finish`))).toBe("dictation-stopped");
  expect((await send("DELETE", `${dictations}/not-an-id`)).status).toBe(400);

  // Switching models stops dictations on the previous model.
  const other = `/v1/chats/speech/models/${otherModel}`;
  expect(code(await send("POST", `${other}/use`))).toBe("speech-model-not-installed");
  const second = eventsUntil('"install-ended"');
  await second.opened;
  await send("POST", `${other}/install`, { fromScreen: true });
  await second.read;
  const switched = DictationStartedSchema.parse((await send("POST", dictations)).body).id;
  expect(await send("POST", `${other}/use`)).toMatchObject({
    status: 200,
    body: { inUse: otherModel },
  });
  expect(code(await send("POST", `${dictations}/${switched}/finish`))).toBe("dictation-stopped");
  expect((await send("POST", `${model}/use`)).status).toBe(200);

  // Removing the active model also ends dictations that use it.
  const removed = DictationStartedSchema.parse((await send("POST", dictations)).body).id;
  await send("DELETE", model);
  expect(code(await send("POST", `${dictations}/${removed}/finish`))).toBe("dictation-stopped");
}, 30_000);
