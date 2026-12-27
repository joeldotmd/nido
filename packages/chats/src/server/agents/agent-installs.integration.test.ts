import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import type { AgentInstallEvent } from "../../contract";
import { clientInfo } from "../acp/test-agents";
import { ChatsRequestError } from "../threads/request-error";
import { installAdapter } from "./adapter-install";
import { AgentInstalls, type AgentInstallsOptions } from "./agent-installs";
import { readInstalledAdapters, recordInstalledAdapter } from "./installed-adapters";
import * as installedAdapters from "./installed-adapters";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
  type FakePackage,
  type FakeServers,
} from "./test-registries";

// Keep the original exports so the mock can call the real currentAdapter without calling itself.
const realInstalledAdapters = { ...installedAdapters };

const adapterName = "@sample-scope/sample-agent-acp";
const programName = "@sample-scope/sample-agent-program";

let packages: FakePackage[];
let folder: string;
let servers: FakeServers;

beforeAll(async () => {
  const fakeAgent = await bundledFakeAgent();
  packages = [
    await fakeAdapterPackage(adapterName, "3.1.0", fakeAgent, programName),
    await fakeAdapterPackage(adapterName, "3.2.0", "process.exit(3);\n", programName),
    await packPackage({ name: programName, version: "1.0.0" }, { "program.js": "" }),
  ];
});

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-installs-"));
  servers = startFakeServers(packages, registryFile("3.1.0"));
});

afterEach(async () => {
  await servers.stop();
  await rm(folder, { recursive: true, force: true });
});

function agentInstalls(options: Partial<AgentInstallsOptions> = {}): AgentInstalls {
  return new AgentInstalls({
    stateFolder: folder,
    clientInfo,
    programEnv: async () => ({}),
    registryUrl: servers.registryUrl,
    npmRegistry: servers.npmUrl,
    ...options,
  });
}

/** Waits, for up to 20 s, until `agentId`'s install has ended. */
async function ended(installs: AgentInstalls, agentId = "claude-code") {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const adapter = await installs.adapter(agentId);
    if (adapter?.state !== "installing") return adapter;
    if (Date.now() > deadline) throw new Error("The install didn't end.");
    await Bun.sleep(20);
  }
}

/** What `call` throws, as a `ChatsRequestError`'s code. */
async function refusal(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ChatsRequestError) return error.code;
    throw error;
  }
  throw new Error("It wasn't refused.");
}

/** The agent's folder's entries, such as `3.1.0` or a leftover `.install-…`. */
async function agentFolder(agentId = "claude-code"): Promise<string[]> {
  const where = path.dirname(chatsStatePlaces(folder).agentVersion(agentId, "0.0.0"));
  return readdir(where).catch(() => []);
}

/** A registry listing the fake adapter at `version` for Claude Code's entry. */
function registryFile(version: string) {
  return {
    version: "1.0.0",
    agents: [
      {
        id: "claude-acp",
        name: "Sample Agent",
        version,
        distribution: { npx: { package: `${adapterName}@${version}`, args: ["reply"] } },
      },
    ],
  };
}

/**
 * Puts a whole install of 3.1.0 in its version folder, then forgets it in `agents.json` and in the
 * servers' requests, for a test to record what it needs.
 */
async function installedFolder(): Promise<string> {
  const result = await installAdapter({
    stateFolder: folder,
    agentId: "claude-code",
    clientInfo,
    registryUrl: servers.registryUrl,
    npmRegistry: servers.npmUrl,
  });
  if (!result.ok) throw new Error(`The install failed: ${JSON.stringify(result.failure)}`);
  await rm(chatsStatePlaces(folder).agents);
  servers.requests.length = 0;
  return result.adapter.folder;
}

async function saveRegistry(registry: unknown): Promise<void> {
  const places = chatsStatePlaces(folder);
  await mkdir(path.dirname(places.registry), { recursive: true });
  await writeFile(places.registry, JSON.stringify(registry));
}

test("an agent with nothing recorded isn't installed, and has no listed version before a read", async () => {
  const installs = agentInstalls();
  expect(await installs.adapter("claude-code")).toEqual({
    state: "not-installed",
    version: null,
    listedVersion: null,
    installedAt: null,
    askedBy: null,
  });
});

test("only the version recorded in agents.json is installed, and the listed one is the saved copy's", async () => {
  const versionFolder = await installedFolder();
  await saveRegistry(registryFile("3.2.0"));
  const installs = agentInstalls();
  expect(await installs.adapter("claude-code")).toEqual({
    state: "not-installed",
    version: null,
    listedVersion: "3.2.0",
    installedAt: null,
    askedBy: null,
  });

  await recordInstalledAdapter(
    chatsStatePlaces(folder).agents,
    "claude-code",
    "3.1.0",
    "screen",
    new Date("2026-12-23T14:14:00Z"),
  );
  expect(await installs.adapter("claude-code")).toEqual({
    state: "installed",
    version: "3.1.0",
    listedVersion: "3.2.0",
    installedAt: "2026-12-23T14:14:00.000Z",
    askedBy: "screen",
  });
  // Read from the saved copy, never the network.
  expect(servers.requests).toEqual([]);

  // A recorded version whose folder Chats can't start isn't installed, so Install writes it again.
  await writeFile(
    path.join(versionFolder, "package.json"),
    JSON.stringify({ dependencies: { [adapterName]: "3.1.0" } }),
  );
  expect(await installs.adapter("claude-code")).toEqual({
    state: "not-installed",
    version: null,
    listedVersion: "3.2.0",
    installedAt: null,
    askedBy: null,
  });
  await rm(versionFolder, { recursive: true });
  expect((await installs.adapter("claude-code"))?.state).toBe("not-installed");
}, 30_000);

test("an agent off the supported list has no adapter: it runs as it is", async () => {
  await saveRegistry(registryFile("3.2.0"));
  expect(await agentInstalls().adapter("fake")).toBeNull();
});

test("installs the listed version, showing it as installing until it's done", async () => {
  const installs = agentInstalls();
  await installs.install("claude-code", "agent");
  expect((await installs.adapter("claude-code"))?.state).toBe("installing");
  expect(await ended(installs)).toMatchObject({
    state: "installed",
    version: "3.1.0",
    listedVersion: "3.1.0",
    askedBy: "agent",
  });
  expect((await agentFolder()).sort()).toEqual(["3.1.0", "options.json"]);
}, 30_000);

test("a read that starts while an install runs says it's installing, even when the install ends first", async () => {
  // Delay just this read's result until the install finishes. That reproduces a slow read of
  // agents.json without slowing down the install itself.
  const hold = Promise.withResolvers<void>();
  let holding = false;
  mock.module("./installed-adapters", () => ({
    ...realInstalledAdapters,
    currentAdapter: async (...args: Parameters<typeof realInstalledAdapters.currentAdapter>) => {
      const held = holding;
      const answer = await realInstalledAdapters.currentAdapter(...args);
      if (held) await hold.promise;
      return answer;
    },
  }));
  const installs = agentInstalls();
  const end = Promise.withResolvers<void>();
  installs.follow((event) => {
    if (event.type === "install-ended") end.resolve();
  });
  await installs.install("claude-code", "agent");
  holding = true;
  const reading = installs.adapter("claude-code");
  holding = false;
  await end.promise;
  hold.resolve();
  expect((await reading)?.state).toBe("installing");
  expect(await installs.adapter("claude-code")).toMatchObject({
    state: "installed",
    version: "3.1.0",
  });
}, 30_000);

test("a second request while one runs joins it, so the adapter downloads once", async () => {
  servers.tarballDelayMs = 300;
  const installs = agentInstalls();
  await Promise.all([
    installs.install("claude-code", "agent"),
    installs.install("claude-code", "agent"),
  ]);
  await ended(installs);
  const tarballs = servers.requests.filter((request) => request.startsWith("/tarballs/"));
  expect(tarballs.filter((request) => request.includes("sample-agent-acp"))).toHaveLength(1);
}, 30_000);

test("cancel stops the download and leaves nothing behind", async () => {
  servers.tarballDelayMs = 10_000;
  const installs = agentInstalls();
  await installs.install("claude-code", "agent");
  // Waits until Bun asks for the tarball, so the cancel stops a running step.
  const deadline = Date.now() + 10_000;
  while (!servers.requests.some((request) => request.startsWith("/tarballs/"))) {
    if (Date.now() > deadline) throw new Error("The download didn't start.");
    await Bun.sleep(20);
  }
  const started = Date.now();
  await installs.cancel("claude-code");
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(await installs.adapter("claude-code")).toMatchObject({
    state: "not-installed",
    version: null,
  });
  expect(await agentFolder()).toEqual([]);
  expect(await readInstalledAdapters(chatsStatePlaces(folder).agents)).toMatchObject({
    agents: {},
  });
}, 30_000);

test("cancel refuses an agent Chats doesn't install", async () => {
  expect(await refusal(agentInstalls().cancel("fake"))).toBe("agent-not-found");
});

test("cancel with nothing running does nothing", async () => {
  await agentInstalls().cancel("claude-code");
  expect(servers.requests).toEqual([]);
});

test("an agent off the supported list is refused, and nothing is asked for", async () => {
  expect(await refusal(agentInstalls().install("fake", "agent"))).toBe("agent-not-found");
  expect(servers.requests).toEqual([]);
});

test("an agent whose program is missing is refused before any download", async () => {
  const installs = agentInstalls({ programEnv: async () => null });
  let message = "";
  try {
    await installs.install("claude-code", "agent");
  } catch (error) {
    if (!(error instanceof ChatsRequestError)) throw error;
    expect(error.code).toBe("program-not-installed");
    message = error.message;
  }
  expect(message).toBe("Unable to install: `claude` isn't installed on this computer");
  expect(servers.requests).toEqual([]);
  expect((await installs.adapter("claude-code"))?.state).toBe("not-installed");
});

/** Follows `installs`, keeping every event, and waits for the end of an install. */
function follow(installs: AgentInstalls) {
  const events: AgentInstallEvent[] = [];
  let ended: (event: AgentInstallEvent) => void = () => {};
  const end = new Promise<AgentInstallEvent>((resolve) => (ended = resolve));
  const unfollow = installs.follow((event) => {
    events.push(event);
    if (event.type === "install-ended") ended(event);
  });
  return { events, end, unfollow };
}

/** The steps' kinds in order, each once, as a screen shows them. */
function stepKinds(events: readonly AgentInstallEvent[]): string[] {
  const kinds = events.map((event) =>
    event.type === "install-step" ? event.step.kind : `ended ${event.end.kind}`,
  );
  return kinds.filter((kind, index) => kind !== kinds[index - 1]);
}

test("sends each step in order with the version, then the end, to every follower", async () => {
  const installs = agentInstalls();
  const first = follow(installs);
  const second = follow(installs);
  await installs.install("claude-code", "agent");
  expect(await first.end).toMatchObject({
    type: "install-ended",
    agentId: "claude-code",
    end: { kind: "installed", version: "3.1.0" },
  });
  await second.end;
  expect(stepKinds(first.events)).toEqual(["downloading", "starting", "ended installed"]);
  expect(second.events).toEqual(first.events);

  const startedAt = new Set(first.events.map((event) => event.startedAt));
  expect(startedAt.size).toBe(1);
  const elapsed = first.events.map((event) => event.elapsedMs);
  expect(elapsed).toEqual([...elapsed].sort((a, b) => a - b));
  for (const event of first.events) {
    if (event.type === "install-step") expect(event.step).toHaveProperty("version", "3.1.0");
  }
  const starting = first.events.find(
    (event) => event.type === "install-step" && event.step.kind === "starting",
  );
  if (starting?.type !== "install-step" || starting.step.kind !== "starting") {
    throw new Error("No starting step.");
  }
  // The adapter's tarball and its program's, unpacked.
  expect(starting.step.bytes).toBeGreaterThan(0);
}, 30_000);

test("a follower that comes in during an install gets its latest step first", async () => {
  servers.tarballDelayMs = 1_000;
  const installs = agentInstalls();
  await installs.install("claude-code", "agent");
  const deadline = Date.now() + 10_000;
  while (!servers.requests.some((request) => request.startsWith("/tarballs/"))) {
    if (Date.now() > deadline) throw new Error("The download didn't start.");
    await Bun.sleep(20);
  }
  const late = follow(installs);
  expect(late.events[0]).toMatchObject({
    type: "install-step",
    step: { kind: "downloading", version: "3.1.0" },
  });
  await late.end;
}, 30_000);

test("an install already current ends at once, downloading nothing and saying nothing", async () => {
  const installs = agentInstalls();
  await installs.install("claude-code", "screen");
  await ended(installs);
  servers.requests.length = 0;
  const again = follow(installs);
  await installs.install("claude-code", "agent");
  expect((await ended(installs))?.askedBy).toBe("screen");
  // Nothing was installed, so no window hears of it: no step, and no end that says "installed".
  await Bun.sleep(100);
  expect(again.events).toEqual([]);
  expect(servers.requests.filter((request) => !request.endsWith("registry.json"))).toEqual([]);
}, 30_000);

test("a failure before the download sends its end alone", async () => {
  const installs = agentInstalls({ registryUrl: "http://127.0.0.1:9/registry.json" });
  const followed = follow(installs);
  await installs.install("claude-code", "agent");
  expect(await followed.end).toMatchObject({ end: { kind: "failed" } });
  expect(stepKinds(followed.events)).toEqual(["ended failed"]);
}, 30_000);

test("a canceled install ends as canceled", async () => {
  servers.tarballDelayMs = 10_000;
  const installs = agentInstalls();
  const followed = follow(installs);
  await installs.install("claude-code", "agent");
  const deadline = Date.now() + 10_000;
  while (!servers.requests.some((request) => request.startsWith("/tarballs/"))) {
    if (Date.now() > deadline) throw new Error("The download didn't start.");
    await Bun.sleep(20);
  }
  await installs.cancel("claude-code");
  expect(await followed.end).toMatchObject({ end: { kind: "canceled" } });
}, 30_000);

test.each([
  [
    "unreachable",
    "a registry that doesn't answer, with no saved copy",
    (_servers: FakeServers) => ({ registryUrl: "http://127.0.0.1:9/registry.json" }),
  ],
  [
    "integrity",
    "a tarball that doesn't match its hash",
    (fake: FakeServers) => {
      fake.tampered.add(adapterName);
      return {};
    },
  ],
  [
    "version-missing",
    "a listed version npm doesn't have",
    (fake: FakeServers) => {
      fake.registry = registryFile("9.9.9");
      return {};
    },
  ],
  [
    "start-check",
    "an adapter that doesn't start",
    (fake: FakeServers) => {
      fake.registry = registryFile("3.2.0");
      return {};
    },
  ],
  [
    "not-listed",
    "a registry without the agent",
    (fake: FakeServers) => {
      fake.registry = { version: "1.0.0", agents: [] };
      return {};
    },
  ],
])(
  "ends as failed with %s for %s",
  async (reason, _what, arrange) => {
    const installs = agentInstalls(arrange(servers));
    const followed = follow(installs);
    await installs.install("claude-code", "agent");
    expect(await followed.end).toMatchObject({ end: { kind: "failed", reason } });
    expect(await agentFolder()).toEqual([]);
    expect((await installs.adapter("claude-code"))?.state).toBe("not-installed");
  },
  30_000,
);

test("a version recorded before who asked was kept shows no asker", async () => {
  await installedFolder();
  const places = chatsStatePlaces(folder);
  await mkdir(path.dirname(places.agents), { recursive: true });
  const record = { version: "3.1.0", installedAt: "2026-12-20T09:00:00.000Z" };
  await writeFile(
    places.agents,
    JSON.stringify({
      version: 1,
      agents: { "claude-code": { current: "3.1.0", installed: [record] } },
    }),
  );
  expect(await agentInstalls().adapter("claude-code")).toMatchObject({
    state: "installed",
    version: "3.1.0",
    installedAt: "2026-12-20T09:00:00.000Z",
    askedBy: null,
  });
}, 30_000);
