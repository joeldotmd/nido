#!/usr/bin/env bun
import { daemonStateFolder, requireHomePath } from "@nido/core";
import {
  runDevMonitor,
  starterFromEnv,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  takenOverLine,
  type DevMonitorOptions,
} from "./dev-monitor.js";
import { chatsServiceLaunch } from "./chats-service.js";
import { wordIndexLaunch } from "./word-index.js";

export type DevBuildDeps = {
  env: Record<string, string | undefined>;
  print: (line: string) => void;
  /** Waits for SIGINT or SIGTERM, then calls `listener`. */
  onSignal: (listener: () => void) => void;
  exit: (code: number) => void;
  /** Runs the dev monitor: `runDevMonitor`. Tests pass a fake. */
  run?: (options: DevMonitorOptions) => ReturnType<typeof runDevMonitor>;
};

/**
 * Run this checkout's monitor for `bun run dev` and `nido web`. After takeover or a stop command,
 * keep the process idle so `bun --watch` and the rest of the dev build keep running.
 */
export async function runDevBuildMonitor(deps: DevBuildDeps): Promise<void> {
  const homePath = await requireHomePath({ env: deps.env });
  const starter = starterFromEnv(deps.env);
  const result = await (deps.run ?? runDevMonitor)({
    homePath,
    stateFolder: daemonStateFolder(homePath, { env: deps.env }) ?? undefined,
    starter,
    print: deps.print,
    chatsService: chatsServiceLaunch(homePath, deps.env),
    wordIndex: wordIndexLaunch(homePath),
  });
  if (result.end === "signal") {
    deps.exit(0);
    return;
  }
  if (result.end === "taken-over" && !result.rerun) deps.print(takenOverLine(result.by));
  if (result.end === "stopped-by-command") deps.print(STOPPED_BY_COMMAND_LINE);
  // Idle, but alive until Ctrl+C, as under `bun --watch`.
  const idle = setInterval(() => undefined, 1 << 30);
  deps.onSignal(() => {
    clearInterval(idle);
    // `nido web` prints its own stop sentence.
    if (result.end === "taken-over" && !starter) deps.print(STOPPED_LINE);
    deps.exit(0);
  });
}

/** Runs the dev build's monitor in this process. */
export function main(): void {
  runDevBuildMonitor({
    env: process.env,
    print: (line) => console.log(line),
    onSignal: (listener) => {
      process.once("SIGINT", listener);
      process.once("SIGTERM", listener);
    },
    exit: (code) => process.exit(code),
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    // `bun --watch` keeps a failed run's process. One `nido web` started ends, so it sees the
    // monitor didn't start and stops the whole dev build.
    if (starterFromEnv(process.env)) process.exit(1);
    process.exitCode = 1;
  });
}

if (import.meta.main) main();
