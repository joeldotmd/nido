import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { daemonHealthPath, readDaemonHealth, type DaemonHealth } from "@nido/core";
import { removeStaleDaemonHealthTemps, writeDaemonHealth } from "./health.js";

const folders: string[] = [];

function healthAt(homePath: string): DaemonHealth {
  return {
    schema: "nido.daemon-health.v1",
    pid: 42,
    state: "running",
    startedAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:01.000Z",
    homePath,
    nests: [],
  };
}

async function temporaryFolder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "nido-daemon-state-"));
  folders.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("daemon health", () => {
  test("reads back what it wrote", async () => {
    const stateFolder = await temporaryFolder();
    const health: DaemonHealth = {
      schema: "nido.daemon-health.v1",
      pid: 42,
      state: "running",
      startedAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:01.000Z",
      homePath: "/home/test/nido",
      nests: [
        { slug: "main", lastReconcileAt: "2026-11-05T00:00:01.000Z", events: 1, findings: 0 },
      ],
    };
    await writeDaemonHealth(stateFolder, health);
    expect(await readDaemonHealth(stateFolder)).toEqual(health);
  });

  test("leaves no temp file behind when a write fails", async () => {
    const stateFolder = await temporaryFolder();
    const path = daemonHealthPath(stateFolder);
    // A folder with something in it where the status file goes makes the rename fail.
    await mkdir(join(path, "blocker"), { recursive: true });
    await expect(writeDaemonHealth(stateFolder, healthAt("/home/test/nido"))).rejects.toThrow();
    expect(await readdir(dirname(path))).toEqual(["status.json"]);
  });

  test("removes status temp files older than a minute and keeps everything else", async () => {
    const folder = await temporaryFolder();
    await mkdir(join(folder, "status.json.old-folder.tmp"), { recursive: true });
    const files = [
      "status.json.4242.tmp",
      "status.json.0123456789abcdef.tmp",
      "status.json.fresh.tmp",
      "status.json",
      "status.json.tmp",
      "lock.json",
      "stop-requested",
      "notes.tmp",
    ];
    for (const name of files) await writeFile(join(folder, name), "x", "utf8");
    const now = Date.now();
    const twoMinutesAgo = new Date(now - 120_000);
    for (const name of [
      ...files.filter((name) => name !== "status.json.fresh.tmp"),
      "status.json.old-folder.tmp",
    ]) {
      await utimes(join(folder, name), twoMinutesAgo, twoMinutesAgo);
    }

    await removeStaleDaemonHealthTemps(folder, { now });

    expect((await readdir(folder)).sort()).toEqual(
      [
        "lock.json",
        "notes.tmp",
        "status.json",
        "status.json.fresh.tmp",
        "status.json.old-folder.tmp",
        "status.json.tmp",
        "stop-requested",
      ].sort(),
    );
  });

  test("removes nothing when the state folder doesn't exist yet", async () => {
    const stateFolder = await temporaryFolder();
    await removeStaleDaemonHealthTemps(join(stateFolder, "missing"));
    expect(await readdir(stateFolder)).toEqual([]);
  });

  test("keeps removing stale temp files after one can't be removed", async () => {
    const folder = await temporaryFolder();
    const names = ["status.json.1.tmp", "status.json.2.tmp", "status.json.3.tmp"];
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    for (const name of names) {
      await writeFile(join(folder, name), "x", "utf8");
      await utimes(join(folder, name), twoMinutesAgo, twoMinutesAgo);
    }
    const locked = join(folder, "status.json.2.tmp");

    await removeStaleDaemonHealthTemps(folder, {
      // Windows refuses to delete a file another program has open.
      remove: async (path) => {
        if (path === locked) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        await rm(path);
      },
    });

    expect(await readdir(folder)).toEqual(["status.json.2.tmp"]);
  });
});
