#!/usr/bin/env bun
// Starts Chats with the fake ACP agent. A message that names a script runs it.
// Other messages run `reply`.
//
// `bun fake-agent-service.ts <home> <state folder> [--clock=<time>] [--install-from=<registry>,<npm>]
// [--fake-install] [--fake-speech] [--fake-speech-install]`
//
// `--clock` sets the start time. Each read advances the clock by 1s so runs are repeatable.
// `--install-from` also offers `claude-code` from the test's ACP Registry and npm servers.
// `--fake-install` starts both servers locally and offers only Claude Code, with the fake agent
// as its adapter. No agent is installed at first. The download takes 1s so each step shows.
// `--fake-speech` supplies an installed speech model that always returns "Dictated words."
// `--fake-speech-install` offers the same model for download from local servers.
//
// The service writes "ready" to stdout once it answers on its socket and stops cleanly on
// SIGTERM or SIGINT.
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
  fakeRuntimePackages,
  packPackage,
  standInSpeechProgram,
  startFakeServers,
  startFakeSpeech,
  testModel,
  testPlatform,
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

/**
 * Put `not-installed`, `wrong-path`, `sign-in`, or `quit` in `fake-agent-start-failure`
 * in the chat's folder to simulate that failure. Remove the file to let the agent start.
 */
const startFailure = (cwd: string) =>
  readFile(join(cwd, "fake-agent-start-failure"), "utf8").catch(() => null);

const fake: ChatsServiceAgent = {
  id: "fake",
  agent: {
    name: "Fake agent",
    start: async (cwd) => {
      const cause = await startFailure(cwd);
      if (cause === "not-installed") throw new AgentStartError("`fake` isn't installed.");
      if (cause === "wrong-path") {
        const command = join(cwd, "no-such-program");
        return startAgentProcess({ command, args: [], cwd, log: () => {} });
      }
      const command = fakeAgentCommand("reply", {
        promptPicksScript: true,
        ...((cause === "sign-in" || cause === "quit") && { refuseNewSession: cause }),
      });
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

const fakeSpeech = flags.includes("--fake-speech")
  ? await startInstalledSpeech()
  : flags.includes("--fake-speech-install")
    ? await startSpeechToInstall()
    : null;

/** Leave the model uninstalled so the journey can install it from the message box. */
async function startSpeechToInstall() {
  const speech = startFakeSpeech(await fakeRuntimePackages());
  speech.delayMs = 700;
  return speech;
}

/**
 * Chats checks for the model and runtime folders and reads the saved model choice.
 * The stand-in needs no model files.
 */
async function startInstalledSpeech() {
  const speech = startFakeSpeech([]);
  const places = chatsStatePlaces(stateFolder ?? "").speech;
  await mkdir(places.model(testModel), { recursive: true });
  await mkdir(places.runtime(speech.runtime.version), { recursive: true });
  await writeFile(places.state, JSON.stringify({ version: 1, inUse: testModel }));
  return speech;
}

const service = await startChatsService({
  homePath,
  stateFolder,
  // With its own servers, Claude Code is the only agent, so no agent is installed at first.
  agents: fakeInstall ? [installable] : registryUrl ? [fake, installable] : [fake],
  installs: { registryUrl, npmRegistry },
  ...(fakeSpeech && {
    speech: {
      models: fakeSpeech.models,
      detector: fakeSpeech.detector,
      runtime: fakeSpeech.runtime,
      platform: testPlatform,
      npmRegistry: fakeSpeech.servers.npmUrl,
    },
    speechProcess: { program: [...standInSpeechProgram, "--says=Dictated words."] },
  }),
  log: () => {},
  // Each answer's Date header would read the clock too, and an answer can race the chats' own times
  // (a sent message's answer against its turn's start). Without the header, only the chats' times
  // read the clock, in an order a busy machine can't change.
  dateHeader: !clock,
});
process.stdout.write("ready\n");

const stop = () => {
  Promise.all([service.stop(), fakeInstall?.stop(), fakeSpeech?.stop()]).then(
    () => process.exit(0),
    () => process.exit(1),
  );
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
