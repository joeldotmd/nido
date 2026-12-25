import { describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { acquireDaemonLock } from "./lock.js";

const daemonEntry = resolve(import.meta.dir, "index.ts");

function runDaemonCommand(args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done) => {
    execFile(process.execPath, [daemonEntry, ...args], (error, _stdout, stderr) => {
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stderr });
    });
  });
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
});
