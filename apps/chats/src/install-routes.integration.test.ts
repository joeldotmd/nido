import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { request } from "node:http";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isAgentListAnswer } from "@nido/chats/contract/guards";
import { chatsStatePlaces } from "@nido/core";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
  type FakePackage,
  type FakeServers,
} from "@nido/chats/testing";
import type { ChatsServiceAgent } from "./agents.js";
import { startChatsService, type ChatsService } from "./service.js";

const adapterName = "@sample-scope/sample-agent-acp";
const programName = "@sample-scope/sample-agent-program";

let packages: FakePackage[];
let servers: FakeServers;
const folders: string[] = [];
const services: ChatsService[] = [];

beforeAll(async () => {
  const fakeAgent = await bundledFakeAgent();
  packages = [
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
});

afterAll(() => servers.stop());

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.stop()));
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
  servers.requests.length = 0;
  servers.tarballDelayMs = 0;
});

/** An agent Chats can install. Its program is there unless `programEnv` says otherwise. */
function installable(programEnv: ChatsServiceAgent["programEnv"]): ChatsServiceAgent {
  return {
    id: "claude-code",
    agent: {
      name: "Claude Agent",
      start: () => Promise.reject(new Error("Not run here.")),
      answers: { "allow-once": "allow-once", deny: "reject" },
    },
    summary: async () => ({
      id: "claude-code",
      name: "Claude Agent",
      programName: "Claude Code",
      version: null,
      status: "ready",
    }),
    programEnv,
  };
}

const other: ChatsServiceAgent = {
  ...installable(async () => ({})),
  id: "other",
  summary: async () => ({
    id: "other",
    name: "Other",
    programName: "Other",
    version: null,
    status: "ready",
  }),
};

/** A service, in a short temporary state folder so its socket's path stays under macOS's limit. */
async function start(agent = installable(async () => ({}))) {
  const stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  folders.push(stateFolder);
  const service = await startChatsService({
    homePath: stateFolder,
    stateFolder,
    agents: [agent, other],
    log: () => {},
    installs: { registryUrl: servers.registryUrl, npmRegistry: servers.npmUrl },
  });
  services.push(service);
  return { service, stateFolder };
}

/** Sends a request over the service's socket and reads its JSON answer. */
function send(
  socket: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { host: "chats" };
    if (text !== undefined) headers["content-type"] = "application/json";
    const outgoing = request({ socketPath: socket, method, path, headers }, (answer) => {
      let read = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => (read += chunk));
      answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body: JSON.parse(read) }));
      answer.on("error", reject);
    });
    outgoing.on("error", reject);
    outgoing.end(text);
  });
}

const install = "/v1/chats/agents/claude-code/install";

/** `claude-code`'s adapter in the agents list, once it no longer reads `installing`. */
async function settled(socket: string) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const { body } = await send(socket, "GET", "/v1/chats/agents");
    if (!isAgentListAnswer(body)) throw new Error("The agents list doesn't read.");
    const adapter = body.agents.find(({ id }) => id === "claude-code")?.adapter;
    if (adapter && adapter.state !== "installing") return adapter;
    if (Date.now() > deadline) throw new Error("The install didn't end.");
    await Bun.sleep(20);
  }
}

test("installs on request, answering once it downloads, and the list shows the installed version", async () => {
  const { service } = await start();
  const answer = await send(service.socket, "POST", install, { fromScreen: true });
  expect(answer).toEqual({
    status: 200,
    body: {
      adapter: {
        state: "installing",
        version: null,
        listedVersion: "3.1.0",
        installedAt: null,
        askedBy: null,
      },
    },
  });
  const adapter = await settled(service.socket);
  expect(adapter).toMatchObject({
    state: "installed",
    version: "3.1.0",
    listedVersion: "3.1.0",
    askedBy: "screen",
  });
  expect(Date.now() - Date.parse(adapter.installedAt ?? "")).toBeLessThan(60_000);
}, 30_000);

test("answers installed to an Install that finds the listed version already in place", async () => {
  const { service } = await start();
  await send(service.socket, "POST", install, { fromScreen: true });
  await settled(service.socket);
  servers.requests.length = 0;
  // No event follows such an install, so the answer is how the window that asked learns it ended.
  for (let round = 0; round < 3; round++) {
    const again = await send(service.socket, "POST", install, { fromScreen: true });
    expect(again).toMatchObject({
      status: 200,
      body: { adapter: { state: "installed", version: "3.1.0", askedBy: "screen" } },
    });
  }
  expect(servers.requests.filter((path) => !path.endsWith("registry.json"))).toEqual([]);
}, 30_000);

test("records a request without the screens' mark as an agent's", async () => {
  const { service } = await start();
  await send(service.socket, "POST", install);
  expect(await settled(service.socket)).toMatchObject({ state: "installed", askedBy: "agent" });
}, 30_000);

test("cancel answers once the install has stopped and left nothing behind", async () => {
  servers.tarballDelayMs = 10_000;
  const { service, stateFolder } = await start();
  await send(service.socket, "POST", install, {});
  const deadline = Date.now() + 10_000;
  while (!servers.requests.some((path) => path.startsWith("/tarballs/"))) {
    if (Date.now() > deadline) throw new Error("The download didn't start.");
    await Bun.sleep(20);
  }
  const canceled = await send(service.socket, "DELETE", install);
  expect(canceled).toMatchObject({ status: 200, body: { adapter: { state: "not-installed" } } });
  const agentFolder = dirname(chatsStatePlaces(stateFolder).agentVersion("claude-code", "0.0.0"));
  expect(await readdir(agentFolder).catch(() => [])).toEqual([]);
}, 30_000);

test("refuses an agent it doesn't have, or can't install, and a body it can't read", async () => {
  const { service } = await start();
  const refused = (path: string, body: unknown = {}) => send(service.socket, "POST", path, body);
  expect(await refused("/v1/chats/agents/nobody/install")).toMatchObject({
    status: 400,
    body: { error: { code: "agent-not-found" } },
  });
  expect(await refused("/v1/chats/agents/other/install")).toMatchObject({
    status: 400,
    body: { error: { code: "agent-not-found" } },
  });
  expect(await send(service.socket, "DELETE", "/v1/chats/agents/other/install")).toMatchObject({
    status: 400,
    body: { error: { code: "agent-not-found" } },
  });
  expect(await refused("/v1/chats/agents/Not%20an%20ID/install")).toMatchObject({
    status: 400,
    body: { error: { code: "invalid-request" } },
  });
  for (const body of [{ extra: true }, { fromScreen: false }, { fromScreen: "yes" }]) {
    expect(await refused(install, body)).toMatchObject({
      status: 400,
      body: { error: { code: "invalid-request" } },
    });
  }
  expect(servers.requests).toEqual([]);
});

test("lists the agents without reading the registry, even with no saved copy", async () => {
  const { service } = await start();
  for (let list = 0; list < 3; list++) {
    expect(await send(service.socket, "GET", "/v1/chats/agents")).toMatchObject({ status: 200 });
  }
  // Long enough for a read started in the background to reach the server.
  await Bun.sleep(300);
  expect(servers.requests).toEqual([]);
});

test("refuses, before any download, an agent whose program is missing", async () => {
  const { service } = await start(installable(async () => null));
  expect(await send(service.socket, "POST", install, {})).toEqual({
    status: 409,
    body: {
      error: {
        code: "program-not-installed",
        message: "Unable to install: `claude` isn't installed on this computer",
      },
    },
  });
  expect(servers.requests).toEqual([]);
});

test("removes folders left by an install that was stopped, and keeps installed versions", async () => {
  const stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  folders.push(stateFolder);
  const places = chatsStatePlaces(stateFolder);
  const agentFolder = dirname(places.agentVersion("claude-code", "0.0.0"));
  await mkdir(join(agentFolder, ".install-a1b2c3", "node_modules"), { recursive: true });
  await writeFile(join(agentFolder, ".install-a1b2c3", "package.json"), "{}");
  await mkdir(join(agentFolder, "3.1.0"), { recursive: true });
  const otherFolder = dirname(places.agentVersion("other", "0.0.0"));
  await mkdir(join(otherFolder, ".install-d4e5f6"), { recursive: true });

  services.push(
    await startChatsService({ homePath: stateFolder, stateFolder, agents: [], log: () => {} }),
  );
  expect(await readdir(agentFolder)).toEqual(["3.1.0"]);
  expect(await readdir(otherFolder)).toEqual([]);
});
