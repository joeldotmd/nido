import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireCatalogLock } from "../content/catalog-state.js";
import { currentProcessIdentity, isProcessAlive } from "./process-liveness.js";
import { olderStartTime, processStartTime } from "./process-start-time.js";

// Process 1 belongs to root, so a user other than root can't signal it and gets EPERM.
const runsAsAnotherUser = process.platform !== "win32" && process.getuid?.() !== 0;

describe("isProcessAlive", () => {
  test("finds this process alive", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  test.skipIf(!runsAsAnotherUser)("keeps a lock held by another user's process", async () => {
    const nestRoot = await mkdtemp(join(tmpdir(), "nido-liveness-"));
    try {
      const lockPath = join(nestRoot, ".nido", "catalog", "lock.json");
      await mkdir(join(nestRoot, ".nido", "catalog"), { recursive: true });
      const lock = `${JSON.stringify({ token: "root-daemon", pid: 1, startedAt: new Date().toISOString() })}\n`;
      await writeFile(lockPath, lock);
      await expect(acquireCatalogLock(nestRoot, undefined, 100)).rejects.toThrow(
        "The catalog is busy",
      );
      expect(await readFile(lockPath, "utf8")).toBe(lock);
    } finally {
      await rm(nestRoot, { recursive: true, force: true });
    }
  });
});

describe("processStartTime", () => {
  test("gives a live process's start time, the same each time, and nothing for one that's gone", async () => {
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    try {
      const startedAt = await processStartTime(child.pid);
      expect(startedAt).toBeTruthy();
      expect(await processStartTime(child.pid)).toBe(startedAt);
      expect(startedAt).not.toBe(await processStartTime(process.pid));
    } finally {
      child.kill();
      await child.exited;
    }
    expect(await processStartTime(child.pid)).toBeNull();
  });

  // Linux also supports `ps -o lstart=`, so we can test the macOS lookup there.
  test.skipIf(process.platform === "win32")(
    "gives one time in every time zone on macOS, and still knows an older version's local time",
    async () => {
      const zone = process.env.TZ;
      try {
        process.env.TZ = "America/New_York";
        const startedAt = await processStartTime(process.pid, "darwin");
        const local = await olderStartTime(process.pid, "local", "darwin");
        process.env.TZ = "Asia/Tokyo";
        expect(startedAt).toEndWith(" UTC");
        expect(await processStartTime(process.pid, "darwin")).toBe(startedAt);
        expect(local).toBeTruthy();
        expect(await olderStartTime(process.pid, "local", "darwin")).not.toBe(local);
        expect(await olderStartTime(process.pid, startedAt ?? "", "darwin")).toBeNull();
      } finally {
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
      }
    },
  );

  test("names this process with its start time", async () => {
    expect(await currentProcessIdentity()).toEqual({
      pid: process.pid,
      startedAt: await processStartTime(process.pid),
    });
  });
});
