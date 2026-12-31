import { describe, expect, test } from "bun:test";
import { execFile, spawn } from "node:child_process";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  createId,
  daemonStateFolder,
  isDaemonUpToDate,
  listTrash,
  moveToTrash,
  readContentHistory,
  refreshNestCatalog,
  takeNestTurn,
  unfinishedChangesPath,
  updateSettings,
  watchDirectoryTree,
} from "@nido/core";
import {
  acquireCatalogLock,
  canLockFolders,
  temporaryLocatorEnv,
  writeGitRepository,
} from "@nido/core/testing";
import { nestHistoryPaths, readHistoryStatus, readHistoryWriter } from "@nido/core/versioning";
import { saveNestHistory } from "@nido/core/versioning-write";
import { getDaemonStatus, stopDaemon } from "./api.js";
import { CHATS_SERVICE_ENV } from "./chats-service.js";
import {
  clearUnfinishedChanges,
  daemonStopRequestPath,
  requestDaemonStop,
  writeUnfinishedChanges,
} from "./health.js";
import { monitorHome, runDaemon, type MonitorEnd, type MonitorOptions } from "./runtime.js";

const execFileAsync = promisify(execFile);

// These tests are about the monitor alone: the monitors they start start no Chats service.
const monitorOnly = { ...process.env, [CHATS_SERVICE_ENV]: "off" };

async function waitFor(
  predicate: () => Promise<boolean>,
  timeoutMs = 5000,
  intervalMs = 50,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
  }
  throw new Error(`Condition was not met within ${timeoutMs}ms`);
}

/**
 * Where a test's monitor keeps its files: a state folder under `base`, never the real one. Call it
 * once `home` exists, since the folder's name comes from the Home's real path.
 */
function monitorPlaces(
  base: string,
  home: string,
): { env: Record<string, string>; stateDir: string } {
  const env = temporaryLocatorEnv(join(base, "state"));
  return { env, stateDir: daemonStateFolder(home, { env }) ?? "" };
}

/** Whether the monitor watches the Nest `nestId` and has cataloged every change it saw there. */
async function upToDate(
  home: string,
  env: Record<string, string>,
  nestId: string,
): Promise<boolean> {
  return isDaemonUpToDate(await getDaemonStatus(home, { env }), nestId);
}

describe("daemon runtime integration", () => {
  test("catches startup changes, watches live edits, blocks duplicate daemon, and stops cleanly", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nest = join(home, "nests", "dogfood");
    const nestId = createId();
    const daemonEntry = resolve(import.meta.dir, "index.ts");
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({
          version: 1,
          nests: [{ id: nestId, slug: "dogfood", path: "nests/dogfood" }],
        }),
        "utf8",
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "dogfood", purpose: "personal" }),
        "utf8",
      );

      await refreshNestCatalog(nest, { source: "on-demand" });
      const { env, stateDir } = monitorPlaces(base, home);
      // A status temp file an earlier daemon left when it stopped mid-write.
      const leftoverTemp = join(stateDir, "status.json.4242.tmp");
      await mkdir(stateDir, { recursive: true });
      await writeFile(leftoverTemp, "{}", "utf8");
      const longAgo = new Date(Date.now() - 10 * 60_000);
      await utimes(leftoverTemp, longAgo, longAgo);
      await writeFile(join(nest, "offline.txt"), "created while daemon off", "utf8");

      child = spawn(
        process.execPath,
        [
          daemonEntry,
          "run",
          "--home",
          home,
          "--state-dir",
          stateDir,
          "--debounce-ms",
          "50",
          "--integrity-ms",
          "2000",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );

      await waitFor(() => upToDate(home, env, nestId));
      // This checkout has no installed marker, so the monitor runs as a dev build.
      expect((await getDaemonStatus(home, { env })).health?.copy).toEqual({
        folder: await realpath(resolve(import.meta.dir, "..", "..", "..")),
        installed: false,
      });
      await expect(access(leftoverTemp)).rejects.toThrow();
      expect(await readFile(join(stateDir, "lock.json"), "utf8")).toContain("pid");
      await waitFor(async () =>
        (await readContentHistory(nest)).some(
          (event) =>
            event.type === "created" && event.path === "offline.txt" && event.source === "startup",
        ),
      );

      await writeFile(join(nest, "live.txt"), "one", "utf8");
      await waitFor(async () =>
        (await readContentHistory(nest)).some(
          (event) =>
            event.type === "created" && event.path === "live.txt" && event.source === "daemon",
        ),
      );

      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
      await writeFile(join(nest, "live.txt"), "two changed", "utf8");
      await waitFor(async () =>
        (await readContentHistory(nest)).some(
          (event) =>
            event.type === "updated" && event.path === "live.txt" && event.source === "daemon",
        ),
      );

      await mkdir(join(nest, "deleted-directory"));
      await writeFile(join(nest, "deleted-directory", "child.txt"), "child", "utf8");
      await waitFor(async () =>
        (await readContentHistory(nest)).some(
          (event) => event.type === "created" && event.path === "deleted-directory",
        ),
      );
      await rm(join(nest, "deleted-directory"), { recursive: true, force: true });
      await waitFor(async () =>
        (await readContentHistory(nest)).some(
          (event) => event.type === "deleted" && event.path === "deleted-directory",
        ),
      );

      const secondNest = join(home, "nests", "second");
      const secondNestId = createId();
      await mkdir(join(secondNest, ".nido"), { recursive: true });
      await writeFile(
        join(secondNest, ".nido", "nest.json"),
        JSON.stringify({
          version: 1,
          id: secondNestId,
          displayName: "second",
          purpose: "personal",
        }),
        "utf8",
      );
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({
          version: 1,
          nests: [
            { id: nestId, slug: "dogfood", path: "nests/dogfood" },
            { id: secondNestId, slug: "second", path: "nests/second" },
          ],
        }),
        "utf8",
      );
      await waitFor(() => upToDate(home, env, secondNestId));
      await expect(
        readFile(join(secondNest, ".nido", "catalog", "index.json"), "utf8"),
      ).resolves.toContain("nido.reconciliation-index.v1");

      const duplicate = spawn(
        process.execPath,
        [daemonEntry, "run", "--home", home, "--state-dir", stateDir],
        {
          env: monitorOnly,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      let duplicateError = "";
      duplicate.stderr?.on("data", (chunk) => {
        duplicateError += String(chunk);
      });
      const duplicateCode = await new Promise<number | null>((resolvePromise) =>
        duplicate.once("exit", resolvePromise),
      );
      expect(duplicateCode).not.toBe(0);
      // `nido-daemon run` prints the lock's error as it is.
      expect(duplicateError).toBe(
        `Unable to start the background monitor: it's already running (pid ${child.pid}).\n`,
      );

      // A ceiling against a hang, not a speed check: a busy machine can take a while to stop it.
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
      expect((await getDaemonStatus(home, { env })).health).toBeNull();
      const exitCode = await new Promise<number | null>((resolvePromise) => {
        if (!child || child.exitCode !== null) {
          resolvePromise(child?.exitCode ?? null);
          return;
        }
        child.once("exit", resolvePromise);
      });
      expect(exitCode).toBe(0);

      await expect(readFile(join(stateDir, "status.json"), "utf8")).rejects.toThrow();
      // Its own files are this computer's, so none of them go in the Home.
      await expect(access(join(home, ".nido", "daemon"))).rejects.toThrow();
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("records nothing when Git commits in a Nest", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "code");
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "code", path: "nests/code" }] }),
        "utf8",
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "code", purpose: "personal" }),
        "utf8",
      );
      await writeGitRepository(nest);
      await writeFile(join(nest, "readme.md"), "# Code\n", "utf8");
      await refreshNestCatalog(nest, { source: "on-demand" });
      const { env, stateDir } = monitorPlaces(base, home);

      child = spawn(
        process.execPath,
        [
          resolve(import.meta.dir, "index.ts"),
          "run",
          "--home",
          home,
          "--state-dir",
          stateDir,
          "--debounce-ms",
          "50",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );
      await waitFor(() => upToDate(home, env, nestId));

      const git = (...args: string[]) =>
        execFileAsync("git", [
          "-C",
          nest,
          "-c",
          "user.name=Nido",
          "-c",
          "user.email=nido@example.com",
          ...args,
        ]);
      await git("add", "readme.md");
      await git("commit", "-q", "-m", "First");
      // A change after the commit: once it's recorded, so is anything the commit set off.
      await writeFile(join(nest, "after.md"), "# After\n", "utf8");
      await waitFor(async () =>
        (await readContentHistory(nest)).some((event) => event.path === "after.md"),
      );

      expect(
        (await readContentHistory(nest)).map((event) => `${event.type} ${event.path}`),
      ).toEqual(["created after.md"]);

      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("rewrites its status on every heartbeat while nothing changes", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
      const { env, stateDir } = monitorPlaces(base, home);
      child = spawn(
        process.execPath,
        [
          resolve(import.meta.dir, "index.ts"),
          "run",
          "--home",
          home,
          "--state-dir",
          stateDir,
          "--heartbeat-ms",
          "50",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );

      const beats = new Set<string>();
      await waitFor(async () => {
        const { health } = await getDaemonStatus(home, { env });
        if (health) beats.add(health.updatedAt);
        return beats.size >= 3;
      });
      expect((await getDaemonStatus(home, { env })).health?.heartbeatMs).toBe(50);
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("marks a Nest pending from its first change until that change is cataloged", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "notes");
    let child: ReturnType<typeof spawn> | undefined;

    try {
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
      const { env, stateDir } = monitorPlaces(base, home);
      // A long debounce keeps the change pending long enough to see, and a fast heartbeat shows it.
      child = spawn(
        process.execPath,
        [
          resolve(import.meta.dir, "index.ts"),
          "run",
          "--home",
          home,
          "--state-dir",
          stateDir,
          "--debounce-ms",
          "500",
          "--heartbeat-ms",
          "50",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );
      const notes = async () =>
        (await getDaemonStatus(home, { env })).health?.nests.find((entry) => entry.id === nestId);
      // Its startup refresh clears the mark it had since the monitor started.
      await waitFor(async () => (await notes())?.lastReconcileAt !== undefined);
      expect((await notes())?.pendingSince).toBeUndefined();

      await writeFile(join(nest, "change.txt"), "changed", "utf8");
      await waitFor(async () => (await notes())?.pendingSince !== undefined);
      expect((await getDaemonStatus(home, { env })).catchingUpSince).toBe(
        (await notes())?.pendingSince ?? "",
      );
      await waitFor(async () => (await notes())?.pendingSince === undefined);
      const done = await notes();
      expect(done?.lastLagMs).toBeGreaterThanOrEqual(500);
      expect(done?.longestLagMs).toBeGreaterThanOrEqual(done?.lastLagMs ?? 0);
      expect((await getDaemonStatus(home, { env })).catchingUpSince).toBeNull();
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: its status says running before its startup refresh, but a stop request was only
  // read once that refresh was done, so `nido daemon stop` timed out on a big Nest.
  test("stops on request while its startup refresh is still running", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "busy");
    let child: ReturnType<typeof spawn> | undefined;
    let releaseCatalog: (() => Promise<void>) | undefined;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "busy", path: "nests/busy" }] }),
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "busy", purpose: "personal" }),
      );
      // Its startup refresh waits for this lock, standing in for a refresh that takes a while.
      releaseCatalog = await acquireCatalogLock(nest);
      const { env, stateDir } = monitorPlaces(base, home);
      child = spawn(
        process.execPath,
        [resolve(import.meta.dir, "index.ts"), "run", "--home", home, "--state-dir", stateDir],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );
      await waitFor(async () => (await getDaemonStatus(home, { env })).state === "running");
      expect(await upToDate(home, env, nestId)).toBe(false);

      // Within the default 5s, which the held lock would outlast if the request waited for it.
      expect(await stopDaemon(home, { env })).toBe(true);
      expect((await getDaemonStatus(home, { env })).health).toBeNull();
    } finally {
      await releaseCatalog?.();
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: a change seen just before a Nest left home.json still refreshed it, writing into
  // its .nido and listing it in the status again.
  test("stops refreshing a Nest once it leaves home.json, even with a change pending", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const kept = { id: createId(), slug: "kept" };
    const left = { id: createId(), slug: "left" };
    const nestPath = (slug: string) => join(home, "nests", slug);
    const register = (nests: Array<{ id: string; slug: string }>) =>
      writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({
          version: 1,
          nests: nests.map(({ id, slug }) => ({ id, slug, path: `nests/${slug}` })),
        }),
        "utf8",
      );
    const watchedSlugs = async () =>
      ((await getDaemonStatus(home, { env })).health?.nests ?? []).map((nest) => nest.slug);
    const recordedPaths = async () =>
      (await readContentHistory(nestPath("left"))).map((event) => event.path);
    const sleep = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
    let child: ReturnType<typeof spawn> | undefined;
    let env: Record<string, string> = {};

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      const places = monitorPlaces(base, home);
      env = places.env;
      for (const nest of [kept, left]) {
        await mkdir(join(nestPath(nest.slug), ".nido"), { recursive: true });
        await writeFile(
          join(nestPath(nest.slug), ".nido", "nest.json"),
          JSON.stringify({ version: 1, id: nest.id, displayName: nest.slug, purpose: "personal" }),
          "utf8",
        );
      }
      await register([kept]);

      // A long wait before each refresh, so a change can still be waiting when its Nest leaves.
      child = spawn(
        process.execPath,
        [
          resolve(import.meta.dir, "index.ts"),
          "run",
          "--home",
          home,
          "--state-dir",
          places.stateDir,
          "--debounce-ms",
          "500",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );
      await waitFor(() => upToDate(home, env, kept.id));

      await register([kept, left]);
      await waitFor(() => upToDate(home, env, left.id));
      await writeFile(join(nestPath("left"), "early.txt"), "early", "utf8");
      await waitFor(async () => (await recordedPaths()).includes("early.txt"));

      await register([kept]);
      await sleep(200);
      await writeFile(join(nestPath("left"), "late.txt"), "late", "utf8");
      await waitFor(async () => !(await watchedSlugs()).includes("left"));
      // Past the time the change in it would have been refreshed.
      await sleep(1200);

      expect(await recordedPaths()).not.toContain("late.txt");
      expect(await watchedSlugs()).toEqual(["kept"]);
      // Its pending and lag marks went with it.
      const status = await getDaemonStatus(home, { env });
      expect(status.health?.nests.map((nest) => nest.id)).toEqual([kept.id]);
      expect(status.catchingUpSince).toBeNull();
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: a periodic refresh that finished after the stop opened new watchers and wrote the
  // status back, so the monitor never exited.
  test("exits and leaves no status when stopped while a periodic refresh runs", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "busy");
    let child: ReturnType<typeof spawn> | undefined;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "busy", path: "nests/busy" }] }),
        "utf8",
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "busy", purpose: "personal" }),
        "utf8",
      );
      for (let index = 0; index < 50; index += 1) {
        await writeFile(join(nest, `file-${index}.txt`), String(index), "utf8");
      }
      const { env, stateDir } = monitorPlaces(base, home);

      // Refreshing every 20ms keeps one running, so the stop lands in the middle of it.
      child = spawn(
        process.execPath,
        [
          resolve(import.meta.dir, "index.ts"),
          "run",
          "--home",
          home,
          "--state-dir",
          stateDir,
          "--integrity-ms",
          "20",
        ],
        { env: monitorOnly, stdio: "ignore", windowsHide: true },
      );
      const exited = new Promise<number | null>((resolvePromise) =>
        child?.once("exit", resolvePromise),
      );
      await waitFor(async () => (await getDaemonStatus(home, { env })).state === "running");
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));

      // Ceilings against a hang, not speed checks.
      expect(await stopDaemon(home, { env, timeoutMs: 15_000 })).toBe(true);
      const exitCode = await Promise.race([
        exited,
        new Promise<string>((resolvePromise) =>
          setTimeout(() => resolvePromise("still running"), 15_000),
        ),
      ]);
      expect(exitCode).toBe(0);
      await expect(readFile(join(stateDir, "status.json"), "utf8")).rejects.toThrow();
    } finally {
      if (child && child.exitCode === null) child.kill();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: on a signal, the stop poll saw the monitor stopping and returned while the first
  // stop was still clearing the status, so the process exited and left a "stopping" status.
  test("returns from a signal only once it has cleared its status and let go of the lock", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "work");
    let letGo: () => void = () => undefined;
    const lockHeld = new Promise<void>((resolvePromise) => {
      letGo = resolvePromise;
    });
    let releasing = false;

    try {
      await mkdir(join(home, ".nido"), { recursive: true });
      await mkdir(join(nest, ".nido"), { recursive: true });
      await writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "work", path: "nests/work" }] }),
      );
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nestId, displayName: "work", purpose: "personal" }),
      );
      const { stateDir } = monitorPlaces(base, home);
      let ready: () => void = () => undefined;
      const started = new Promise<void>((resolvePromise) => {
        ready = resolvePromise;
      });
      let returned = false;
      const ended = monitorHome({
        homePath: home,
        stateFolder: stateDir,
        onReady: () => ready(),
        // Held until the test lets go, standing in for a slow last write.
        releaseLock: async () => {
          releasing = true;
          await lockHeld;
        },
      }).finally(() => {
        returned = true;
      });
      await started;

      process.emit("SIGINT");
      await waitFor(async () => releasing);
      // Several turns of the 100ms stop poll, which used to return here.
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
      expect(returned).toBe(false);

      letGo();
      expect(await ended).toBe("signal");
      await expect(readFile(join(stateDir, "status.json"), "utf8")).rejects.toThrow();
    } finally {
      letGo();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  // Regression: a Nest counted as up to date once its watcher was set up after its startup
  // refresh, so a change made in between was never cataloged and reads skipped their refresh.
  test("keeps a Nest pending until a change made while its watcher starts is cataloged", async () => {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-runtime-"));
    const home = join(base, "nido");
    const nestId = createId();
    const nest = join(home, "nests", "notes");
    let running: Promise<void> | undefined;

    try {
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
      // Cataloged once, so the history records a file added since.
      await refreshNestCatalog(nest, { source: "on-demand" });
      const { env, stateDir } = monitorPlaces(base, home);
      let changed = false;
      running = runDaemon({
        homePath: home,
        stateFolder: stateDir,
        heartbeatMs: 50,
        // The change lands before the watcher exists, so only a refresh can see it.
        watchDirectoryTree: async (rootPath, onSignal) => {
          if (!changed) {
            changed = true;
            await writeFile(join(nest, "while-watching.md"), "added while the watcher starts\n");
          }
          return watchDirectoryTree(rootPath, onSignal);
        },
      });

      await waitFor(() => upToDate(home, env, nestId), 15_000);
      const history = await readContentHistory(nest);
      expect(history.some((event) => event.path === "while-watching.md")).toBe(true);
      expect(await stopDaemon(home, { env, timeoutMs: 30_000 })).toBe(true);
      await running;
    } finally {
      await stopDaemon(home, { env: monitorPlaces(base, home).env }).catch(() => undefined);
      await running?.catch(() => undefined);
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("a Home where one Nest fails", () => {
  /** Two registered Nests, `first` and `second`, and a monitor that `start` runs in this process. */
  async function twoNests() {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-failing-"));
    const home = join(base, "nido");
    const nestAt = (slug: string) => ({ id: createId(), slug, path: join(home, "nests", slug) });
    const first = nestAt("first");
    const second = nestAt("second");
    await mkdir(join(home, ".nido"), { recursive: true });
    // Rewriting `home.json` makes the monitor check every Nest again, as its timer does.
    let checks = 0;
    const checkAgain = () =>
      writeFile(
        join(home, ".nido", "home.json"),
        JSON.stringify({
          version: 1,
          nests: [first, second].map(({ id, slug }) => ({ id, slug, path: `nests/${slug}` })),
        }) + "\n".repeat(checks++),
      );
    await checkAgain();
    for (const { path, id, slug } of [first, second]) {
      await mkdir(join(path, ".nido"), { recursive: true });
      await writeFile(
        join(path, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id, displayName: slug, purpose: "personal" }),
      );
      await writeFile(join(path, "note.txt"), "note");
    }
    const { env, stateDir } = monitorPlaces(base, home);
    let stopRequested = false;
    let ended: Promise<unknown> = Promise.resolve();
    return {
      home,
      first,
      second,
      checkAgain,
      start(watchNest: typeof watchDirectoryTree = watchDirectoryTree) {
        ended = monitorHome({
          homePath: home,
          stateFolder: stateDir,
          releaseLock: async () => undefined,
          debounceMs: 20,
          heartbeatMs: 50,
          watchDirectoryTree: watchNest,
          yieldWhen: async () => (stopRequested ? "paused" : null),
        });
        // Awaited in `stop`. Until then a failed monitor shows as a condition that isn't met.
        ended.catch(() => undefined);
      },
      upToDate: (nest: { id: string }) => upToDate(home, env, nest.id),
      async status(nest: { id: string }) {
        const { health } = await getDaemonStatus(home, { env });
        return health?.nests.find((entry) => entry.id === nest.id);
      },
      async stop() {
        stopRequested = true;
        try {
          await ended;
        } finally {
          await rm(base, { recursive: true, force: true });
        }
      },
    };
  }

  type Home = Awaited<ReturnType<typeof twoNests>>;

  /** The second Nest is cataloged, and a change in it is seen. */
  async function secondWorks({ second, upToDate }: Home): Promise<void> {
    await waitFor(() => upToDate(second), 15_000);
    await writeFile(join(second.path, "live.txt"), "live");
    await waitFor(async () =>
      (await readContentHistory(second.path)).some((event) => event.path === "live.txt"),
    );
  }

  const cases: { name: string; breakNest: (path: string) => Promise<() => Promise<void>> }[] = [
    {
      name: "its folder is gone",
      async breakNest(path) {
        await rename(path, `${path}-away`);
        return () => rename(`${path}-away`, path);
      },
    },
    {
      name: "its .nido is a file",
      async breakNest(path) {
        await rename(join(path, ".nido"), `${path}-nido`);
        await writeFile(join(path, ".nido"), "not a folder");
        return async () => {
          await rm(join(path, ".nido"));
          await rename(`${path}-nido`, join(path, ".nido"));
        };
      },
    },
  ];
  for (const { name, breakNest } of cases) {
    test(`keeps the other Nest going when ${name}, and catches up once it's back`, async () => {
      const running = await twoNests();
      const { first, checkAgain, start, status } = running;
      try {
        const mend = await breakNest(first.path);
        start();
        await secondWorks(running);
        expect((await status(first))?.pendingSince).toBeDefined();
        expect((await status(first))?.lastReconcileAt).toBeUndefined();

        await mend();
        await checkAgain();
        await waitFor(() => running.upToDate(first), 15_000);
        await writeFile(join(first.path, "live.txt"), "live");
        await waitFor(async () =>
          (await readContentHistory(first.path)).some((event) => event.path === "live.txt"),
        );
      } finally {
        await running.stop();
      }
    }, 60_000);
  }

  test("marks a Nest pending when a later check of it fails", async () => {
    const running = await twoNests();
    const { first, checkAgain, start, status } = running;
    try {
      start();
      await waitFor(() => running.upToDate(first), 15_000);
      await secondWorks(running);
      const mend = await cases[1]!.breakNest(first.path);
      await checkAgain();
      await waitFor(async () => (await status(first))?.pendingSince !== undefined);
      await mend();
      await checkAgain();
      await waitFor(() => running.upToDate(first), 15_000);
    } finally {
      await running.stop();
    }
  }, 60_000);

  test("keeps a Nest it can't watch pending, and watches it at a later check", async () => {
    const running = await twoNests();
    const { first, checkAgain, start, status } = running;
    let refuse = true;
    try {
      start(async (path, onSignal) => {
        if (refuse && path === first.path) throw new Error("no watcher");
        return watchDirectoryTree(path, onSignal);
      });
      await secondWorks(running);
      // Cataloged all the same, but a change could go unseen.
      await waitFor(async () => (await status(first))?.lastReconcileAt !== undefined);
      expect((await status(first))?.pendingSince).toBeDefined();
      refuse = false;
      await checkAgain();
      await waitFor(() => running.upToDate(first), 15_000);
    } finally {
      await running.stop();
    }
  }, 60_000);

  test("counts a refresh as done when only the watcher fails after it", async () => {
    const running = await twoNests();
    const { first } = running;
    try {
      running.start(async (path, onSignal) => {
        const watching = await watchDirectoryTree(path, onSignal);
        if (path !== first.path) return watching;
        return { ...watching, refresh: () => Promise.reject(new Error("no watcher")) };
      });
      await secondWorks(running);
      await waitFor(() => running.upToDate(first), 15_000);
    } finally {
      await running.stop();
    }
  }, 60_000);

  test.skipIf(!canLockFolders)(
    "catalogs and watches both past a folder that can't be read",
    async () => {
      const running = await twoNests();
      const { first } = running;
      const locked = join(first.path, "locked");
      await mkdir(locked);
      await writeFile(join(locked, "inside.txt"), "inside");
      await chmod(locked, 0o000);
      try {
        running.start();
        await secondWorks(running);
        await waitFor(() => running.upToDate(first), 15_000);
        await chmod(locked, 0o755);
        await writeFile(join(first.path, "live.txt"), "live");
        await waitFor(async () => {
          const found = (await readContentHistory(first.path)).map((event) => event.path);
          return found.includes("live.txt") && found.includes("locked/inside.txt");
        });
      } finally {
        await chmod(locked, 0o755);
        await running.stop();
      }
    },
    60_000,
  );
});

describe("a change that waits when the monitor stops", () => {
  /** A Home with one cataloged Nest. The debounce is so long that only a stop records a change. */
  async function oneNest() {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-stopping-"));
    const home = join(base, "nido");
    const nest = join(home, "nests", "notes");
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
    await refreshNestCatalog(nest, { source: "on-demand" });
    const { env, stateDir } = monitorPlaces(base, home);
    await mkdir(stateDir, { recursive: true });
    const status = () => getDaemonStatus(home, { env });
    let ended: Promise<MonitorEnd> | undefined;
    const requestStop = () => requestDaemonStop(daemonStopRequestPath(stateDir));
    return {
      home,
      nest,
      nestId,
      stateDir,
      status,
      isUpToDate: () => upToDate(home, env, nestId),
      requestStop,
      /** Starts a monitor in this process, and waits until it's up to date. */
      async start(options: Partial<MonitorOptions> = {}) {
        this.launch(options);
        await waitFor(() => upToDate(home, env, nestId), 15_000);
      },
      launch(options: Partial<MonitorOptions> = {}) {
        ended = monitorHome({
          homePath: home,
          stateFolder: stateDir,
          releaseLock: async () => undefined,
          debounceMs: 600_000,
          heartbeatMs: 50,
          ...options,
        });
        ended.catch(() => undefined);
      },
      /** Adds a file, and waits until the running monitor has seen it. */
      async change(name: string) {
        await writeFile(join(nest, name), "changed");
        await waitFor(async () => (await status()).catchingUpSince !== null, 15_000);
      },
      ended: () => ended,
      recorded: async (name: string) =>
        (await readContentHistory(nest)).some((event) => event.path === name),
      marked: () =>
        access(unfinishedChangesPath(stateDir)).then(
          () => true,
          () => false,
        ),
      async cleanup() {
        if (ended) {
          await requestStop();
          await ended.catch(() => undefined);
        }
        await rm(base, { recursive: true, force: true });
      },
    };
  }

  for (const end of ["stop-requested", "record-gone"] as const) {
    test(`is recorded before it stops (${end})`, async () => {
      const running = await oneNest();
      let recordGone = false;
      try {
        await running.start({ yieldWhen: async () => (recordGone ? "record-gone" : null) });
        await running.change("last.txt");
        expect(await running.recorded("last.txt")).toBe(false);

        if (end === "record-gone") recordGone = true;
        else await running.requestStop();
        expect(await running.ended()).toBe(end);
        expect(await running.recorded("last.txt")).toBe(true);
        expect(await running.marked()).toBe(false);
        expect((await running.status()).health).toBeNull();
      } finally {
        await running.cleanup();
      }
    }, 60_000);
  }

  for (const end of ["paused", "taken-over"] as const) {
    test(`is left to the monitor that takes over (${end})`, async () => {
      const running = await oneNest();
      let yields = false;
      try {
        await running.start({ yieldWhen: async () => (yields ? end : null) });
        await running.change("last.txt");
        yields = true;
        expect(await running.ended()).toBe(end);
        expect(await running.recorded("last.txt")).toBe(false);
        expect(await running.marked()).toBe(false);

        await running.start();
        expect(await running.recorded("last.txt")).toBe(true);
      } finally {
        await running.cleanup();
      }
    }, 60_000);
  }

  test("is saved as a version, while a save that takes long holds up no refresh", async () => {
    const running = await oneNest();
    const { home, nest, nestId } = running;
    const first = Promise.withResolvers<void>();
    const reasons: string[] = [];
    const saveSlowly: typeof saveNestHistory = async (context, input) => {
      reasons.push(input.reason);
      if (reasons.length === 1) await first.promise;
      return saveNestHistory(context, input);
    };
    try {
      await writeFile(
        join(nest, ".nido", "nest.json"),
        JSON.stringify({
          version: 1,
          id: nestId,
          displayName: "notes",
          purpose: "personal",
          versionHistory: { enabled: true },
        }),
      );
      await running.start({ debounceMs: 20, saveNestHistory: saveSlowly });
      await waitFor(async () => reasons.length === 1, 15_000);
      await writeFile(join(nest, "live.txt"), "live");
      await waitFor(() => running.recorded("live.txt"), 15_000);
      expect((await readHistoryStatus(home, nestId))?.state).toBe("saving");
      first.resolve();
      await waitFor(
        async () => (await readHistoryStatus(home, nestId))?.lastSavedAt != null,
        15_000,
      );

      await writeFile(join(nest, "last.txt"), "last");
      await waitFor(() => running.recorded("last.txt"), 15_000);
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(reasons).toEqual(["startup", "shutdown"]);
      expect(await readHistoryWriter(home)).toEqual({ status: "none" });
      const { gitDir } = nestHistoryPaths(home, nestId).main;
      const { stdout } = await execFileAsync("git", [
        "-C",
        gitDir,
        "ls-tree",
        "--name-only",
        "main",
      ]);
      expect(stdout.split("\n")).toEqual(expect.arrayContaining(["last.txt", "live.txt"]));
    } finally {
      first.resolve();
      await running.cleanup();
    }
  }, 60_000);

  test("is left for the next start when the time runs out", async () => {
    const running = await oneNest();
    let releaseCatalog: (() => Promise<void>) | undefined;
    try {
      await running.start({ finishChangesMs: 300 });
      await running.change("slow.txt");
      // Hold the catalog lock so the final refresh exceeds the time limit.
      releaseCatalog = await acquireCatalogLock(running.nest);
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.recorded("slow.txt")).toBe(false);
      const stopped = await running.status();
      expect(stopped.health).toBeNull();
      expect(stopped.unfinishedChanges).toBe(true);

      await releaseCatalog();
      releaseCatalog = undefined;
      await running.start();
      await waitFor(async () => !(await running.marked()));
      expect(await running.recorded("slow.txt")).toBe(true);
    } finally {
      await releaseCatalog?.();
      await running.cleanup();
    }
  }, 60_000);

  test("leaves no marker when only a periodic refresh runs", async () => {
    const running = await oneNest();
    let releaseCatalog: (() => Promise<void>) | undefined;
    try {
      await running.start({ finishChangesMs: 300, integrityIntervalMs: 200 });
      releaseCatalog = await acquireCatalogLock(running.nest);
      // Allow time for a periodic refresh to reach the locked catalog.
      await new Promise((done) => setTimeout(done, 800));
      expect((await running.status()).catchingUpSince).toBeNull();
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.marked()).toBe(false);
    } finally {
      await releaseCatalog?.();
      await running.cleanup();
    }
  }, 60_000);

  test("doesn't wait for a refresh of a Nest without changes", async () => {
    const running = await oneNest();
    let releaseCatalog: (() => Promise<void>) | undefined;
    try {
      const other = join(running.home, "nests", "other");
      const otherId = createId();
      await mkdir(join(other, ".nido"), { recursive: true });
      await writeFile(
        join(other, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: otherId, displayName: "other", purpose: "personal" }),
      );
      const homeFile = join(running.home, ".nido", "home.json");
      const registry = JSON.parse(await readFile(homeFile, "utf8"));
      // List the locked Nest first so the periodic check stalls before it reaches the changed Nest.
      registry.nests.unshift({ id: otherId, slug: "other", path: "nests/other" });
      await writeFile(homeFile, JSON.stringify(registry));
      const ready = new Promise<void>((done) => {
        running.launch({ onReady: done, finishChangesMs: 2000, integrityIntervalMs: 1500 });
      });
      await ready;
      releaseCatalog = await acquireCatalogLock(other);
      // Allow time for a periodic refresh to reach the locked catalog.
      await new Promise((done) => setTimeout(done, 2000));
      await running.change("last.txt");
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.recorded("last.txt")).toBe(true);
      expect(await running.marked()).toBe(false);
    } finally {
      await releaseCatalog?.();
      await running.cleanup();
    }
  }, 60_000);

  test("removes the marker when the refresh finishes after the time limit", async () => {
    const running = await oneNest();
    let releaseCatalog: (() => Promise<void>) | undefined;
    try {
      await running.start({ finishChangesMs: 300 });
      await running.change("late.txt");
      releaseCatalog = await acquireCatalogLock(running.nest);
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.marked()).toBe(true);

      await releaseCatalog();
      releaseCatalog = undefined;
      await waitFor(async () => !(await running.marked()));
      expect(await running.recorded("late.txt")).toBe(true);
    } finally {
      await releaseCatalog?.();
      await running.cleanup();
    }
  }, 60_000);

  test("removes only the marker of its own stop", async () => {
    const running = await oneNest();
    try {
      const own = new Date("2026-12-01T09:00:00.000Z");
      const next = new Date("2026-12-01T09:00:01.000Z");
      await writeUnfinishedChanges(running.stateDir, next);
      await clearUnfinishedChanges(running.stateDir, own);
      expect(await running.marked()).toBe(true);
      await clearUnfinishedChanges(running.stateDir, next);
      expect(await running.marked()).toBe(false);
    } finally {
      await running.cleanup();
    }
  });

  for (const next of ["stop", "refresh"] as const) {
    test(`keeps the marker after a failed startup refresh until the next ${next}`, async () => {
      const running = await oneNest();
      let releaseCatalog: (() => Promise<void>) | undefined;
      try {
        await writeUnfinishedChanges(running.stateDir, new Date());
        await writeFile(join(running.nest, "missed.txt"), "changed while nothing ran");
        // Hold the lock past the startup refresh's 5s timeout.
        releaseCatalog = await acquireCatalogLock(running.nest);
        await new Promise<void>((done) =>
          running.launch({
            onReady: done,
            integrityIntervalMs: next === "refresh" ? 1000 : 600_000,
          }),
        );
        // Wait past the ready signal to catch an accidental marker removal.
        await new Promise((done) => setTimeout(done, 200));
        expect(await running.marked()).toBe(true);

        await releaseCatalog();
        releaseCatalog = undefined;
        if (next === "refresh") await waitFor(async () => !(await running.marked()), 15_000);
        await running.requestStop();
        expect(await running.ended()).toBe("stop-requested");
        expect(await running.recorded("missed.txt")).toBe(true);
        expect(await running.marked()).toBe(false);
      } finally {
        await releaseCatalog?.();
        await running.cleanup();
      }
    }, 60_000);
  }

  test("removes an old marker at the stop when the only pending Nest has no folder", async () => {
    const running = await oneNest();
    try {
      await writeUnfinishedChanges(running.stateDir, new Date());
      await rename(running.nest, `${running.nest}-away`);
      await new Promise<void>((done) => running.launch({ onReady: done }));
      expect(await running.marked()).toBe(true);
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.marked()).toBe(false);
    } finally {
      await running.cleanup();
    }
  }, 60_000);

  test("stops at once when nothing waits", async () => {
    const running = await oneNest();
    try {
      await running.start({ finishChangesMs: 600_000 });
      await running.requestStop();
      expect(await running.ended()).toBe("stop-requested");
      expect(await running.marked()).toBe(false);
    } finally {
      await running.cleanup();
    }
  }, 60_000);

  // Windows doesn't let go of a watched folder.
  test.skipIf(process.platform === "win32")(
    "skips a Nest whose folder is gone",
    async () => {
      const running = await oneNest();
      try {
        await running.start();
        await running.change("gone.txt");
        await rename(running.nest, `${running.nest}-away`);
        await running.requestStop();
        expect(await running.ended()).toBe("stop-requested");
        expect(await running.marked()).toBe(false);
        // The refresh would have made its folder again.
        await expect(access(running.nest)).rejects.toThrow();
      } finally {
        await running.cleanup();
      }
    },
    60_000,
  );

  // On Windows, a signal ends a process at once.
  test.skipIf(process.platform === "win32")(
    "doesn't hold up a second stop signal",
    async () => {
      const running = await oneNest();
      let releaseCatalog: (() => Promise<void>) | undefined;
      let child: ReturnType<typeof spawn> | undefined;
      try {
        child = spawn(
          process.execPath,
          [
            resolve(import.meta.dir, "index.ts"),
            "run",
            "--home",
            running.home,
            "--state-dir",
            running.stateDir,
            "--debounce-ms",
            "600000",
            "--heartbeat-ms",
            "50",
          ],
          { env: monitorOnly, stdio: "ignore" },
        );
        const exited = new Promise((done) => child?.once("exit", done));
        await waitFor(running.isUpToDate, 15_000);
        await running.change("held.txt");
        // Block the final refresh so shutdown is still in progress when the second signal arrives.
        releaseCatalog = await acquireCatalogLock(running.nest);
        child.kill("SIGINT");
        await waitFor(async () => (await running.status()).health?.state === "stopping");
        await waitFor(running.marked);
        // Give the 100ms poll time to notice the stop and reach the wait for shutdown to finish.
        await new Promise((done) => setTimeout(done, 300));
        child.kill("SIGTERM");
        await exited;
        const stopped = await running.status();
        expect(stopped.health).toBeNull();
        expect(stopped.unfinishedChanges).toBe(true);
      } finally {
        if (child && child.exitCode === null) child.kill("SIGKILL");
        await releaseCatalog?.();
        await running.cleanup();
      }
    },
    60_000,
  );
});

describe("expired trash", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const TRASHED = new Date("2026-12-01T09:00:00.000Z");

  /** A Home with a Nest per slug, each with `old.txt` in its trash since `TRASHED`. */
  async function homeWithTrash(slugs: string[]) {
    const base = await mkdtemp(join(tmpdir(), "nido-daemon-purge-"));
    const home = join(base, "nido");
    const nests = slugs.map((slug) => ({ id: createId(), slug, path: join(home, "nests", slug) }));
    await mkdir(join(home, ".nido"), { recursive: true });
    await writeFile(
      join(home, ".nido", "home.json"),
      JSON.stringify({
        version: 1,
        nests: nests.map(({ id, slug }) => ({ id, slug, path: `nests/${slug}` })),
      }),
    );
    for (const nest of nests) {
      await mkdir(join(nest.path, ".nido"), { recursive: true });
      await writeFile(
        join(nest.path, ".nido", "nest.json"),
        JSON.stringify({ version: 1, id: nest.id, displayName: nest.slug, purpose: "personal" }),
      );
      await writeFile(join(nest.path, "old.txt"), "old");
      await moveToTrash(nest.path, "old.txt", { authority: "local-cli", now: () => TRASHED });
    }
    const { stateDir } = monitorPlaces(base, home);
    return { base, home, nests, stateDir };
  }

  const inTrash = async (nestPath: string) => (await listTrash(nestPath)).length;

  /** Lists tickets for changes that have a turn or are waiting for one in the Nest. */
  const tickets = async (nestPath: string) =>
    (await readdir(join(nestPath, ".nido", "catalog", "changes"))).filter((name) =>
      name.endsWith(".json"),
    );

  /** Counts changes waiting for a turn in the Nest. */
  const waiting = async (nestPath: string) =>
    (await tickets(nestPath)).filter((name) => name.endsWith(".waiting.json")).length;

  /** Starts a monitor in this process; `stop()` ends it the way a pause does. */
  function startMonitor(
    home: string,
    stateFolder: string,
    options: { now: () => Date; trashPurgeIntervalMs?: number },
  ) {
    let stopRequested = false;
    const ended = monitorHome({
      homePath: home,
      stateFolder,
      releaseLock: async () => undefined,
      ...options,
      yieldWhen: async () => (stopRequested ? "paused" : null),
    });
    return {
      stop: async () => {
        stopRequested = true;
        await ended;
      },
    };
  }

  test("at its start, deletes what has expired in every Nest, past a Nest whose trash is damaged", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["first", "second", "broken"]);
    const broken = nests[2]!.path;
    await rm(join(broken, ".nido", "trash"), { recursive: true });
    await writeFile(join(broken, ".nido", "trash"), "not a folder");
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(TRASHED.getTime() + 31 * DAY),
    });
    try {
      await waitFor(async () => (await inTrash(nests[0]!.path)) === 0);
      await waitFor(async () => (await inTrash(nests[1]!.path)) === 0);
      expect(await readFile(join(broken, ".nido", "trash"), "utf8")).toBe("not a folder");
    } finally {
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("deletes at a later run once the time is up, following the setting each run reads", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
    const nest = nests[0]!.path;
    let clock = TRASHED.getTime() + DAY;
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(clock),
      trashPurgeIntervalMs: 50,
    });
    const settle = () => new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    try {
      await settle();
      expect(await inTrash(nest)).toBe(1);

      // With Never, it stays however old, over several runs.
      await updateSettings(home, { set: { "trash.retention": "never" } });
      // Runs that read the earlier setting are over before the clock moves.
      await settle();
      clock = TRASHED.getTime() + 400 * DAY;
      await settle();
      expect(await inTrash(nest)).toBe(1);

      // The next run uses the changed setting.
      await updateSettings(home, { set: { "trash.retention": "7-days" } });
      await waitFor(async () => (await inTrash(nest)) === 0);
    } finally {
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("deletes the text of old block moves, also when the trash is kept for good", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
    const folder = join(nests[0]!.path, ".nido", "undo", "block-moves");
    const text = join(folder, `${createId()}.json`);
    await mkdir(folder, { recursive: true });
    await writeFile(text, "{}");
    await updateSettings(home, { set: { "trash.retention": "never" } });
    let clock = Date.now() + 6 * DAY;
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(clock),
      trashPurgeIntervalMs: 50,
    });
    try {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
      expect(await readdir(folder)).toHaveLength(1);
      clock += 2 * DAY;
      await waitFor(async () => (await readdir(folder)).length === 0);
      expect(await inTrash(nests[0]!.path)).toBe(1);
    } finally {
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("refreshes the catalog while waiting for a turn to delete expired trash", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes", "other"]);
    const [nest, other] = [nests[0]!.path, nests[1]!.path];
    const change = await takeNestTurn(nest, { kind: "alone", paths: [] }, { what: "change" });
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(TRASHED.getTime() + 31 * DAY),
      trashPurgeIntervalMs: 50,
    });
    try {
      await waitFor(async () => (await inTrash(other)) === 0);
      await waitFor(async () => (await waiting(nest)) === 1);
      await writeFile(join(nest, "new.txt"), "new");
      await waitFor(async () =>
        (await readFile(join(nest, ".nido", "catalog", "index.json"), "utf8")).includes("new.txt"),
      );
      expect(await inTrash(nest)).toBe(1);
      expect(await waiting(nest)).toBe(1);

      await change.release();
      await waitFor(async () => (await inTrash(nest)) === 0);
    } finally {
      await change.release();
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("cancels the wait on shutdown and leaves expired items in the trash", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
    const nest = nests[0]!.path;
    const change = await takeNestTurn(nest, { kind: "alone", paths: [] }, { what: "change" });
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(TRASHED.getTime() + 31 * DAY),
    });
    try {
      await waitFor(async () => (await waiting(nest)) === 1);
      await monitor.stop();
      await waitFor(async () => (await waiting(nest)) === 0);
      await change.release();
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      expect(await inTrash(nest)).toBe(1);
    } finally {
      await change.release();
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test.each<[string, (home: string, stateFolder: string) => Promise<unknown>]>([
    ["Never", (home) => updateSettings(home, { set: { "trash.retention": "never" } })],
    ["a longer time", (home) => updateSettings(home, { set: { "trash.retention": "90-days" } })],
    [
      "a setting it can't read",
      async (home) => {
        await mkdir(join(home, ".nido", "settings"), { recursive: true });
        await writeFile(join(home, ".nido", "settings", "settings.json"), "{");
      },
    ],
    [
      "the Nest missing from the Home",
      async (home, stateFolder) => {
        await writeFile(
          join(home, ".nido", "home.json"),
          JSON.stringify({ version: 1, nests: [] }),
        );
        await waitFor(
          async () => !(await readFile(join(stateFolder, "status.json"), "utf8")).includes("notes"),
        );
      },
    ],
  ])(
    "keeps the entry if the monitor finds %s after waiting for its turn",
    async (_to, change) => {
      const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
      const nest = nests[0]!.path;
      const other = await takeNestTurn(nest, { kind: "alone", paths: [] }, { what: "change" });
      const monitor = startMonitor(home, stateDir, {
        now: () => new Date(TRASHED.getTime() + 31 * DAY),
      });
      try {
        await waitFor(async () => (await waiting(nest)) === 1);
        await change(home, stateDir);
        await other.release();
        // The monitor removes its ticket when it finishes its turn.
        await waitFor(async () => (await tickets(nest)).length === 0);
        expect(await inTrash(nest)).toBe(1);
      } finally {
        await other.release();
        await monitor.stop();
        await rm(base, { recursive: true, force: true });
      }
    },
    60_000,
  );

  test("deletes expired trash without a turn if it can't write the turn file", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
    const nest = nests[0]!.path;
    const turns = join(nest, ".nido", "catalog", "changes");
    await rm(turns, { recursive: true, force: true });
    await mkdir(dirname(turns), { recursive: true });
    await writeFile(turns, "not a folder");
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(TRASHED.getTime() + 31 * DAY),
    });
    try {
      await waitFor(async () => (await inTrash(nest)) === 0);
      expect(await readFile(turns, "utf8")).toBe("not a folder");
    } finally {
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);

  test("runs no purge once it has stopped", async () => {
    const { base, home, nests, stateDir } = await homeWithTrash(["notes"]);
    const nest = nests[0]!.path;
    let clock = TRASHED.getTime() + DAY;
    const monitor = startMonitor(home, stateDir, {
      now: () => new Date(clock),
      trashPurgeIntervalMs: 50,
    });
    try {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      await monitor.stop();
      clock = TRASHED.getTime() + 400 * DAY;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      expect(await inTrash(nest)).toBe(1);
    } finally {
      await monitor.stop();
      await rm(base, { recursive: true, force: true });
    }
  }, 60_000);
});
