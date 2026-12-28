#!/usr/bin/env bun
// Starts the Chats service for tests with one agent, `fake`, which is the fake ACP agent: a message
// that is a script's name plays that script, any other plays `reply`. Run as
// `bun fake-agent-service.ts <home> <state folder> [--clock=<time>] [--install-from=<registry>,<npm>]
// [--fake-install]`. With `--clock`, its times come from a clock that starts then and moves one
// second at each reading (`stepped-clock.ts`), so a run answers the same times every time. With
// `--install-from`, it also offers `claude-code`, whose adapter installs from that ACP Registry and
// npm, both the test's own servers. `--fake-install` starts those two servers itself, on this
// computer, with an adapter that is the fake agent, and offers Claude Code alone, so no agent is
// installed at first; its download takes a second, so each step shows. It writes "ready" on
// stdout once it answers on its socket, and stops cleanly on SIGTERM or SIGINT.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chatsStatePlaces } from "@nido/core";
import {
  AgentStartError,
  claudeCodeModeWords,
  inOwnFolder,
  startAgentProcess,
} from "@nido/chats/server";
import {
  bundledFakeAgent,
  fakeAdapterPackage,
  fakeAgentCommand,
  packPackage,
  startFakeServers,
  type FakeServers,
} from "@nido/chats/testing";
import { startChatsService } from "../service.js";
import type { ChatsServiceAgent } from "../agents.js";
import { useSteppedClock } from "./stepped-clock.js";

const [homePath, stateFolder, ...flags] = process.argv.slice(2);
if (!homePath || !stateFolder)
  throw new Error("Usage: fake-agent-service.ts <home> <state folder> [--clock=<time>]");
const flag = (name: string) =>
  flags.find((each) => each.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
const clock = flag("clock");
if (clock) useSteppedClock(clock);
const fakeInstall = flags.includes("--fake-install") ? await startFakeInstall() : null;
const [registryUrl, npmRegistry] = fakeInstall
  ? [fakeInstall.registryUrl, fakeInstall.npmUrl]
  : (flag("install-from")?.split(",") ?? []);

/** The ACP Registry and npm `--fake-install` asks for, with Claude Code's adapter on them. */
async function startFakeInstall(): Promise<FakeServers> {
  const adapterName = "@sample-scope/sample-agent-acp";
  const programName = "@sample-scope/sample-agent-program";
  const packages = [
    await fakeAdapterPackage(adapterName, "0.119.2", await bundledFakeAgent(), programName),
    await packPackage({ name: programName, version: "1.0.0" }, { "program.js": "" }),
  ];
  const servers = startFakeServers(packages, null);
  servers.registry = {
    version: "1.0.0",
    agents: [
      {
        id: "claude-acp",
        name: "Claude Agent",
        version: "0.119.2",
        distribution: { npx: { package: `${adapterName}@0.119.2`, args: ["reply"] } },
      },
    ],
  };
  servers.tarballDelayMs = 1_000;
  return servers;
}

/** An agent Chats can install, with a program that is always there. It never runs a chat here. */
const installable: ChatsServiceAgent = {
  id: "claude-code",
  agent: {
    name: "Claude Agent",
    start: () => Promise.reject(new Error("This test agent doesn't run chats.")),
    answers: { "allow-once": "allow-once", deny: "reject" },
    riskyModes: [],
  },
  summary: async () => ({
    id: "claude-code",
    name: "Claude Agent",
    programName: "Claude Code",
    version: null,
    status: "ready",
  }),
  programEnv: async () => ({}),
};

/** A `fake-agent-missing` file simulates a missing installation only in that chat's folder. */
const fake: ChatsServiceAgent = {
  id: "fake",
  agent: {
    name: "Fake agent",
    start: async (cwd) => {
      if (existsSync(join(cwd, "fake-agent-missing"))) {
        throw new AgentStartError("`fake` isn't installed.");
      }
      const command = fakeAgentCommand("reply", { promptPicksScript: true });
      const program = await inOwnFolder(chatsStatePlaces(stateFolder).agentStart, command);
      return startAgentProcess({ ...program, log: () => {} });
    },
    answers: { "allow-once": "allow-once", deny: "reject" },
    riskyModes: ["bypassPermissions"],
    modeWords: claudeCodeModeWords,
  },
  summary: async () => ({
    id: "fake",
    name: "Fake agent",
    programName: "Fake agent",
    version: "1.0.0",
    status: "ready",
  }),
};

const service = await startChatsService({
  homePath,
  stateFolder,
  // With its own servers, Claude Code is the only agent, so no agent is installed at first.
  agents: fakeInstall ? [installable] : registryUrl ? [fake, installable] : [fake],
  installs: { registryUrl, npmRegistry },
  log: () => {},
  // Each answer's Date header would read the clock too, and an answer can race the chats' own times
  // (a sent message's answer against its turn's start). Without the header, only the chats' times
  // read the clock, in an order a busy machine can't change.
  dateHeader: !clock,
});
process.stdout.write("ready\n");

const stop = () => {
  Promise.all([service.stop(), fakeInstall?.stop()]).then(
    () => process.exit(0),
    () => process.exit(1),
  );
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
