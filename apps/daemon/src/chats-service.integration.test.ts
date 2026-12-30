import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  chatsServicePlaces,
  chatsStatePlaces,
  createId,
  isProcessAlive,
  readChatsServiceHealth,
} from "@nido/core";
import { acquireCatalogLock, hostileFolder } from "@nido/core/testing";
import {
  chatsServiceCommand,
  superviseChatsService,
  type ChatsServiceLaunch,
  type ChatsServiceSupervisor,
} from "./chats-service.js";
import { requestDaemonStop, daemonStopRequestPath } from "./health.js";
import { monitorHome } from "./runtime.js";
import { waitFor } from "./testing/handover-harness.js";

const FAKE = join(import.meta.dir, "testing", "fake-chats-service.ts");

const folders: string[] = [];
const supervisors: ChatsServiceSupervisor[] = [];
const pids: number[] = [];

afterEach(async () => {
  await Promise.all(supervisors.splice(0).map((supervisor) => supervisor.stop()));
  for (const pid of pids.splice(0)) if (isProcessAlive(pid)) process.kill(pid, "SIGKILL");
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

// Short, so the real service's socket path stays under macOS's limit.
async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nd-"));
  folders.push(folder);
  return folder;
}

function healthPath(stateFolder: string): string {
  return chatsServicePlaces(chatsStatePlaces(stateFolder).service).health;
}

/** The fake service in `stateFolder`, which notes each start in `starts`. */
function fakeLaunch(
  stateFolder: string,
  options: Partial<ChatsServiceLaunch> & { crash?: boolean } = {},
): ChatsServiceLaunch {
  return {
    command: [process.execPath, FAKE, "--state-dir", stateFolder],
    env: {
      ...process.env,
      FAKE_CHATS_STARTS: join(stateFolder, "starts.txt"),
      FAKE_CHATS_CRASH: options.crash ? "1" : "0",
    },
    stateFolder,
    firstRetryMs: 50,
    checkMs: 50,
    ...options,
  };
}

/** A supervisor that notes the service it starts in `monitorFolder`, the stand-in for a monitor's. */
function supervise(
  launch: ChatsServiceLaunch,
  monitorFolder = launch.stateFolder,
): ChatsServiceSupervisor {
  const supervisor = superviseChatsService(launch, monitorFolder);
  supervisors.push(supervisor);
  return supervisor;
}

/** Each start the fake noted: its process ID and when it started. */
async function starts(stateFolder: string): Promise<Array<{ pid: number; at: number }>> {
  const text = await readFile(join(stateFolder, "starts.txt"), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [pid = "", at = ""] = line.split(" ");
      return { pid: Number(pid), at: Number(at) };
    });
}

/** Waits until the health file names a running service other than `not`, and gives its ID. */
async function runningService(
  stateFolder: string,
  not?: number,
  timeoutMs = 4000,
): Promise<number> {
  let pid = 0;
  await waitFor(
    async () => {
      const health = await readChatsServiceHealth(healthPath(stateFolder));
      pid = health && health.pid !== not && isProcessAlive(health.pid) ? health.pid : 0;
      return pid !== 0;
    },
    timeoutMs,
    "A running Chats service",
  ).catch(async (error: unknown) => {
    // The timeout alone can't tell us where startup stopped.
    const { log } = chatsServicePlaces(chatsStatePlaces(stateFolder).service);
    const text = await readFile(log, "utf8").catch(() => "");
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${reason}\nService log: ${text || "empty"}`, { cause: error });
  });
  pids.push(pid);
  return pid;
}

/** Writes the service lock as a service in process `pid` holds it. */
async function writeLock(stateFolder: string, pid: number): Promise<void> {
  const path = chatsServicePlaces(chatsStatePlaces(stateFolder).service).lock;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ pid, startedAt: null }));
}

/** Each stop the fake noted once its running turn ended. */
async function stops(stateFolder: string): Promise<string[]> {
  const text = await readFile(join(stateFolder, "stops.txt"), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean);
}

/** The fake service with a turn that runs `turnMs` after SIGTERM. */
function launchWithTurn(
  stateFolder: string,
  turnMs: number,
  options: Partial<ChatsServiceLaunch> = {},
) {
  const launch = fakeLaunch(stateFolder, options);
  return {
    ...launch,
    env: {
      ...launch.env,
      FAKE_CHATS_TURN_MS: String(turnMs),
      FAKE_CHATS_STOPS: join(stateFolder, "stops.txt"),
    },
  };
}

describe("superviseChatsService", () => {
  test("starts the service, and stops the one it started", async () => {
    const stateFolder = await tempFolder();
    const supervisor = supervise(fakeLaunch(stateFolder));
    const pid = await runningService(stateFolder);

    await supervisor.stop();
    expect(isProcessAlive(pid)).toBe(false);
    expect(await starts(stateFolder)).toHaveLength(1);
  });

  test("runs nothing from the monitor's folder", async () => {
    const stateFolder = await tempFolder();
    const folder = await hostileFolder(await tempFolder(), {});
    const previous = process.cwd();
    process.chdir(folder.path);
    try {
      supervise(fakeLaunch(stateFolder));
      await runningService(stateFolder);
    } finally {
      process.chdir(previous);
    }
    expect(folder.scriptRan()).toBe(false);
  });

  test("starts it again after a crash", async () => {
    const stateFolder = await tempFolder();
    supervise(fakeLaunch(stateFolder));
    const first = await runningService(stateFolder);

    process.kill(first, "SIGKILL");
    const second = await runningService(stateFolder, first);
    expect(second).not.toBe(first);
    expect((await starts(stateFolder)).map((start) => start.pid)).toEqual([first, second]);
  });

  test("waits longer after each crash in a row", async () => {
    const stateFolder = await tempFolder();
    const supervisor = supervise(
      fakeLaunch(stateFolder, { crash: true, firstRetryMs: 100, maxRetryMs: 1000 }),
    );
    // Each start is a new Bun process, which can be slow on a busy machine.
    await waitFor(async () => (await starts(stateFolder)).length >= 4, 9000, "Four starts");
    await supervisor.stop();

    const at = (await starts(stateFolder)).map((start) => start.at);
    const gaps = at.slice(1).map((time, index) => time - (at[index] ?? 0));
    // Each wait comes after the crash and before the next start, so a gap is at least its wait.
    expect(gaps[0]).toBeGreaterThanOrEqual(100);
    expect(gaps[1]).toBeGreaterThanOrEqual(200);
    expect(gaps[2]).toBeGreaterThanOrEqual(400);
  }, 10_000);

  test("leaves a running service that holds the lock alone, and starts one once it's gone", async () => {
    const stateFolder = await tempFolder();
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
      windowsHide: true,
    });
    const otherExited = new Promise((done) => other.once("exit", done));
    const otherPid = other.pid ?? 0;
    pids.push(otherPid);
    await writeLock(stateFolder, otherPid);

    const supervisor = supervise(fakeLaunch(stateFolder));
    await new Promise((done) => setTimeout(done, 300));
    expect(await starts(stateFolder)).toEqual([]);

    // Started by hand, so stopping leaves it running.
    await supervisor.stop();
    expect(isProcessAlive(otherPid)).toBe(true);

    supervise(fakeLaunch(stateFolder));
    other.kill("SIGKILL");
    await otherExited;
    await runningService(stateFolder, otherPid);
    expect(await starts(stateFolder)).toHaveLength(1);
  });

  test("starts it when its lock names a process that's gone", async () => {
    const stateFolder = await tempFolder();
    const gone = spawn(process.execPath, ["-e", ""], { stdio: "ignore", windowsHide: true });
    await new Promise((done) => gone.once("exit", done));
    await writeLock(stateFolder, gone.pid ?? 0);

    supervise(fakeLaunch(stateFolder));
    await runningService(stateFolder, gone.pid);
  });
});

describe("handing the service over", () => {
  test("leaves it running, and the next supervisor keeps it and stops it", async () => {
    const stateFolder = await tempFolder();
    const first = supervise(fakeLaunch(stateFolder));
    const pid = await runningService(stateFolder);

    await first.handOver();
    expect(isProcessAlive(pid)).toBe(true);

    const next = supervise(fakeLaunch(stateFolder));
    await new Promise((done) => setTimeout(done, 300));
    expect(isProcessAlive(pid)).toBe(true);
    await next.stop();
    expect(isProcessAlive(pid)).toBe(false);
    expect(await starts(stateFolder)).toHaveLength(1);
  });

  test("logs to the service log, not the stderr of the monitor that started it", async () => {
    const stateFolder = await tempFolder();
    const first = supervise(fakeLaunch(stateFolder));
    const pid = await runningService(stateFolder);
    await first.handOver();

    const log = chatsServicePlaces(chatsStatePlaces(stateFolder).service).log;
    await waitFor(
      async () => (await readFile(log, "utf8").catch(() => "")).includes(`${pid} started`),
      4000,
      "The service log line",
    );
  });

  // Windows has no such file modes.
  test.skipIf(process.platform === "win32")(
    "keeps the service folder and its log private to this user",
    async () => {
      const stateFolder = await tempFolder();
      supervise(fakeLaunch(stateFolder));
      await runningService(stateFolder);

      const log = chatsServicePlaces(chatsStatePlaces(stateFolder).service).log;
      expect((await stat(dirname(log))).mode & 0o777).toBe(0o700);
      expect((await stat(log)).mode & 0o777).toBe(0o600);
    },
  );

  test("starts it again when the kept service crashes", async () => {
    const stateFolder = await tempFolder();
    const first = supervise(fakeLaunch(stateFolder));
    const pid = await runningService(stateFolder);
    await first.handOver();

    supervise(fakeLaunch(stateFolder));
    process.kill(pid, "SIGKILL");
    await runningService(stateFolder, pid);
    expect(await starts(stateFolder)).toHaveLength(2);
  });
});

describe("stopping the service", () => {
  // On Windows, SIGTERM ends a process at once.
  test.skipIf(process.platform === "win32")("waits for a running turn to end", async () => {
    const stateFolder = await tempFolder();
    const supervisor = supervise(launchWithTurn(stateFolder, 1000));
    const pid = await runningService(stateFolder);

    await supervisor.stop();
    expect(isProcessAlive(pid)).toBe(false);
    expect(await stops(stateFolder)).toEqual([`${pid} turn ended`]);
  });

  test.skipIf(process.platform === "win32")(
    "waits for a running turn in a service it kept",
    async () => {
      const stateFolder = await tempFolder();
      const first = supervise(launchWithTurn(stateFolder, 1000));
      const pid = await runningService(stateFolder);
      await first.handOver();

      await supervise(launchWithTurn(stateFolder, 1000)).stop();
      expect(isProcessAlive(pid)).toBe(false);
      expect(await stops(stateFolder)).toEqual([`${pid} turn ended`]);
    },
  );

  test("ends it when a turn runs past the wait", async () => {
    const stateFolder = await tempFolder();
    const supervisor = supervise(launchWithTurn(stateFolder, 5000, { stopTimeoutMs: 300 }));
    const pid = await runningService(stateFolder);

    const started = Date.now();
    await supervisor.stop();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(isProcessAlive(pid)).toBe(false);
    expect(await stops(stateFolder)).toEqual([]);
  });
});

describe("the monitor and the Chats service", () => {
  test("runs the service while it monitors, and stops it when it stops", async () => {
    const base = await tempFolder();
    const home = join(base, "home");
    const stateFolder = join(base, "monitor");
    await mkdir(join(home, ".nido"), { recursive: true });
    await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));

    const ended = monitorHome({
      homePath: home,
      stateFolder,
      releaseLock: async () => undefined,
      chatsService: fakeLaunch(base),
    });
    const pid = await runningService(base);

    await requestDaemonStop(daemonStopRequestPath(stateFolder));
    expect(await ended).toBe("stop-requested");
    expect(isProcessAlive(pid)).toBe(false);
  });

  // The two 10s waits must overlap to fit within the 15s allowed by `stopLockHolder`.
  test.skipIf(process.platform === "win32")(
    "finishes waiting changes while the service's turns end",
    async () => {
      const base = await tempFolder();
      const home = join(base, "home");
      const nest = join(home, "nests", "notes");
      const stateFolder = join(base, "monitor");
      const nestId = createId();
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "notes", path: "nests/notes" }] }),
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "notes", purpose: "personal" }),
      );
      // Block the startup refresh so it is still running when shutdown starts.
      const releaseCatalog = await acquireCatalogLock(nest);
      try {
        let released = 0;
        const ended = monitorHome({
          homePath: home,
          stateFolder,
          releaseLock: async () => {
            released = Date.now();
          },
          chatsService: launchWithTurn(base, 60_000, { stopTimeoutMs: 2000 }),
          finishChangesMs: 2000,
        });
        await runningService(base, undefined, 20_000);
        const started = Date.now();
        await requestDaemonStop(daemonStopRequestPath(stateFolder));
        expect(await ended).toBe("stop-requested");
        // Measure lock release. Returning from `monitorHome` also requires the startup refresh to finish.
        expect(released - started).toBeGreaterThanOrEqual(1900);
        expect(released - started).toBeLessThan(3900);
      } finally {
        await releaseCatalog();
      }
    },
    30_000,
  );

  test("starts the service and keeps it running when every Nest fails", async () => {
    const base = await tempFolder();
    const home = join(base, "home");
    const stateFolder = join(base, "monitor");
    await mkdir(join(home, ".nido"), { recursive: true });
    // Neither Nest's folder exists.
    const nests = ["one", "two"].map((slug) => ({ id: createId(), slug, path: `nests/${slug}` }));
    await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));

    let ready = false;
    const ended = monitorHome({
      homePath: home,
      stateFolder,
      releaseLock: async () => undefined,
      chatsService: fakeLaunch(base),
      onReady: () => {
        ready = true;
      },
    });
    const pid = await runningService(base);
    await waitFor(async () => ready, 5000, "The end of the monitor's first check");
    expect(isProcessAlive(pid)).toBe(true);

    await requestDaemonStop(daemonStopRequestPath(stateFolder));
    expect(await ended).toBe("stop-requested");
    expect(isProcessAlive(pid)).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "gives a running turn time to end when it stops",
    async () => {
      const base = await tempFolder();
      const home = join(base, "home");
      const stateFolder = join(base, "monitor");
      await mkdir(join(home, ".nido"), { recursive: true });
      await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));

      const ended = monitorHome({
        homePath: home,
        stateFolder,
        releaseLock: async () => undefined,
        chatsService: launchWithTurn(base, 1500),
      });
      const pid = await runningService(base);

      await requestDaemonStop(daemonStopRequestPath(stateFolder));
      expect(await ended).toBe("stop-requested");
      expect(isProcessAlive(pid)).toBe(false);
      expect(await stops(base)).toEqual([`${pid} turn ended`]);
    },
  );

  // Point 28: the daemon can start and watch the real Chats service.
  test("starts the real Chats service, and starts it again after a crash", async () => {
    const stateFolder = await tempFolder();
    const supervisor = supervise({
      command: chatsServiceCommand(stateFolder, stateFolder),
      env: process.env,
      stateFolder,
      firstRetryMs: 50,
    });
    // The real service once took over 10s to start on Windows CI.
    const first = await runningService(stateFolder, undefined, 30_000);
    const health = await readChatsServiceHealth(healthPath(stateFolder));
    expect(await getHealth(health?.socket ?? "")).toEqual(health);

    process.kill(first, "SIGKILL");
    const second = await runningService(stateFolder, first, 30_000);
    const again = await readChatsServiceHealth(healthPath(stateFolder));
    expect(again?.pid).toBe(second);
    expect(await getHealth(again?.socket ?? "")).toEqual(again);

    await supervisor.stop();
    expect(isProcessAlive(second)).toBe(false);
    // On Windows the service is ended without its own cleanup.
    if (process.platform !== "win32") expect(existsSync(healthPath(stateFolder))).toBe(false);
  }, 70_000);
});

// `GET /v1/health` over `node:net`, which reaches a Windows named pipe as well as a socket file.
function getHealth(socket: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let text = "";
    const connection = connect(socket, () =>
      connection.write("GET /v1/health HTTP/1.1\r\nHost: chats\r\nConnection: close\r\n\r\n"),
    );
    connection.setEncoding("utf8");
    connection.on("data", (chunk: string) => (text += chunk));
    connection.on("error", reject);
    connection.on("close", () => {
      try {
        resolve(JSON.parse(text.split("\r\n\r\n")[1] ?? ""));
      } catch (error) {
        reject(error);
      }
    });
  });
}
