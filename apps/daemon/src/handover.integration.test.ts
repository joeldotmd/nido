import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  chatsServicePlaces,
  chatsStateFolder,
  chatsStatePlaces,
  daemonServicePath,
  isDaemonUpToDate,
  isProcessAlive,
  isProcessRunning,
  readChatsServiceLock,
  handoverRecordPath,
  readContentHistory,
  readHandoverRecord,
  unfinishedChangesPath,
} from "@nido/core";
import { acquireCatalogLock } from "@nido/core/testing";
import {
  PAUSED_LINE,
  SERVICE_NOTE,
  SERVICE_STOPPED_LINE,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  STOPPED_RUNNING_AGAIN_LINE,
} from "./dev-monitor.js";
import {
  installDaemonForHome,
  moveDaemonToHome,
  restartDaemonForHome,
  stopDaemon,
  uninstallDaemonForHome,
} from "./api.js";
import { writeHandoverRecord } from "./handover-records.js";
import { acquireDaemonLock } from "./lock.js";
import { recordsCopiesFolder } from "./records-copy.js";
import {
  createHarness,
  devRuns,
  servicePaused,
  serviceRuns,
  waitFor,
  type Harness,
  type MonitorProcess,
} from "./testing/handover-harness.js";

// Signals end and pause processes here; Windows has no SIGINT handler for a child or SIGSTOP.
const posix = process.platform !== "win32";

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.cleanup();
  harness = undefined;
});

async function setup(options: { chatsService?: boolean } = {}): Promise<Harness> {
  harness = await createHarness(options);
  return harness;
}

/** The process that holds the Chats service lock, while it runs. */
async function chatsService(h: Harness): Promise<number | null> {
  const folder = chatsStateFolder(h.home, { env: h.env }) ?? "";
  const holder = await readChatsServiceLock(
    chatsServicePlaces(chatsStatePlaces(folder).service).lock,
  );
  return holder && (await isProcessRunning(holder)) ? holder.pid : null;
}

describe("the service's monitor pauses for a dev build", () => {
  test.if(posix)(
    "pauses on the record, lets the dev monitor take the lock, and runs again once the dev build stops",
    async () => {
      const h = await setup();
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));

      const dev = h.startDev();
      await dev.waitForLine(PAUSED_LINE);
      await waitFor(() => devRuns(h, dev.pid));
      await waitFor(() => servicePaused(h, service.pid));
      const paused = await h.status();
      expect(paused.paused?.pid).toBe(service.pid);
      expect(paused.handover?.pid).toBe(dev.pid);
      // The service's process keeps running while it's paused.
      expect(service.child.exitCode).toBeNull();
      // Each Nest's records were copied before the dev monitor's first refresh.
      const copies = await readdir(recordsCopiesFolder(h.stateDir));
      expect(copies).toHaveLength(1);
      expect(await readdir(join(recordsCopiesFolder(h.stateDir), copies[0] ?? ""))).toEqual([
        h.nestId,
      ]);

      dev.child.kill("SIGINT");
      await dev.waitForLine(STOPPED_RUNNING_AGAIN_LINE);
      expect(await dev.exited).toBe(0);
      await waitFor(() => serviceRuns(h, service.pid));
      const after = await h.status();
      expect(after.handover).toBeNull();
      expect(after.paused).toBeNull();
    },
    40_000,
  );

  test("lets go in time while a refresh is held up, and the dev monitor records the waiting change", async () => {
    const h = await setup();
    const service = h.startService();
    await waitFor(async () => isDaemonUpToDate(await h.status(), h.nestId), 15_000);
    const releaseCatalog = await acquireCatalogLock(h.nest);
    try {
      await writeFile(join(h.nest, "waiting.txt"), "changed before the handover");
      await waitFor(async () => (await h.status()).catchingUpSince !== null);

      const dev = h.startDev();
      await waitFor(async () => (await readHandoverRecord(h.stateDir))?.pid === dev.pid, 15_000);
      // The dev monitor gives up after 5s without the lock.
      await waitFor(() => servicePaused(h, service.pid), 5000);
      expect(existsSync(unfinishedChangesPath(h.stateDir))).toBe(false);

      await releaseCatalog();
      await waitFor(() => devRuns(h, dev.pid), 15_000);
      await waitFor(
        async () =>
          (await readContentHistory(h.nest)).some((event) => event.path === "waiting.txt"),
        15_000,
      );
      expect(dev.child.exitCode).toBeNull();
    } finally {
      await releaseCatalog();
    }
  }, 60_000);

  test.if(posix)(
    "runs again within a few seconds when the dev monitor is killed, and catches what changed meanwhile",
    async () => {
      const h = await setup();
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));

      dev.child.kill("SIGKILL");
      await dev.exited;
      // Changed while nothing monitors: the service's startup refresh catches it.
      await writeFile(join(h.nest, "gap.txt"), "changed in the gap");
      await waitFor(() => serviceRuns(h, service.pid), 5000);
      expect((await h.status()).handover).toBeNull();
      await waitFor(async () =>
        (await readContentHistory(h.nest)).some(
          (event) => event.type === "created" && event.path === "gap.txt",
        ),
      );
    },
    40_000,
  );

  /**
   * The test process holds the lock to simulate the gap between the dev monitor
   * clearing its status and releasing the lock.
   */
  async function resumeWithHeldLock() {
    const h = await setup();
    const service = h.startService();
    await waitFor(() => serviceRuns(h, service.pid));
    const startDevProgram = async () => {
      const program = h.startProgram();
      await writeHandoverRecord(h.stateDir, {
        schema: "nido.daemon-handover.v1",
        pid: program.pid,
        startedAt: new Date().toISOString(),
        copy: { folder: h.base, installed: false },
        starter: null,
      });
      return program;
    };
    const dev = await startDevProgram();
    await waitFor(() => servicePaused(h, service.pid));
    const releaseLock = await acquireDaemonLock(h.stateDir);
    dev.child.kill("SIGKILL");
    await waitFor(async () => (await readHandoverRecord(h.stateDir)) === null);
    // Give the paused monitor time to retry the lock several times.
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    expect(service.lines).toEqual([]);
    expect(service.child.exitCode).toBeNull();
    return { h, service, releaseLock, startDevProgram };
  }

  test("resumes when the lock is released after the dev monitor clears its status", async () => {
    const { h, service, releaseLock } = await resumeWithHeldLock();
    await releaseLock();
    await waitFor(() => serviceRuns(h, service.pid));
  }, 40_000);

  test("pauses again if a new dev build takes over during the wait for the lock", async () => {
    const { h, service, releaseLock, startDevProgram } = await resumeWithHeldLock();
    await startDevProgram();
    await waitFor(() => servicePaused(h, service.pid));
    await releaseLock();
  }, 40_000);

  test.if(posix)(
    "says Dev build stopped. when there's no installed monitor",
    async () => {
      const h = await setup();
      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));
      expect(dev.lines).not.toContain(PAUSED_LINE);
      expect((await h.status()).paused).toBeNull();
      dev.child.kill("SIGINT");
      await dev.waitForLine(STOPPED_LINE);
      expect(await dev.exited).toBe(0);
      expect((await h.status()).handover).toBeNull();
    },
    30_000,
  );

  test.if(posix)(
    "stops the dev monitor and runs again when the process that started it is gone",
    async () => {
      const h = await setup();
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      const starter = h.startProgram();
      const dev = h.startDev({ starter: starter.pid });
      await waitFor(() => devRuns(h, dev.pid));
      expect((await h.status()).handover?.starter?.pid).toBe(starter.pid);

      starter.child.kill("SIGKILL");
      await starter.exited;
      // The paused monitor notices within a second, stops the dev monitor and starts again: a few
      // seconds of Bun work that can take more than 10 on a busy CI machine.
      await waitFor(
        () => serviceRuns(h, service.pid),
        25_000,
        "The service's monitor running again",
      );
      await dev.waitForLine(STOPPED_BY_COMMAND_LINE);
      expect((await h.status()).handover).toBeNull();
    },
    60_000,
  );

  test.if(posix)(
    "at its start, removes a record naming a process that's gone, or whose ID a later process got",
    async () => {
      const h = await setup();
      const copy = { folder: "/home/user/nido/.worktrees/editor", installed: false };
      const record = (pid: number, startedAt: string) =>
        JSON.stringify({
          schema: "nido.daemon-handover.v1",
          pid,
          startedAt,
          copy,
          starter: null,
        });
      const gone = h.startProgram();
      gone.child.kill("SIGKILL");
      await gone.exited;
      await mkdir(h.stateDir, { recursive: true });
      await writeFile(handoverRecordPath(h.stateDir), record(gone.pid, new Date().toISOString()));
      const first = h.startService();
      await waitFor(() => serviceRuns(h, first.pid));
      expect(await readHandoverRecord(h.stateDir)).toBeNull();
      first.child.kill("SIGTERM");
      await first.exited;

      // This program started after the record was written, so it isn't the dev monitor it names.
      const later = h.startProgram();
      const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
      await writeFile(handoverRecordPath(h.stateDir), record(later.pid, anHourAgo));
      const second = h.startService();
      await waitFor(() => serviceRuns(h, second.pid));
      expect(await readHandoverRecord(h.stateDir)).toBeNull();
    },
    40_000,
  );

  test.if(posix)(
    "pauses again when its process is killed and started again while the dev monitor runs",
    async () => {
      const h = await setup();
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));

      service.child.kill("SIGKILL");
      await service.exited;
      const restarted = h.startService();
      await waitFor(async () => (await h.status()).paused?.pid === restarted.pid);
      expect(await devRuns(h, dev.pid)).toBe(true);
      expect(restarted.child.exitCode).toBeNull();

      dev.child.kill("SIGINT");
      await waitFor(() => serviceRuns(h, restarted.pid));
    },
    40_000,
  );

  test.if(posix)(
    "a bun --watch rerun of the dev monitor is the same process, so there's no second handover",
    async () => {
      const h = await setup();
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      // A file of its own to save, so the rerun never touches the repository.
      const entry = join(h.base, "dev-entry.ts");
      const source = (run: number) =>
        `import { main } from ${JSON.stringify(resolve(import.meta.dir, "dev.ts"))};\nmain(); // run ${run}\n`;
      await writeFile(entry, source(1));
      const dev = h.startDev({ entry, watch: true });
      await dev.waitForLine(PAUSED_LINE);
      await waitFor(() => devRuns(h, dev.pid));
      await waitFor(() => servicePaused(h, service.pid));
      const before = await h.status();
      const heartbeat = before.health?.startedAt;

      await writeFile(entry, source(2));
      // The rerun writes a new status for the same process.
      await waitFor(async () => {
        const now = await h.status();
        return (
          now.health?.pid === dev.pid &&
          now.health.startedAt !== heartbeat &&
          now.state === "running"
        );
      });
      const after = await h.status();
      expect(after.handover).toEqual(before.handover);
      expect(after.paused).toEqual(before.paused);
      expect(dev.lines.filter((line) => line === PAUSED_LINE)).toHaveLength(1);
      expect(await readdir(recordsCopiesFolder(h.stateDir))).toHaveLength(1);
    },
    40_000,
  );

  test.if(posix)(
    "stops a monitor that can't pause, as before, and says how to bring the service back",
    async () => {
      const h = await setup();
      // A monitor run in a terminal from an installed copy, or an older one: its status has no role.
      const plain = h.startProgram(
        `const { runDaemon } = await import(${JSON.stringify(resolve(import.meta.dir, "runtime.ts"))});
         await runDaemon({ homePath: ${JSON.stringify(h.home)}, stateFolder: ${JSON.stringify(h.stateDir)} });`,
      );
      await waitFor(async () => (await h.status()).health?.pid === plain.pid);
      const dev = h.startDev();
      await dev.waitForLine(SERVICE_STOPPED_LINE);
      expect(await plain.exited).toBe(0);
      await waitFor(() => devRuns(h, dev.pid));
      expect(dev.lines).not.toContain(PAUSED_LINE);

      // The temporary account has the service installed.
      const servicePath = daemonServicePath(process.platform, { home: h.env.HOME });
      if (servicePath) {
        await mkdir(dirname(servicePath), { recursive: true });
        await writeFile(servicePath, "installed");
      }
      dev.child.kill("SIGINT");
      await dev.waitForLine(SERVICE_NOTE);
      expect(dev.lines).not.toContain(STOPPED_LINE);
    },
    40_000,
  );
});

describe("the Chats service across a handover", () => {
  test.if(posix)(
    "keeps one service from the service's monitor to a dev build and back, and stops it on stop",
    async () => {
      const h = await setup({ chatsService: true });
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      let pid = 0;
      await waitFor(
        async () => (pid = (await chatsService(h)) ?? 0) !== 0,
        15_000,
        "A Chats service",
      );

      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));
      await waitFor(() => servicePaused(h, service.pid));
      // Long enough for the dev monitor to have started a second service, had it not kept this one.
      await new Promise((done) => setTimeout(done, 1500));
      expect(await chatsService(h)).toBe(pid);

      dev.child.kill("SIGINT");
      await dev.waitForLine(STOPPED_RUNNING_AGAIN_LINE);
      await waitFor(() => serviceRuns(h, service.pid));
      await new Promise((done) => setTimeout(done, 1500));
      expect(await chatsService(h)).toBe(pid);

      expect(await stopDaemon(h.home, { env: h.env })).toBe(true);
      await waitFor(() => !isProcessAlive(pid), 15_000, "The Chats service stopped");
    },
    45_000,
  );

  test.if(posix)(
    "stops the service a dev build kept when the paused monitor and the dev build stop",
    async () => {
      const h = await setup({ chatsService: true });
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      let pid = 0;
      await waitFor(
        async () => (pid = (await chatsService(h)) ?? 0) !== 0,
        15_000,
        "A Chats service",
      );

      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));
      await waitFor(() => servicePaused(h, service.pid));

      expect(await stopDaemon(h.home, { env: h.env })).toBe(true);
      expect(isProcessAlive(pid)).toBe(false);
    },
    45_000,
  );
});

describe("commands run during a handover win", () => {
  /** A Home whose service's monitor is paused for a dev build. */
  async function duringHandover() {
    const h = await setup();
    const service = h.startService();
    await waitFor(() => serviceRuns(h, service.pid));
    const dev = h.startDev();
    await waitFor(() => devRuns(h, dev.pid));
    await waitFor(() => servicePaused(h, service.pid));
    const targetPath = join(h.base, "nido-daemon.service");
    await writeFile(targetPath, "installed");
    return { h, service, dev, targetPath };
  }

  /** Both monitors ended: the paused one exited, and the dev build said why its monitor stopped. */
  async function bothEnded(h: Harness, service: MonitorProcess, dev: MonitorProcess) {
    expect(await service.exited).toBe(0);
    await dev.waitForLine(STOPPED_BY_COMMAND_LINE);
    // The dev build's process stays, without a monitor.
    expect(dev.child.exitCode).toBeNull();
    const status = await h.status();
    expect(status.handover).toBeNull();
    expect(status.paused).toBeNull();
  }

  test.if(posix)(
    "stop ends both monitors",
    async () => {
      const { h, service, dev } = await duringHandover();
      expect(await stopDaemon(h.home, { env: h.env })).toBe(true);
      await bothEnded(h, service, dev);
      expect((await h.status()).health).toBeNull();
    },
    40_000,
  );

  test.if(posix)(
    "restart ends both monitors, then starts the service",
    async () => {
      const { h, service, dev, targetPath } = await duringHandover();
      let started: MonitorProcess | undefined;
      await restartDaemonForHome(h.home, {
        env: h.env,
        platform: "linux",
        targetPath,
        start: async () => {
          started = h.startService();
        },
      });
      await bothEnded(h, service, dev);
      expect(await serviceRuns(h, started?.pid)).toBe(true);
    },
    40_000,
  );

  test.if(posix)(
    "install ends both monitors, then installs the service",
    async () => {
      const { h, service, dev, targetPath } = await duringHandover();
      const installing = installDaemonForHome(h.home, {
        env: h.env,
        platform: "linux",
        targetPath,
        activate: false,
      });
      // Like the service manager, wait for install to rewrite the service file before starting
      // the service. Otherwise it can take over while install still waits for the dev monitor
      // to stop, leaving install waiting on the new service.
      await waitFor(async () => (await readFile(targetPath, "utf8")) !== "installed");
      const started = h.startService();
      await installing;
      await bothEnded(h, service, dev);
      expect(await serviceRuns(h, started.pid)).toBe(true);
    },
    40_000,
  );

  test.if(posix)(
    "uninstall ends both monitors",
    async () => {
      const { h, service, dev, targetPath } = await duringHandover();
      await uninstallDaemonForHome(h.home, {
        env: h.env,
        platform: "linux",
        targetPath,
        activate: false,
      });
      expect(await service.exited).toBe(0);
      await dev.waitForLine(STOPPED_BY_COMMAND_LINE);
      expect(existsSync(h.stateDir)).toBe(false);
    },
    40_000,
  );

  test.if(posix)(
    "home use ends both monitors, then runs the service for the Home",
    async () => {
      const { h, service, dev, targetPath } = await duringHandover();
      let started: MonitorProcess | undefined;
      await moveDaemonToHome(h.home, h.home, {
        env: h.env,
        platform: "linux",
        targetPath,
        service: {
          unload: async () => undefined,
          load: async () => {
            started = h.startService();
          },
        },
      });
      await bothEnded(h, service, dev);
      expect(await serviceRuns(h, started?.pid)).toBe(true);
    },
    40_000,
  );
});
