import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { startFakeChatsService, type FakeChatsService } from "./testing/fake-chats-service.js";

let dir: string;
let stateFolder: string;
let service: FakeChatsService;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-favorites-"));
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

/** Wait for the stream to open before saving so the test can't miss the event. */
async function nextFavorites(): Promise<{ event: Promise<string> }> {
  const opened = Promise.withResolvers<{ event: Promise<string> }>();
  const event = Promise.withResolvers<string>();
  const request = get(
    { socketPath: service.socket, path: "/v1/chats/agents/events", headers: { host: "chats" } },
    (answer) => {
      let read = "";
      answer.setEncoding("utf8");
      answer.on("error", () => {});
      answer.on("data", (chunk: string) => {
        read += chunk;
        opened.resolve({ event: event.promise });
        const found = /event: favorites\ndata: (.*)\n\n/.exec(read);
        if (!found) return;
        event.resolve(found[1] ?? "");
        request.destroy();
      });
    },
  );
  request.on("error", () => {});
  return opened.promise;
}

test("lists favorites and sends the updated list when a choice is saved", async () => {
  const url = "/v1/chats/favorites";
  const list = async () => (await app.inject({ method: "GET", url })).json<unknown>();
  const put = (payload: object) => app.inject({ method: "PUT", url, payload });
  const choice = { agent: "fake", model: "default", effort: "low" };
  expect(await list()).toEqual({ favorites: [] });

  const { event } = await nextFavorites();
  const added = await put({ choice, saved: true });
  expect(added.statusCode).toBe(200);
  expect(added.json<unknown>()).toEqual({ favorites: [choice] });
  expect(JSON.parse(await event)).toEqual({ favorites: [choice] });
  expect((await put({ choice, saved: true })).json<unknown>()).toEqual({ favorites: [choice] });
  expect(await list()).toEqual({ favorites: [choice] });

  expect((await put({ choice })).statusCode).toBe(400);
  expect((await put({ choice: { agent: "fake" }, saved: true })).statusCode).toBe(400);
  const unknown = await put({ choice: { ...choice, agent: "missing" }, saved: true });
  expect(unknown.json()).toMatchObject({ error: { code: "agent-not-found" } });

  expect((await put({ choice, saved: false })).json<unknown>()).toEqual({ favorites: [] });
  await service.stop();
  expect((await app.inject({ method: "GET", url })).statusCode).toBe(503);
});
