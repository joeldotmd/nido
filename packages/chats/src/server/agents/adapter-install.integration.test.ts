import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { clientInfo } from "../acp/test-agents";
import {
  installAdapter,
  installedAdapterCommand,
  type InstallAdapterOptions,
} from "./adapter-install";
import { readAgentOptions } from "./agent-options";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
  tarballPath,
  type FakePackage,
  type FakeServers,
} from "./test-registries";

const adapterName = "@sample-scope/sample-agent-acp";
const programName = "@sample-scope/sample-agent-program";

let adapter: FakePackage;
let program: FakePackage;
/** Adapters that fail the start check: one exits at once, one speaks protocol version 99. */
let exits: FakePackage;
let otherProtocol: FakePackage;
/** The fake agent, first writing the home and settings folders it got to `SAMPLE_REPORT`. */
let reporting: FakePackage;
let folder: string;
let servers: FakeServers;

/** A registry listing the fake adapter at `version` for Claude Code's entry, plus another agent. */
function registryFile(version = "3.1.0") {
  return {
    version: "1.0.0",
    agents: [
      {
        id: "claude-acp",
        name: "Sample Agent",
        version,
        distribution: { npx: { package: `${adapterName}@${version}`, args: ["reply"] } },
      },
      {
        id: "other-acp",
        name: "Other Agent",
        version: "1.0.0",
        distribution: { npx: { package: `${adapterName}@3.1.0` } },
      },
    ],
  };
}

beforeAll(async () => {
  const fakeAgent = await bundledFakeAgent();
  adapter = await fakeAdapterPackage(adapterName, "3.1.0", fakeAgent, programName);
  program = await packPackage({ name: programName, version: "1.0.0" }, { "program.js": "" });
  exits = await fakeAdapterPackage(adapterName, "3.2.0", "process.exit(3);\n", programName);
  otherProtocol = await fakeAdapterPackage(adapterName, "3.3.0", answersProtocol99, programName);
  const report = `require("node:fs").writeFileSync(process.env.SAMPLE_REPORT, JSON.stringify({ home: process.env.HOME, settings: process.env.CLAUDE_CONFIG_DIR }));\n`;
  reporting = await fakeAdapterPackage(adapterName, "3.4.0", report + fakeAgent, programName);
});

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chats-install-"));
  servers = startFakeServers([adapter, exits, otherProtocol, reporting, program], registryFile());
});

afterEach(async () => {
  await servers.stop();
  await rm(folder, { recursive: true, force: true });
});

function install(options: Partial<InstallAdapterOptions> = {}) {
  return installAdapter({
    stateFolder: folder,
    agentId: "claude-code",
    clientInfo,
    registryUrl: servers.registryUrl,
    npmRegistry: servers.npmUrl,
    ...options,
  });
}

/** Answers `initialize` with protocol version 99, which Chats doesn't speak. */
const answersProtocol99 = `
let text = "";
process.stdin.on("data", (chunk) => {
  text += chunk;
  for (let end = text.indexOf("\\n"); end >= 0; end = text.indexOf("\\n")) {
    const message = JSON.parse(text.slice(0, end));
    text = text.slice(end + 1);
    const result = { protocolVersion: 99, agentCapabilities: {}, authMethods: [] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
});
`;

const places = () => chatsStatePlaces(folder);
const agentFolder = () => path.dirname(places().agentVersion("claude-code", "3.1.0"));
const tarballRequests = () =>
  servers.requests.filter((request) => request.startsWith("/tarballs/"));

test("installs the version the registry lists into the agent's folder, and records it", async () => {
  const result = await install();
  const target = places().agentVersion("claude-code", "3.1.0");
  const programFile = path.join(target, "node_modules", adapterName, "main.js");

  expect(result).toEqual({
    ok: true,
    adapter: {
      agentId: "claude-code",
      version: "3.1.0",
      folder: target,
      command: { command: process.execPath, args: [programFile, "reply"], env: {} },
    },
  });
  expect((await readdir(agentFolder())).sort()).toEqual(["3.1.0", "options.json"]);
  // The first chat can use the models and effort levels from the startup check.
  expect((await readAgentOptions(folder, "claude-code"))?.models[0]).toMatchObject({
    id: "default",
    efforts: [{ id: "low" }, { id: "medium" }],
  });
  expect((await readdir(target)).sort()).toEqual(["bun.lock", "node_modules", "package.json"]);
  const record = JSON.parse(await readFile(places().agents, "utf8"));
  expect(record).toEqual({
    version: 1,
    agents: {
      "claude-code": {
        current: "3.1.0",
        installed: [{ version: "3.1.0", installedAt: expect.any(String), askedBy: "agent" }],
      },
    },
  });
});

test("never downloads the adapter's optional package, nor runs its install script", async () => {
  expect((await install()).ok).toBe(true);
  expect(tarballRequests()).toEqual([`/${tarballPath(adapter)}`]);
  const adapterFolder = path.join(places().agentVersion("claude-code", "3.1.0"), "node_modules");
  expect(await readdir(path.join(adapterFolder, adapterName))).not.toContain("postinstall-ran");
  const installedPackages = await readdir(
    path.join(places().agentVersion("claude-code", "3.1.0"), "node_modules", "@sample-scope"),
  );
  expect(installedPackages).toEqual(["sample-agent-acp"]);
});

test("refuses a download that doesn't match npm's hash, and leaves nothing", async () => {
  servers.tampered.add(adapterName);

  expect(await install()).toEqual({ ok: false, failure: { kind: "integrity" } });
  expect(await readdir(agentFolder())).toEqual([]);
  expect((await readdir(path.dirname(places().agents))).sort()).toEqual([
    "claude-code",
    "registry.json",
  ]);
});

test("starts the current version from its folder, as its registry entry said", async () => {
  expect(await installedAdapterCommand(folder, "claude-code")).toBeNull();
  const result = await install();
  if (!result.ok) throw new Error(`The install failed: ${JSON.stringify(result.failure)}`);

  // Whatever the registry lists later, the installed version keeps its own entry's args.
  servers.registry = registryFile("3.4.0");
  expect(await installedAdapterCommand(folder, "claude-code")).toEqual(result.adapter.command);
  expect(await installedAdapterCommand(folder, "other-agent")).toBeNull();

  // A folder that isn't a whole install isn't started.
  const manifest = path.join(result.adapter.folder, "package.json");
  await writeFile(manifest, JSON.stringify({ dependencies: { [adapterName]: "3.1.0" } }));
  expect(await installedAdapterCommand(folder, "claude-code")).toBeNull();
  await rm(result.adapter.folder, { recursive: true });
  expect(await installedAdapterCommand(folder, "claude-code")).toBeNull();
});

test("uses the installed adapter without downloading it again", async () => {
  const first = await install();
  const asked = tarballRequests().length;

  expect(await install()).toEqual(first);
  expect(tarballRequests().length).toBe(asked);
});

test("installs again over a folder it can't start, such as one written without start settings", async () => {
  const first = await install();
  if (!first.ok) throw new Error(`The install failed: ${JSON.stringify(first.failure)}`);
  const manifest = path.join(first.adapter.folder, "package.json");
  // As installs before the folder kept its entry's args and env wrote it.
  await writeFile(manifest, JSON.stringify({ dependencies: { [adapterName]: "3.1.0" } }));
  expect(await installedAdapterCommand(folder, "claude-code")).toBeNull();

  const again = await install({ askedBy: "screen" });
  expect(again).toEqual(first);
  expect(tarballRequests().length).toBe(2);
  expect(await installedAdapterCommand(folder, "claude-code")).toEqual(first.adapter.command);

  // A version folder deleted by hand is written again too.
  await rm(first.adapter.folder, { recursive: true });
  expect(await install()).toEqual(first);
  expect(tarballRequests().length).toBe(3);
}, 30_000);

test("installs once when asked twice at the same time", async () => {
  const [first, second] = await Promise.all([install(), install()]);

  expect(first.ok).toBe(true);
  expect(second).toEqual(first);
  expect(tarballRequests()).toEqual([`/${tarballPath(adapter)}`]);
});

test("refuses an agent Chats doesn't support, before asking the network", async () => {
  expect(await install({ agentId: "other-acp" })).toEqual({
    ok: false,
    failure: { kind: "not-supported" },
  });
  expect(servers.requests).toEqual([]);
});

test("refuses an entry that doesn't name one exact version", async () => {
  servers.registry = {
    version: "1.0.0",
    agents: [
      {
        id: "claude-acp",
        name: "Sample Agent",
        version: "3.1.0",
        distribution: { npx: { package: `${adapterName}@latest` } },
      },
    ],
  };

  expect(await install()).toEqual({
    ok: false,
    failure: { kind: "entry-refused", reason: "not-exact-version" },
  });
  expect(tarballRequests()).toEqual([]);
});

test("says so when npm lacks the listed version", async () => {
  servers.registry = registryFile("9.9.9");

  expect(await install()).toEqual({ ok: false, failure: { kind: "version-missing" } });
  expect(await readdir(agentFolder())).toEqual([]);
});

test("says so when the download server can't be reached", async () => {
  const offline = startFakeServers([], null);
  await offline.stop();

  expect(await install({ npmRegistry: offline.npmUrl })).toEqual({
    ok: false,
    failure: { kind: "unreachable" },
  });
  expect(await readdir(agentFolder())).toEqual([]);
});

test("says so when offline with nothing saved", async () => {
  await servers.stop();

  expect(await install()).toEqual({
    ok: false,
    failure: { kind: "registry", failure: { kind: "unreachable" } },
  });
});

test("stops a step that takes too long, and leaves nothing", async () => {
  servers.tarballDelayMs = 5000;

  expect(await install({ stepTimeoutMs: 1000 })).toEqual({
    ok: false,
    failure: { kind: "timeout" },
  });
  expect(await readdir(agentFolder())).toEqual([]);
});

test("doesn't install an adapter that fails the start check", async () => {
  for (const version of ["3.2.0", "3.3.0"]) {
    servers.registry = registryFile(version);
    const result = await install();
    expect([version, result.ok || result.failure.kind]).toEqual([version, "start-check"]);
    expect(await readdir(agentFolder())).toEqual([]);
  }
  await expect(readFile(places().agents, "utf8")).rejects.toThrow();
});

test("checks the adapter with the program's settings, in empty home and settings folders", async () => {
  servers.registry = registryFile("3.4.0");
  const report = path.join(folder, "report.json");

  expect((await install({ programEnv: { SAMPLE_REPORT: report } })).ok).toBe(true);
  const seen = JSON.parse(await readFile(report, "utf8"));
  expect(seen.home).not.toBe(process.env.HOME);
  expect(path.basename(seen.home)).toBe("home");
  expect(path.basename(seen.settings)).toBe("settings");
  await expect(readdir(path.dirname(seen.home))).rejects.toThrow();
});
