import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "./filesystem.js";
import { currentProcessIdentity } from "./process-liveness.js";
import { takeProcessLock, type ProcessLockFileSystem } from "./process-lock.js";

let folder = "";
const lockPath = () => join(folder, "lock.json");

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "nido-process-lock-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

function lockJson(pid: number, processStartedAt?: string): string {
  return `${JSON.stringify({
    token: "left-behind",
    pid,
    startedAt: new Date().toISOString(),
    processStartedAt,
  })}\n`;
}

const take = (timeoutMs: number) => takeProcessLock(lockPath(), { fs: nodeFileSystem, timeoutMs });

describe("a lock left behind", () => {
  test("is taken over when a later process has its holder's ID", async () => {
    await writeFile(lockPath(), lockJson(process.pid, "another start time"));
    const release = await take(3000);
    expect(release).not.toBeNull();
    expect(JSON.parse(await readFile(lockPath(), "utf8"))).toMatchObject({
      pid: process.pid,
      processStartedAt: (await currentProcessIdentity()).startedAt,
    });
    await release?.();
    expect(await readdir(folder)).toEqual([]);
  });

  test("doesn't stop a takeover when its own takeover file has a reused ID", async () => {
    await writeFile(lockPath(), lockJson(process.pid, "another start time"));
    await writeFile(`${lockPath()}.takeover`, lockJson(process.pid, "another start time"));
    const release = await take(3000);
    expect(release).not.toBeNull();
    await release?.();
    expect(await readdir(folder)).toEqual([]);
  });

  test("is taken over once its process is killed", async () => {
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    await writeFile(lockPath(), lockJson(child.pid));
    try {
      expect(await take(200)).toBeNull();
    } finally {
      child.kill();
      await child.exited;
    }
    const release = await take(3000);
    expect(release).not.toBeNull();
    await release?.();
  });
});

describe("a lock in use", () => {
  test("stays held while its process runs, with or without a start time", async () => {
    const { startedAt } = await currentProcessIdentity();
    for (const text of [lockJson(process.pid), lockJson(process.pid, startedAt ?? undefined)]) {
      await writeFile(lockPath(), text);
      expect(await take(300)).toBeNull();
      expect(await readFile(lockPath(), "utf8")).toBe(text);
    }
  });

  test("is waited for until the caller's signal ends", async () => {
    await writeFile(lockPath(), lockJson(process.pid));
    const signal = AbortSignal.timeout(200);
    const ended = await takeProcessLock(lockPath(), { fs: nodeFileSystem, signal }).then(
      () => "taken",
      (error: unknown) => error,
    );
    expect(ended).toBe(signal.reason);
    expect(await readdir(folder)).toEqual(["lock.json"]);
  });
});

function refusing<Args extends unknown[], Result>(
  call: (...args: Args) => Promise<Result>,
  code: string,
  times = Infinity,
): (...args: Args) => Promise<Result> {
  let calls = 0;
  return async (...args) => {
    calls += 1;
    if (calls <= times) throw Object.assign(new Error(code), { code });
    return call(...args);
  };
}

describe("a file system that refuses", () => {
  test("hard links still gives the lock to one caller, and takes over a reused ID", async () => {
    const fs: ProcessLockFileSystem = {
      ...nodeFileSystem,
      linkExclusive: refusing(nodeFileSystem.linkExclusive, "ENOTSUP"),
    };
    await writeFile(lockPath(), lockJson(process.pid, "another start time"));
    const release = await takeProcessLock(lockPath(), { fs, timeoutMs: 3000 });
    expect(release).not.toBeNull();
    expect(await takeProcessLock(lockPath(), { fs, timeoutMs: 100 })).toBeNull();
    await release?.();
    expect(await readdir(folder)).toEqual([]);
  });

  /** Simulate Windows blocking creation and removal of the lock while allowing temporary files. */
  function inUse(times: number): ProcessLockFileSystem {
    const write = refusing(nodeFileSystem.writeTextExclusive, "EPERM", times);
    const remove = refusing(nodeFileSystem.remove, "EBUSY", times);
    return {
      ...nodeFileSystem,
      linkExclusive: refusing(nodeFileSystem.linkExclusive, "EPERM"),
      writeTextExclusive: (path, content, mode) =>
        path === lockPath()
          ? write(path, content, mode)
          : nodeFileSystem.writeTextExclusive(path, content, mode),
      remove: (path) => (path === lockPath() ? remove(path) : nodeFileSystem.remove(path)),
    };
  }

  test("a lock Windows still has in use is tried again, for taking and for letting go", async () => {
    const release = await takeProcessLock(lockPath(), {
      fs: inUse(3),
      timeoutMs: 3000,
      platform: "win32",
    });
    expect(release).not.toBeNull();
    await release?.();
    expect(await readdir(folder)).toEqual([]);
  });

  test("to remove a lock once is tried again, so the next caller gets it", async () => {
    const remove = refusing(nodeFileSystem.remove, "EACCES", 1);
    const fs: ProcessLockFileSystem = {
      ...nodeFileSystem,
      remove: (path) => (path === lockPath() ? remove(path) : nodeFileSystem.remove(path)),
    };
    const release = await takeProcessLock(lockPath(), { fs, timeoutMs: 1000, platform: "linux" });
    await release?.();
    expect(await readdir(folder)).toEqual(["lock.json"]);
    const next = await take(5000);
    expect(next).not.toBeNull();
    await next?.();
    expect(await readdir(folder)).toEqual([]);
  });

  test("a lock Windows never allows fails with its own error", async () => {
    const error = await takeProcessLock(lockPath(), {
      fs: inUse(Infinity),
      timeoutMs: 5000,
      platform: "win32",
    }).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ code: "EPERM" });
  });
});
