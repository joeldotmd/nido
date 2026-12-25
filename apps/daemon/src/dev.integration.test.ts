import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import {
  DEV_STARTER_ENV,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  takenOverLine,
  type DevMonitorEnd,
  type DevMonitorOptions,
} from "./dev-monitor.js";
import { runDevBuildMonitor } from "./dev.js";

let root: string | undefined;

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

/** `bun run dev`'s monitor, with a fake `runDevMonitor` that ends with `end`. */
async function devBuild(end: DevMonitorEnd, env: Record<string, string> = {}) {
  root = await mkdtemp(join(tmpdir(), "nido-daemon-dev-"));
  const homePath = join(root, "nido");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  const saved = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);
  const printed: string[] = [];
  const exits: number[] = [];
  const ran: DevMonitorOptions[] = [];
  let signal: (() => void) | undefined;
  await runDevBuildMonitor({
    env: { ...saved, ...env },
    print: (line) => printed.push(line),
    onSignal: (listener) => {
      signal = listener;
    },
    exit: (code) => exits.push(code),
    run: async (options) => {
      ran.push(options);
      return end;
    },
  });
  return { homePath, printed, exits, ran, signal: () => signal?.() };
}

describe("runDevBuildMonitor", () => {
  test("runs this copy's dev monitor on the saved Home, and exits after a signal", async () => {
    const { homePath, ran, exits } = await devBuild({ end: "signal" });
    expect(ran.map((options) => [options.homePath, options.starter])).toEqual([[homePath, null]]);
    expect(exits).toEqual([0]);
  });

  test("names the process that started it", async () => {
    const { ran } = await devBuild({ end: "signal" }, { [DEV_STARTER_ENV]: "4242" });
    expect(ran[0]?.starter?.pid).toBe(4242);
  });

  test("says it was taken over, stays until Ctrl+C, then says it stopped", async () => {
    const taken = await devBuild({ end: "taken-over", by: "/home/user/nido/b", rerun: false });
    expect(taken.printed).toEqual([takenOverLine("/home/user/nido/b")]);
    expect(taken.exits).toEqual([]);
    taken.signal();
    expect(taken.printed).toEqual([takenOverLine("/home/user/nido/b"), STOPPED_LINE]);
    expect(taken.exits).toEqual([0]);
  });

  test("a rerun of a taken-over monitor stays idle without saying it again", async () => {
    const rerun = await devBuild({ end: "taken-over", by: "/home/user/nido/b", rerun: true });
    expect(rerun.printed).toEqual([]);
    rerun.signal();
    expect(rerun.printed).toEqual([STOPPED_LINE]);
  });

  test("leaves the stop sentence to the process that started it", async () => {
    const started = await devBuild(
      { end: "taken-over", by: "/home/user/nido/b", rerun: false },
      { [DEV_STARTER_ENV]: "4242" },
    );
    started.signal();
    expect(started.printed).toEqual([takenOverLine("/home/user/nido/b")]);
  });

  test("says another command stopped it", async () => {
    const stopped = await devBuild({ end: "stopped-by-command" });
    expect(stopped.printed).toEqual([STOPPED_BY_COMMAND_LINE]);
    stopped.signal();
    expect(stopped.printed).toEqual([STOPPED_BY_COMMAND_LINE]);
    expect(stopped.exits).toEqual([0]);
  });
});

describe("dev.ts", () => {
  test("started by `nido web`, it ends when it can't start, even under `bun --watch`", async () => {
    root = await mkdtemp(join(tmpdir(), "nido-daemon-dev-"));
    // No saved Home, so the monitor can't start.
    const child = spawn(process.execPath, ["--watch", resolve(import.meta.dir, "dev.ts")], {
      env: {
        ...process.env,
        ...temporaryLocatorEnv(join(root, "config")),
        [DEV_STARTER_ENV]: "4242",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr?.on("data", (chunk: Buffer) => (errors += chunk.toString("utf8")));
    const code = await new Promise<number | null>((resolvePromise) => {
      const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
      child.once("exit", (exitCode) => {
        clearTimeout(timer);
        resolvePromise(exitCode);
      });
    });
    expect(code).toBe(1);
    expect(errors).toContain("No Nido Home is set up yet.");
  }, 20_000);
});
