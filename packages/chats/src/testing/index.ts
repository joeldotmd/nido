// Entry for the test tools: a fake ACP agent, recorded event streams, and the replay that plays
// one back. The browser imports the replay from `@nido/chats/testing/replay`, which needs no Node.
import path from "node:path";
import type { FakeAgentScript, NewSessionRefusal } from "./fake-agent/scripts";

export {
  startupFailureMessage,
  type FakeAgentScript,
  type NewSessionRefusal,
} from "./fake-agent/scripts";
export { readSavedSession, type SavedSession } from "./fake-agent/store";
export { removeFolder } from "./remove-folder";
export { longChat, writeLongChat, type LongChat, type LongChatOptions } from "./long-chat";
export { replayEvents, replayTimes } from "./replay";
export {
  bundledFakeAgent,
  fakeAdapterPackage,
  packPackage,
  startFakeServers,
  type FakePackage,
  type FakeServers,
} from "../server/agents/test-registries";
export {
  fakeRuntimePackages,
  standInSpeechProgram,
  startFakeSpeech,
  otherModel,
  testModel,
  testPlatform,
  type FakeSpeech,
} from "../server/speech/test-speech";

/** How the fake agent speaks ACP. By default it answers in the version the client asks for. */
export type FakeAgentProtocol = {
  /** Speaks version 1 only, so it answers a version 2 `initialize` with version 1. */
  v1Only?: boolean;
  /** Refuses a second `initialize` on the same connection. */
  refuseSecondInitialize?: boolean;
  /**
   * The folder its sessions are saved in, so they outlive its program and can be picked up again.
   * In version 1, `resume` and `load` false take those ways away.
   */
  sessions?: { folder: string; resume?: boolean; load?: boolean };
  /** A prompt that is a script's name plays that script, so chats sharing it can differ. */
  promptPicksScript?: boolean;
  /** Tells the client the agent accepts images in prompts. */
  images?: boolean;
  /** Refuses every new session in one of the ways Claude Code's adapter does. */
  refuseNewSession?: NewSessionRefusal;
};

/** How to start the fake agent with a script, as `startAgentProcess` takes it. */
export function fakeAgentCommand(
  script: FakeAgentScript,
  protocol: FakeAgentProtocol = {},
): { command: string; args: string[] } {
  const flags = [
    ...(protocol.v1Only ? ["--v1-only"] : []),
    ...(protocol.refuseSecondInitialize ? ["--refuse-second-initialize"] : []),
    ...(protocol.sessions ? [`--sessions=${protocol.sessions.folder}`] : []),
    ...(protocol.sessions?.resume === false ? ["--no-resume"] : []),
    ...(protocol.sessions?.load === false ? ["--no-load"] : []),
    ...(protocol.promptPicksScript ? ["--prompt-picks-script"] : []),
    ...(protocol.images ? ["--images"] : []),
    ...(protocol.refuseNewSession ? [`--refuse-new-session=${protocol.refuseNewSession}`] : []),
  ];
  return {
    command: process.execPath,
    args: [path.join(import.meta.dir, "fake-agent/main.ts"), script, ...flags],
  };
}

/**
 * How to start the fake agent replaying an agent's messages from `fixtures/`, in order. See
 * `fake-agent/replay.ts`.
 */
export function fakeAgentReplayCommand(recordings: readonly string[]): {
  command: string;
  args: string[];
} {
  return {
    command: process.execPath,
    args: [
      path.join(import.meta.dir, "fake-agent/replay.ts"),
      ...recordings.map((recording) => path.join(import.meta.dir, "fixtures", recording)),
    ],
  };
}
