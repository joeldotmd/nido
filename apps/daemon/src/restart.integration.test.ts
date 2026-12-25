import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { daemonStateFolder, isProcessAlive, olderMonitorAt } from "@nido/core";
import { processCommandLine, temporaryLocatorEnv } from "@nido/core/testing";
import {
  DaemonTimeoutError,
  getDaemonStatus,
  moveDaemonToHome,
  restartDaemonForHome,
  stopDaemon,
  uninstallDaemonForHome,
} from "./api.js";
import { planDaemonAutostart, readWindowsLauncherHome } from "./autostart.js";
import { CHATS_SERVICE_ENV } from "./chats-service.js";

const daemonEntry = resolve(import.meta.dir, "index.ts");

// Every Home in these tests keeps its monitor's files under one temporary state folder.
let env: Record<string, string> = {};

function startDaemon(home: string, bunArgs: string[] = []): ReturnType<typeof spawn> {
  const stateDir = daemonStateFolder(home, { env }) ?? "";
  return spawn(
    process.execPath,
    [...bunArgs, daemonEntry, "run", "--home", home, "--state-dir", stateDir],
    // About the monitor alone: it starts no Chats service.
    { env: { ...process.env, [CHATS_SERVICE_ENV]: "off" }, stdio: "ignore", windowsHide: true },
  );
}

// Keeps a monitor's process alive for `ms` after it has stopped, as a catalog refresh still running
// on a big Nest does.
function lingerAfterStop(ms: number): string {
  return `
let lingered = false;
process.on("beforeExit", () => {
  if (lingered) return;
  lingered = true;
  setTimeout(() => {}, ${ms});
});
`;
}

async function waitUntilRunning(home: string): Promise<void> {
  while ((await getDaemonStatus(home, { env })).state !== "running") {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
}

async function makeHome(home: string): Promise<void> {
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
}

async function emptyHome(): Promise<{ base: string; home: string; targetPath: string }> {
  const base = await mkdtemp(join(tmpdir(), "nido-daemon-restart-"));
  env = temporaryLocatorEnv(join(base, "state"));
  const home = join(base, "nido");
  await makeHome(home);
  return { base, home, targetPath: join(base, "nido-daemon.service") };
}

// A stand-in for a program that got a crashed monitor's process ID.
function startOtherProgram(): ReturnType<typeof spawn> {
  return spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    windowsHide: true,
  });
}

/** Leaves the status and lock of a monitor that crashed 1 minute ago, naming `pid`. */
async function leaveCrashedMonitor(home: string, pid: number): Promise<string> {
  const stateDir = daemonStateFolder(home, { env }) ?? "";
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  await mkdir(stateDir, { recursive: true });
  await writeFile(
    join(stateDir, "status.json"),
    JSON.stringify({
      schema: "nido.daemon-health.v1",
      pid,
      state: "running",
      startedAt,
      updatedAt: startedAt,
      homePath: home,
      nests: [],
    }),
  );
  await writeFile(join(stateDir, "lock.json"), JSON.stringify({ pid, startedAt }));
  return stateDir;
}

describe("restartDaemonForHome", () => {
  // The fake service starts a daemon for the throwaway Home, never the real nido-daemon.
  test("stops the running monitor and starts the installed service again", async () => {
    const { base, home, targetPath } = await emptyHome();
    const children: Array<ReturnType<typeof spawn>> = [];
    try {
      await writeFile(targetPath, "installed");
      children.push(startDaemon(home));
      const first = children[0];
      const firstExit = new Promise<number | null>((resolvePromise) =>
        first?.once("exit", resolvePromise),
      );
      await waitUntilRunning(home);

      await restartDaemonForHome(home, {
        env,
        platform: "linux",
        targetPath,
        start: async () => {
          children.push(startDaemon(home));
        },
      });

      const status = await getDaemonStatus(home, { env });
      expect(status.state).toBe("running");
      expect(status.health?.pid).toBe(children[1]?.pid);
      expect(await firstExit).toBe(0);
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: `restart` started the service once the stopped monitor cleared its status, before
  // its process exited. systemd and launchd ignore a start while that process still runs, and
  // nothing starts the service again after its clean exit.
  test("starts the service again only once the stopped monitor's process has exited", async () => {
    const { base, home, targetPath } = await emptyHome();
    const linger = join(base, "linger.ts");
    const children: Array<ReturnType<typeof spawn>> = [];
    // Like `systemctl start` and `launchctl kickstart`: nothing happens while the process runs.
    const startService = async () => {
      const pid = children.at(-1)?.pid;
      if (pid !== undefined && isProcessAlive(pid)) return;
      children.push(startDaemon(home, ["--preload", linger]));
    };
    try {
      await writeFile(linger, lingerAfterStop(1000));
      await writeFile(targetPath, "installed");
      await startService();
      await waitUntilRunning(home);

      await restartDaemonForHome(home, { env, platform: "linux", targetPath, start: startService });

      expect(children).toHaveLength(2);
      const status = await getDaemonStatus(home, { env });
      expect(status.state).toBe("running");
      expect(status.health?.pid).toBe(children[1]?.pid);
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("says the old process is still running when it doesn't exit in time", async () => {
    const { base, home, targetPath } = await emptyHome();
    const linger = join(base, "linger.ts");
    const children: Array<ReturnType<typeof spawn>> = [];
    try {
      await writeFile(linger, lingerAfterStop(10_000));
      await writeFile(targetPath, "installed");
      children.push(startDaemon(home, ["--preload", linger]));
      await waitUntilRunning(home);

      await expect(
        restartDaemonForHome(home, {
          env,
          platform: "linux",
          targetPath,
          exitTimeoutMs: 1000,
          start: async () => {
            children.push(startDaemon(home));
          },
        }),
      ).rejects.toThrow(
        new Error(
          `Unable to restart the background monitor: its old process (pid ${children[0]?.pid}) is still running after 1 second.`,
        ),
      );
      expect(children).toHaveLength(1);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: a monitor crashed, another program got its process ID, and the new monitor read
  // the old lock as held, so it never started.
  test("starts the service when a crashed monitor's process ID went to another program", async () => {
    const { base, home, targetPath } = await emptyHome();
    const other = startOtherProgram();
    const children: Array<ReturnType<typeof spawn>> = [];
    try {
      await writeFile(targetPath, "installed");
      await leaveCrashedMonitor(home, other.pid ?? 0);

      await restartDaemonForHome(home, {
        env,
        platform: "linux",
        targetPath,
        start: async () => {
          children.push(startDaemon(home));
        },
      });

      expect(other.signalCode).toBeNull();
      expect(other.exitCode).toBeNull();
      const status = await getDaemonStatus(home, { env });
      expect(status.state).toBe("running");
      expect(status.health?.pid).toBe(children[0]?.pid);
      expect(await stopDaemon(home, { env })).toBe(true);
    } finally {
      for (const child of [other, ...children]) if (child.exitCode === null) child.kill("SIGKILL");
      await rm(base, { recursive: true, force: true });
    }
  }, 30_000);

  test("says it couldn't start the monitor when the service doesn't run within 5 seconds", async () => {
    const { base, home, targetPath } = await emptyHome();
    try {
      await writeFile(targetPath, "installed");
      const error = await restartDaemonForHome(home, {
        env,
        platform: "linux",
        targetPath,
        start: async () => {},
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(DaemonTimeoutError);
      if (!(error instanceof DaemonTimeoutError)) throw error;
      expect(error.message).toBe("Unable to start the background monitor within 5 seconds.");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  }, 30_000);

  test("refuses when the service isn't installed, and starts nothing", async () => {
    const { base, home, targetPath } = await emptyHome();
    let starts = 0;
    try {
      await expect(
        restartDaemonForHome(home, {
          env,
          platform: "linux",
          targetPath,
          start: async () => {
            starts += 1;
          },
        }),
      ).rejects.toThrow("Daemon not installed. Run nido daemon install first.");
      expect(starts).toBe(0);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

// A stand-in for a hung monitor: its status says it runs, but it never reads its stop request and
// ignores SIGTERM, as a monitor whose event loop is stuck would.
const HUNG_MONITOR = `
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
mkdirSync(process.env.STATE_DIR, { recursive: true });
const now = new Date().toISOString();
writeFileSync(join(process.env.STATE_DIR, "status.json"), JSON.stringify({
  schema: "nido.daemon-health.v1", pid: process.pid, state: "running", startedAt: now,
  updatedAt: now, homePath: process.env.HUNG_HOME, nests: [],
}));
writeFileSync(join(process.env.STATE_DIR, "lock.json"), JSON.stringify({ pid: process.pid, startedAt: now }));
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
`;

describe("stopDaemon", () => {
  // Regression: a monitor that never answered its stop request made `stop` and `restart` time out.
  test("ends a monitor that doesn't answer its stop request, and clears its status", async () => {
    const { base, home } = await emptyHome();
    const stateDir = daemonStateFolder(home, { env }) ?? "";
    const hung = spawn(process.execPath, ["-e", HUNG_MONITOR], {
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, STATE_DIR: stateDir, HUNG_HOME: home },
    });
    try {
      const exited = new Promise((resolvePromise) => hung.once("exit", resolvePromise));
      await waitUntilRunning(home);

      expect(await stopDaemon(home, { env, timeoutMs: 300 })).toBe(true);
      await exited;
      expect((await getDaemonStatus(home, { env })).health).toBeNull();
    } finally {
      if (hung.exitCode === null) hung.kill("SIGKILL");
      await rm(base, { recursive: true, force: true });
    }
  });

  // Regression: a monitor that crashed left its status, its process ID went to another program,
  // and `stop` sent that program SIGTERM and SIGKILL.
  test("leaves alone a program that took a crashed monitor's process ID", async () => {
    const { base, home } = await emptyHome();
    const other = startOtherProgram();
    try {
      const stateDir = await leaveCrashedMonitor(home, other.pid ?? 0);

      const stopped = await stopDaemon(home, { env, timeoutMs: 300 });
      expect(other.signalCode).toBeNull();
      expect(other.exitCode).toBeNull();
      expect(stopped).toBe(false);
      expect((await getDaemonStatus(home, { env })).health).toBeNull();
      expect(existsSync(join(stateDir, "lock.json"))).toBe(false);
    } finally {
      if (other.exitCode === null) other.kill("SIGKILL");
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe("uninstallDaemonForHome", () => {
  // Regression: a stop that failed was ignored, and the state folder went with the live
  // monitor's lock in it, so a later install ran a second monitor beside it.
  test("keeps the service and the state folder when stopping the monitor fails", async () => {
    const { base, home, targetPath } = await emptyHome();
    try {
      await writeFile(targetPath, "installed");
      const stateFolder = daemonStateFolder(home, { env }) ?? "";
      // A status Nido can't read makes the stop fail.
      await mkdir(join(stateFolder, "status.json"), { recursive: true });
      await writeFile(join(stateFolder, "lock.json"), JSON.stringify({ pid: process.pid }));

      await expect(
        uninstallDaemonForHome(home, { env, platform: "linux", targetPath, activate: false }),
      ).rejects.toThrow();
      expect(existsSync(join(stateFolder, "lock.json"))).toBe(true);
      expect(existsSync(targetPath)).toBe(true);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("stops the monitor, removes the service, then the state folder", async () => {
    const { base, home, targetPath } = await emptyHome();
    const child = startDaemon(home);
    try {
      await writeFile(targetPath, "installed");
      await waitUntilRunning(home);
      const exited = new Promise((resolvePromise) => child.once("exit", resolvePromise));

      await uninstallDaemonForHome(home, { env, platform: "linux", targetPath, activate: false });
      await exited;
      expect(existsSync(targetPath)).toBe(false);
      expect(existsSync(daemonStateFolder(home, { env }) ?? "")).toBe(false);
    } finally {
      if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("moveDaemonToHome", () => {
  // The fake service starts a daemon for a throwaway Home, never the real nido-daemon.
  test("stops the monitor for the old Home and runs the service for the new one", async () => {
    const { base, home: oldHome, targetPath } = await emptyHome();
    const newHome = join(base, "moved");
    await makeHome(newHome);
    const children: Array<ReturnType<typeof spawn>> = [];
    const steps: string[] = [];
    try {
      await writeFile(targetPath, "installed for the old Home");
      children.push(startDaemon(oldHome));
      const first = children[0];
      const firstExit = new Promise<number | null>((resolvePromise) =>
        first?.once("exit", resolvePromise),
      );
      await waitUntilRunning(oldHome);

      await moveDaemonToHome(oldHome, newHome, {
        env,
        platform: "linux",
        targetPath,
        service: {
          unload: async () => {
            const { health } = await getDaemonStatus(oldHome, { env });
            steps.push(`unload: old monitor ${health ? "running" : "stopped"}`);
          },
          load: async (plan) => {
            steps.push(`load: ${plan.content.includes(`--home ${JSON.stringify(newHome)}`)}`);
            children.push(startDaemon(newHome));
          },
        },
      });

      expect(steps).toEqual(["unload: old monitor stopped", "load: true"]);
      expect(await firstExit).toBe(0);
      expect(await readFile(targetPath, "utf8")).toContain(
        `${JSON.stringify(daemonEntry)} run --home ${JSON.stringify(newHome)} --state-dir ${JSON.stringify(daemonStateFolder(newHome, { env }))}`,
      );
      expect((await getDaemonStatus(newHome, { env })).health?.pid).toBe(children[1]?.pid);
      expect(await stopDaemon(newHome, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // On Windows unloading does nothing, so the move must stop the Home the launcher runs itself.
  test("on Windows, stops the monitor for the Home the launcher runs when no Home was saved", async () => {
    const { base, home: oldHome } = await emptyHome();
    const targetPath = join(base, "nido-daemon.cmd");
    const newHome = join(base, "moved");
    await makeHome(newHome);
    const children: Array<ReturnType<typeof spawn>> = [];
    const steps: string[] = [];
    try {
      const launcher = { entryPath: daemonEntry, platform: "win32", targetPath } as const;
      await writeFile(targetPath, planDaemonAutostart({ homePath: oldHome, ...launcher }).content);
      children.push(startDaemon(oldHome));
      const first = children[0];
      const firstExit = new Promise<number | null>((resolvePromise) =>
        first?.once("exit", resolvePromise),
      );
      await waitUntilRunning(oldHome);

      await moveDaemonToHome(null, newHome, {
        env,
        platform: "win32",
        targetPath,
        service: {
          unload: async () => {
            const { health } = await getDaemonStatus(oldHome, { env });
            steps.push(`unload: old monitor ${health ? "running" : "stopped"}`);
          },
          load: async () => {
            steps.push("load");
            children.push(startDaemon(newHome));
          },
        },
      });

      expect(steps).toEqual(["unload: old monitor stopped", "load"]);
      expect(await firstExit).toBe(0);
      expect(await readWindowsLauncherHome(targetPath)).toBe(newHome);
      expect(await stopDaemon(newHome, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("refuses when the service isn't installed, and changes nothing", async () => {
    const { base, home, targetPath } = await emptyHome();
    const steps: string[] = [];
    try {
      await expect(
        moveDaemonToHome(null, home, {
          env,
          platform: "linux",
          targetPath,
          service: {
            unload: async () => {
              steps.push("unload");
            },
            load: async () => {
              steps.push("load");
            },
          },
        }),
      ).rejects.toThrow("Daemon not installed. Run nido daemon install first.");
      expect(steps).toEqual([]);
      expect(existsSync(targetPath)).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

// A stand-in for an older monitor, from before the state folder. It writes its status in the Home's
// `.nido/daemon/` through a temporary file so a read never sees half of it. It clears its status
// and exits on `stop-requested`.
const OLDER_MONITOR = `
const { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const folder = join(process.env.OLDER_HOME, ".nido", "daemon");
mkdirSync(folder, { recursive: true });
const now = new Date().toISOString();
const temp = join(folder, "status.json." + process.pid + ".tmp");
writeFileSync(temp, JSON.stringify({
  schema: "nido.daemon-health.v1", pid: process.pid, state: "running", startedAt: now,
  updatedAt: now, homePath: process.env.OLDER_STATUS_HOME, nests: [],
}));
renameSync(temp, join(folder, "status.json"));
const poll = setInterval(() => {
  if (!existsSync(join(folder, "stop-requested"))) return;
  rmSync(join(folder, "stop-requested"));
  rmSync(join(folder, "status.json"));
  clearInterval(poll);
}, 20);
`;

// Run as a monitor from before the state folder was: `run --home <home>`, without `--state-dir`.
function startOlderMonitor(home: string, statusHome = home): ReturnType<typeof spawn> {
  return spawn(process.execPath, ["-e", OLDER_MONITOR, "run", "--home", home], {
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, OLDER_HOME: home, OLDER_STATUS_HOME: statusHome },
  });
}

async function waitForOlderStatus(home: string): Promise<void> {
  while (!existsSync(join(home, ".nido", "daemon", "status.json"))) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
}

/** Why `olderMonitorAt` didn't see the stand-in `pid` as running. Printed only when a test fails. */
async function olderMonitorDiagnostics(home: string, pid: number | undefined): Promise<string> {
  const text = await readFile(join(home, ".nido", "daemon", "status.json"), "utf8").catch(
    (error: unknown) => `unreadable (${String(error)})`,
  );
  let status: string;
  try {
    const parsed: unknown = JSON.parse(text);
    const parsedPid =
      typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "pid") : undefined;
    status = `parsed, pid ${String(parsedPid)}`;
  } catch {
    status = `didn't parse: ${JSON.stringify(text)}`;
  }
  const commandLine = pid === undefined ? "no pid" : await processCommandLine(pid);
  return `status.json ${status}; processCommandLine(${pid}) returned ${JSON.stringify(commandLine)}`;
}

describe("a monitor from before the state folder", () => {
  test("is stopped through its old stop request", async () => {
    const { base, home } = await emptyHome();
    const older = startOlderMonitor(home);
    try {
      const exited = new Promise<number | null>((resolvePromise) =>
        older.once("exit", resolvePromise),
      );
      await waitForOlderStatus(home);
      const state = await olderMonitorAt(home);
      if (state !== "running") console.error(await olderMonitorDiagnostics(home, older.pid));
      expect(state).toBe("running");
      expect((await getDaemonStatus(home, { env })).olderMonitor).toBe("running");

      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
      expect(await exited).toBe(0);
      // Its folder stays: in a synced Home it may be another computer's.
      expect(await olderMonitorAt(home)).toBe("files");
    } finally {
      if (older.exitCode === null) older.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 30_000);

  test("is left alone when its status names another Home", async () => {
    const { base, home } = await emptyHome();
    const older = startOlderMonitor(home, join(base, "elsewhere"));
    try {
      await waitForOlderStatus(home);
      expect(await olderMonitorAt(home)).toBe("files");
      expect(await stopDaemon(home, { env })).toBe(false);
      expect(existsSync(join(home, ".nido", "daemon", "stop-requested"))).toBe(false);
      expect(older.exitCode).toBeNull();
    } finally {
      if (older.exitCode === null) older.kill();
      await rm(base, { recursive: true, force: true });
    }
  });

  // A synced Home can hold the status of another computer's older monitor, with a process ID in use
  // here. Mistaking it for a local monitor writes a stop request into the synced folder and waits
  // for a status that never clears.
  test("is left alone when its process ID is another program's on this computer", async () => {
    const { base, home } = await emptyHome();
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
      windowsHide: true,
    });
    try {
      const folder = join(home, ".nido", "daemon");
      const now = new Date().toISOString();
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, "status.json"),
        JSON.stringify({
          schema: "nido.daemon-health.v1",
          pid: other.pid,
          state: "running",
          startedAt: now,
          updatedAt: now,
          homePath: home,
          nests: [],
        }),
      );

      expect(await olderMonitorAt(home)).toBe("files");
      expect(await stopDaemon(home, { env, timeoutMs: 300 })).toBe(false);
      expect(existsSync(join(folder, "stop-requested"))).toBe(false);
      expect(other.exitCode).toBeNull();
    } finally {
      if (other.exitCode === null) other.kill("SIGKILL");
      await rm(base, { recursive: true, force: true });
    }
  });

  test("is left alone when its process is gone", async () => {
    const { base, home } = await emptyHome();
    const older = startOlderMonitor(home);
    try {
      await waitForOlderStatus(home);
      const exited = new Promise((resolvePromise) => older.once("exit", resolvePromise));
      older.kill();
      await exited;
      expect(await olderMonitorAt(home)).toBe("files");
      expect(await stopDaemon(home, { env })).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("leaves nothing to report in a Home it never ran in", async () => {
    const { base, home } = await emptyHome();
    try {
      expect(await olderMonitorAt(home)).toBeNull();
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
