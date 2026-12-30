import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatsLimits, SpeechAnswerSchema } from "@nido/chats/contract";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { startFakeChatsService, type FakeChatsService } from "./testing/fake-chats-service.js";

// This service uses the real catalog. A valid install request would download the model.
let dir: string;
let stateFolder: string;
let service: FakeChatsService;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-speech-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  // Keep the socket path short enough for macOS.
  stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  service = await startFakeChatsService(home.homePath, stateFolder);
  app = await createSignedInApp({ homePath: home.homePath, chatsSocket: service.socket });
}, 30_000);

afterAll(async () => {
  await app.close();
  await service.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  await rm(stateFolder, { recursive: true, force: true, maxRetries: 5 });
});

test("forwards speech requests and returns 503 when Chats is offline", async () => {
  const models = "/v1/chats/speech/models";
  const list = await app.inject({ method: "GET", url: "/v1/chats/speech" });
  expect(list.statusCode).toBe(200);
  const { inUse, models: listed } = SpeechAnswerSchema.parse(list.json());
  expect(inUse).toBeNull();
  const id = listed[0]?.id;

  for (const url of [`${models}/${id}/install`, `${models}/${id}`]) {
    const answer = await app.inject({ method: "DELETE", url });
    expect(answer.statusCode).toBe(200);
    expect(answer.json<unknown>()).toEqual(list.json());
  }
  const post = (url: string, payload: object = {}) => app.inject({ method: "POST", url, payload });
  const missing = await post(`${models}/missing/install`, { fromScreen: true });
  expect(missing.statusCode).toBe(404);
  expect(missing.json()).toMatchObject({ error: { code: "speech-model-not-found" } });
  expect((await post(`${models}/Not%20an%20ID/install`)).statusCode).toBe(400);
  const unused = await post(`${models}/${id}/use`);
  expect(unused.statusCode).toBe(409);
  expect(unused.json()).toMatchObject({ error: { code: "speech-model-not-installed" } });
  expect((await post(`${models}/${id}/install`)).statusCode).toBe(400);
  expect((await post(`${models}/${id}/install`, { extra: true })).statusCode).toBe(400);

  const dictations = "/v1/chats/speech/dictations";
  const refused = await post(dictations);
  expect(refused.statusCode).toBe(409);
  expect(refused.json()).toMatchObject({ error: { code: "speech-model-not-installed" } });
  const dictation = `${dictations}/${crypto.randomUUID()}`;
  const sound = (url: string, bytes: number, type = "application/octet-stream") =>
    app.inject({
      method: "POST",
      url: `${url}/sound`,
      payload: Buffer.alloc(bytes),
      headers: { "content-type": type },
    });
  for (const answer of [await sound(dictation, 8_000), await post(`${dictation}/finish`)]) {
    expect(answer.statusCode).toBe(409);
    expect(answer.json()).toMatchObject({ error: { code: "dictation-stopped" } });
  }
  expect((await app.inject({ method: "DELETE", url: dictation })).json<unknown>()).toEqual({
    text: "",
    tail: "",
  });
  expect((await sound(dictation, ChatsLimits.speechSoundBytes + 2)).statusCode).toBe(413);
  expect((await sound(`${dictations}/not-an-id`, 8_000)).statusCode).toBe(400);

  await service.stop();
  expect((await app.inject({ method: "GET", url: "/v1/chats/speech" })).statusCode).toBe(503);
  expect((await post(dictations)).statusCode).toBe(503);
});
