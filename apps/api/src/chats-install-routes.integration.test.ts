import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentListAnswer } from "@nido/chats/contract/guards";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
  type FakeServers,
} from "@nido/chats/testing";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createApiApp } from "./app.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";
import { startFakeChatsService, type FakeChatsService } from "./testing/fake-chats-service.js";

const adapterName = "@sample-scope/sample-agent-acp";
const programName = "@sample-scope/sample-agent-program";
const install = "/v1/chats/agents/claude-code/install";

describe("Chats install routes, with the service, a fake ACP Registry and a fake npm", () => {
  let dir: string;
  let stateFolder: string;
  let servers: FakeServers;
  let service: FakeChatsService;
  let app: FastifyInstance;
  let nestId: string;
  let work: string;

  beforeAll(async () => {
    const fakeAgent = await bundledFakeAgent();
    const packages = [
      await fakeAdapterPackage(adapterName, "3.1.0", fakeAgent, programName),
      await packPackage({ name: programName, version: "1.0.0" }, { "program.js": "" }),
    ];
    servers = startFakeServers(packages, {
      version: "1.0.0",
      agents: [
        {
          id: "claude-acp",
          name: "Sample Agent",
          version: "3.1.0",
          distribution: { npx: { package: `${adapterName}@3.1.0`, args: ["reply"] } },
        },
      ],
    });
    dir = await mkdtemp(join(tmpdir(), "nido-api-installs-"));
    const home = await buildSampleHome(dir, { variant: "demo" });
    nestId = home.nests[0]!.id;
    work = join(dir, "work");
    await mkdir(work);
    // Short, so the socket's path stays under macOS's limit.
    stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
    service = await startFakeChatsService(home.homePath, stateFolder, {
      installFrom: { registryUrl: servers.registryUrl, npmUrl: servers.npmUrl },
    });
    app = await createApiApp({ homePath: home.homePath, chatsSocket: service.socket });
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await service.stop();
    await servers.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    await rm(stateFolder, { recursive: true, force: true, maxRetries: 5 });
  });

  test("refuses an agent it can't install and a request it can't read, asking for nothing", async () => {
    const post = (url: string, payload: object = {}) =>
      app.inject({ method: "POST", url, payload });
    const fake = await post("/v1/chats/agents/fake/install");
    expect(fake.statusCode).toBe(400);
    expect(fake.json()).toMatchObject({ error: { code: "agent-not-found" } });
    expect((await post("/v1/chats/agents/Not%20an%20ID/install")).statusCode).toBe(400);
    expect((await post(install, { extra: true })).statusCode).toBe(400);
    expect(servers.requests).toEqual([]);
  });

  test("a message to an agent with no adapter downloads nothing", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/v1/nests/${nestId}/chats/threads`,
      payload: {
        folder: work,
        choice: { agent: "claude-code", model: null, effort: null, mode: null },
        message: { key: "message-key-0001", text: "Hello" },
      },
    });
    expect(created.statusCode).toBe(200);
    // The reply fails to start; give it the time a start takes.
    await Bun.sleep(500);
    expect(servers.requests).toEqual([]);
  });

  test("passes an install on, its steps as events, and a cancel with nothing running", async () => {
    const events = await openEventStream(`${await listenLocally(app)}/v1/chats/agents/events`);
    expect(events.response.status).toBe(200);
    expect(events.response.headers.get("content-type")).toContain("text/event-stream");
    const started = await app.inject({ method: "POST", url: install, payload: {} });
    expect(started.statusCode).toBe(200);
    expect(started.json<unknown>()).toEqual({
      adapter: {
        state: "installing",
        version: null,
        listedVersion: "3.1.0",
        installedAt: null,
        askedBy: null,
      },
    });
    const steps = await events.readUntil('"install-ended"');
    await events.cancel();
    const kinds = [...steps.matchAll(/"kind":"([a-z-]+)"/g)].map(([, kind]) => kind);
    // An install is announced once it downloads.
    expect(kinds[0]).toBe("downloading");
    expect(kinds.at(-2)).toBe("starting");
    expect(kinds.at(-1)).toBe("installed");
    expect(steps).toContain('"version":"3.1.0"');
    expect(steps).toContain('"askedBy":"agent"');
    expect(steps).not.toContain('"askedBy":"screen"');

    const deadline = Date.now() + 20_000;
    for (;;) {
      const list = (await app.inject({ method: "GET", url: "/v1/chats/agents" })).json<unknown>();
      if (!isAgentListAnswer(list)) throw new Error("The agents list doesn't read.");
      const adapter = list.agents.find(({ id }) => id === "claude-code")?.adapter;
      if (adapter?.state === "installed") {
        expect(adapter).toMatchObject({
          state: "installed",
          version: "3.1.0",
          listedVersion: "3.1.0",
          askedBy: "agent",
        });
        break;
      }
      if (Date.now() > deadline) throw new Error("The install didn't end.");
      await Bun.sleep(50);
    }

    const canceled = await app.inject({ method: "DELETE", url: install });
    expect(canceled.statusCode).toBe(200);
    expect(canceled.json<unknown>()).toMatchObject({
      adapter: { state: "installed", version: "3.1.0", listedVersion: "3.1.0", askedBy: "agent" },
    });
  }, 30_000);
});
