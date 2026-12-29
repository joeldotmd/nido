import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { daemonHealthPath, readDaemonHealth, unfinishedChangesPath } from "./daemon-health.js";
import { daemonStateKey } from "./daemon-places.js";
import { readDaemonState } from "./daemon-state.js";
import { olderMonitorFolder } from "./older-monitor.js";

const homes: string[] = [];

async function home(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "nido-health-"));
  homes.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("readDaemonHealth", () => {
  test("has no health without a file, or with a file in another shape", async () => {
    const homePath = await home();
    expect(await readDaemonHealth(homePath)).toBeNull();
    const path = daemonHealthPath(homePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, '{"schema":"nido.daemon-health.v1","pid":"42"}\n', "utf8");
    expect(await readDaemonHealth(homePath)).toBeNull();
  });
});

describe("daemonStateKey", () => {
  test("gives a Home and a symlink to it one key", async () => {
    const root = await home();
    const homePath = join(root, "nido");
    await mkdir(homePath);
    const link = join(root, "link");
    try {
      // "junction" needs no special rights on Windows, and other systems ignore it.
      await symlink(homePath, link, "junction");
    } catch {
      return; // This system can't make a symlink here.
    }
    expect(daemonStateKey(link)).toBe(daemonStateKey(homePath));
  });
});

describe("readDaemonState", () => {
  const now = new Date("2026-11-20T12:00:00.000Z");
  // No service on this platform, so the read never depends on this computer's install.
  const service = { platform: "aix" } as const;

  test("is catching up since the older of two pending Nests", async () => {
    const root = await home();
    const stateFolder = join(root, "state");
    await mkdir(stateFolder);
    await writeFile(
      daemonHealthPath(stateFolder),
      JSON.stringify({
        schema: "nido.daemon-health.v1",
        pid: process.pid,
        state: "running",
        startedAt: "2026-11-20T11:00:00.000Z",
        updatedAt: "2026-11-20T11:59:59.000Z",
        homePath: root,
        nests: [
          { id: "a", slug: "a", pendingSince: "2026-11-20T11:59:50.000Z" },
          { id: "b", slug: "b", pendingSince: "2026-11-20T11:59:40.000Z" },
          { id: "c", slug: "c", lastReconcileAt: "2026-11-20T11:00:01.000Z" },
        ],
      }),
    );
    const state = await readDaemonState(root, { stateFolder, service, now });
    expect(state.state).toBe("running");
    expect(state.catchingUpSince).toBe("2026-11-20T11:59:40.000Z");
  });

  test("no status and no service is not installed", async () => {
    const root = await home();
    const state = await readDaemonState(root, { stateFolder: join(root, "state"), service, now });
    expect(state).toEqual({
      state: "not-installed",
      health: null,
      catchingUpSince: null,
      olderMonitor: null,
      handover: null,
      paused: null,
      unfinishedChanges: false,
    });
  });

  test("says when the last stop left unfinished changes", async () => {
    const root = await home();
    const stateFolder = join(root, "state");
    await mkdir(stateFolder);
    await writeFile(unfinishedChangesPath(stateFolder), "{}\n");
    const state = await readDaemonState(root, { stateFolder, service, now });
    expect(state.unfinishedChanges).toBe(true);
  });

  // Regression: every read, even each poll of a wait, started a process to look for an older
  // monitor while its leftover status named a live PID.
  test.skipIf(process.platform === "win32")(
    "looks up an older monitor's process only when asked",
    async () => {
      const root = await home();
      const older = olderMonitorFolder(root);
      await mkdir(older, { recursive: true });
      await writeFile(
        join(older, "status.json"),
        JSON.stringify({
          schema: "nido.daemon-health.v1",
          pid: process.pid,
          state: "running",
          startedAt: "2026-11-20T11:00:00.000Z",
          updatedAt: "2026-11-20T11:59:59.000Z",
          homePath: root,
          nests: [],
        }),
      );
      // A `ps` first on the PATH that notes each call and answers like the real one.
      const bin = join(root, "bin");
      const calls = join(root, "ps-calls");
      await mkdir(bin);
      await writeFile(join(bin, "ps"), `#!/bin/sh\necho "$@" >> "${calls}"\nexit 1\n`);
      await chmod(join(bin, "ps"), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      try {
        const options = { stateFolder: join(root, "state"), service, now };
        const skipped = await readDaemonState(root, { ...options, olderMonitor: false });
        expect(skipped.olderMonitor).toBeNull();
        expect(await readFile(calls, "utf8").catch(() => "")).toBe("");
        expect((await readDaemonState(root, options)).olderMonitor).toBe("files");
        expect(await readFile(calls, "utf8")).toContain("args=");
      } finally {
        process.env.PATH = path;
      }
    },
  );
});
