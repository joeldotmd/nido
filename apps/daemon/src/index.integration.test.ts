import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { hostileFolder, linkProgram, temporaryLocatorEnv } from "@nido/core/testing";
import { acquireDaemonLock } from "./lock.js";

const daemonEntry = resolve(import.meta.dir, "index.ts");

function run(
  program: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(program, args, { ...options, encoding: "utf8" }, (error, stdout, stderr) => {
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

async function runDaemonCommand(args: string[]): Promise<{ code: number | null; stderr: string }> {
  const { code, stderr } = await run(process.execPath, [daemonEntry, ...args]);
  return { code, stderr };
}

describe("nido-daemon commands", () => {
  it("says an unknown command isn't a command, before asking for --home", async () => {
    expect(await runDaemonCommand(["frobnicate"])).toEqual({
      code: 1,
      stderr: "Unable to run `nido-daemon frobnicate`: there's no such command.\n",
    });
  });

  it("still needs --home for a real command", async () => {
    expect(await runDaemonCommand(["status"])).toEqual({
      code: 1,
      stderr: "Unable to run `nido-daemon status`: it needs `--home <path>`.\n",
    });
  });

  it("says so on stderr and fails when another monitor holds the lock", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-entry-"));
    const stateDir = join(base, "state");
    const release = await acquireDaemonLock(stateDir);
    try {
      expect(
        await runDaemonCommand(["run", "--home", join(base, "home"), "--state-dir", stateDir]),
      ).toEqual({
        code: 1,
        stderr: `Unable to start the background monitor: it's already running (pid ${process.pid}).\n`,
      });
    } finally {
      await release();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("runs nothing from the folder it starts in", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-folder-"));
    try {
      const program = await linkProgram(
        resolve(import.meta.dir, ".."),
        "nido-daemon",
        join(base, "bun"),
      );
      const folder = await hostileFolder(join(base, "folder"), {});
      const result = await run(program, ["status", "--home", join(base, "home")], {
        cwd: folder.path,
        env: { ...process.env, ...temporaryLocatorEnv(join(base, "state")) },
      });
      expect(result).toEqual({
        code: 0,
        stdout: "Background monitor: Not installed\n",
        stderr: "",
      });
      expect(folder.preloadRan()).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
