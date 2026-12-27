import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DaemonHealth,
  DaemonServiceLocation,
  HomeAnswer,
  NidoCopy,
  PausedRecord,
} from "@nido/core";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { thisCopy } from "./copy.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

/**
 * Answers `GET /v1/home` for a temp Home whose monitor wrote `status` (none when null) in a temp
 * state folder. The service counts as installed unless `installed` is false.
 */
async function homeAnswer(
  status: Omit<DaemonHealth, "homePath"> | null,
  installed = true,
  paused: PausedRecord | null = null,
  apiCopy?: NidoCopy,
): Promise<{ body: string; answer: HomeAnswer; homePath: string; stateFolder: string }> {
  const root = await mkdtemp(join(tmpdir(), "nido-api-home-"));
  roots.push(root);
  const homePath = join(root, "nido");
  const stateFolder = join(root, "state");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await mkdir(stateFolder);
  await writeFile(join(homePath, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  if (status) {
    await writeFile(join(stateFolder, "status.json"), JSON.stringify({ ...status, homePath }));
  }
  if (paused) await writeFile(join(stateFolder, "paused.json"), JSON.stringify(paused));
  const servicePath = join(root, "nido-daemon.service");
  if (installed) await writeFile(servicePath, "installed");
  const service: DaemonServiceLocation = { platform: "linux", targetPath: servicePath };
  const app = await createSignedInApp({ homePath, monitor: { stateFolder, service }, apiCopy });
  try {
    const response = await app.inject({ method: "GET", url: "/v1/home" });
    expect(response.statusCode).toBe(200);
    return { body: response.body, answer: response.json(), homePath, stateFolder };
  } finally {
    await app.close();
  }
}

function status(
  nests: DaemonHealth["nests"],
  updatedAt = secondsAgo(1),
): Omit<DaemonHealth, "homePath"> {
  // This process stands in for the monitor, so its process ID is alive.
  return {
    schema: "nido.daemon-health.v1",
    pid: process.pid,
    state: "running",
    startedAt: secondsAgo(600),
    updatedAt,
    heartbeatMs: 5000,
    nests,
  };
}

describe("GET /v1/home", () => {
  test("says the monitor is up to date, with its copy and each Nest's marks, and no state folder or process ID", async () => {
    const copy = { folder: "/opt/nido/abc123", installed: true };
    const health = {
      ...status([
        {
          id: "n1",
          slug: "work",
          lastReconcileAt: secondsAgo(180),
          lastLagMs: 400,
          longestLagMs: 900,
        },
      ]),
      copy,
    };
    const { body, answer, homePath, stateFolder } = await homeAnswer(health);
    expect(answer).toEqual({
      devBuild: { checkout: (await thisCopy()).folder, homePath },
      monitor: {
        state: "up-to-date",
        copy,
        paused: null,
        catchingUpSince: null,
        lastHeartbeatAt: health.updatedAt,
        olderMonitorRunning: false,
        nests: [
          {
            id: "n1",
            slug: "work",
            state: "up-to-date",
            pendingSince: null,
            lastCatalogedAt: health.nests[0]?.lastReconcileAt ?? "",
            lastLagMs: 400,
            longestLagMs: 900,
          },
        ],
      },
    });
    expect(body).not.toContain(stateFolder);
    expect(body).not.toContain('"pid"');
  });

  test("says it's catching up since the oldest pending change", async () => {
    const pendingSince = secondsAgo(12);
    const { answer } = await homeAnswer(
      status([
        { id: "n1", slug: "personal", pendingSince },
        { id: "n2", slug: "work", lastReconcileAt: secondsAgo(180) },
      ]),
    );
    expect(answer.monitor.state).toBe("catching-up");
    expect(answer.monitor.catchingUpSince).toBe(pendingSince);
    expect(answer.monitor.nests.map((nest) => [nest.slug, nest.state])).toEqual([
      ["personal", "catching-up"],
      ["work", "up-to-date"],
    ]);
  });

  test("says when the installed monitor is paused for a dev build, and since when", async () => {
    const copy = { folder: "/opt/nido/abc123", installed: true };
    const since = secondsAgo(60);
    const paused: PausedRecord = {
      schema: "nido.daemon-paused.v1",
      pid: process.pid,
      startedAt: since,
      copy,
      since,
    };
    const { body, answer } = await homeAnswer(status([]), true, paused);
    expect(answer.monitor.paused).toEqual({ copy, since });
    expect(body).not.toContain('"pid"');
    expect((await homeAnswer(status([]))).answer.monitor.paused).toBeNull();
  });

  test("names a dev build's checkout, and no copy for a status from an older monitor", async () => {
    const copy = { folder: "/home/user/nido/.worktrees/editor", installed: false };
    expect((await homeAnswer({ ...status([]), copy })).answer.monitor.copy).toEqual(copy);
    expect((await homeAnswer(status([]))).answer.monitor.copy).toBeNull();
  });

  test("names a dev build's checkout and Home, this API's own copy by default", async () => {
    const { answer, homePath } = await homeAnswer(null);
    expect(answer.devBuild).toEqual({
      checkout: await realpath(fileURLToPath(new URL("../../..", import.meta.url))),
      homePath,
    });
  });

  test("names no path from an installed copy", async () => {
    const installed = { folder: "/opt/nido/abc123", installed: true };
    const { answer, body, homePath } = await homeAnswer(null, true, null, installed);
    expect(answer.devBuild).toBeNull();
    expect(body).not.toContain(homePath);
    expect(body).not.toContain(installed.folder);
  });

  test("says it's not responding when the heartbeat is older than 20s", async () => {
    const { answer } = await homeAnswer(
      status([{ id: "n1", slug: "work", lastReconcileAt: secondsAgo(180) }], secondsAgo(60)),
    );
    expect(answer.monitor.state).toBe("not-responding");
    expect(answer.monitor.nests.map((nest) => nest.state)).toEqual([null]);
  });

  test("says it's stopped without a status, and not installed without a service either", async () => {
    expect((await homeAnswer(null)).answer.monitor).toEqual({
      state: "stopped",
      copy: null,
      paused: null,
      catchingUpSince: null,
      lastHeartbeatAt: null,
      olderMonitorRunning: false,
      nests: [],
    });
    expect((await homeAnswer(null, false)).answer.monitor.state).toBe("not-installed");
  });
});
