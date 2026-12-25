import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireDaemonLock, clearOwnDaemonLock } from "./lock.js";

describe("daemon single-instance lock", () => {
  test("blocks a second live owner and releases cleanly", async () => {
    const home = await mkdtemp(join(tmpdir(), "nido-daemon-lock-"));
    try {
      const release = await acquireDaemonLock(home);
      await expect(acquireDaemonLock(home)).rejects.toThrow(
        new Error(
          `Unable to start the background monitor: it's already running (pid ${process.pid}).`,
        ),
      );
      await release();
      const releaseAgain = await acquireDaemonLock(home);
      await releaseAgain();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  test("replaces a lock whose process ID went to a program that started after it", async () => {
    const home = await mkdtemp(join(tmpdir(), "nido-daemon-lock-"));
    const lockPath = join(home, "lock.json");
    try {
      // This process started before now, so it holds a lock written now, and one without a time.
      await writeFile(
        lockPath,
        JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
      );
      await expect(acquireDaemonLock(home)).rejects.toThrow("already running");
      await writeFile(lockPath, JSON.stringify({ pid: process.pid }));
      await expect(acquireDaemonLock(home)).rejects.toThrow("already running");

      // A lock from a monitor that crashed a day ago doesn't belong to this process.
      const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
      await writeFile(lockPath, JSON.stringify({ pid: process.pid, startedAt: dayAgo }));
      const release = await acquireDaemonLock(home);
      await release();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  test("clears a lock this process left behind, but not another process's", async () => {
    const home = await mkdtemp(join(tmpdir(), "nido-daemon-lock-"));
    const lockPath = join(home, "lock.json");
    try {
      await acquireDaemonLock(home);
      await clearOwnDaemonLock(home);
      await expect(readFile(lockPath, "utf8")).rejects.toThrow();

      await writeFile(lockPath, JSON.stringify({ pid: process.ppid }));
      await clearOwnDaemonLock(home);
      expect(await readFile(lockPath, "utf8")).toContain(String(process.ppid));
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
