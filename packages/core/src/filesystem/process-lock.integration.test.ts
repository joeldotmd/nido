import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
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

describe("a lock that can't be read", () => {
  async function leaveBroken(path: string): Promise<void> {
    await writeFile(path, "{ not a lock");
    const old = new Date(Date.now() - 60_000);
    await utimes(path, old, old);
  }

  test("is taken over once no one is writing it", async () => {
    await leaveBroken(lockPath());
    const release = await take(3000);
    expect(release).not.toBeNull();
    await release?.();
  });

  test("stays held when the caller asks for that, and is left as it was", async () => {
    await leaveBroken(lockPath());
    const options = { fs: nodeFileSystem, timeoutMs: 200, unreadable: "held" as const };
    expect(await takeProcessLock(lockPath(), options)).toBeNull();
    expect(await readFile(lockPath(), "utf8")).toBe("{ not a lock");
    expect(await readdir(folder)).toEqual(["lock.json"]);
  });

  test("still lets the caller take over from a process that stopped", async () => {
    await writeFile(lockPath(), lockJson(process.pid, "another start time"));
    const options = { fs: nodeFileSystem, timeoutMs: 3000, unreadable: "held" as const };
    const release = await takeProcessLock(lockPath(), options);
    expect(release).not.toBeNull();
    await release?.();
    expect(await readdir(folder)).toEqual([]);
  });
});

test("a lock that stays held when it can't be read is on the disk before it's in place", async () => {
  const synced: string[] = [];
  const recording = {
    ...nodeFileSystem,
    syncFile: async (path: string) => {
      synced.push(
        `${path === lockPath() ? "in place" : "before"}: ${await readFile(path, "utf8")}`,
      );
      await nodeFileSystem.syncFile(path);
    },
  };
  const withoutLinks = {
    ...recording,
    linkExclusive: refusing(nodeFileSystem.linkExclusive, "ENOTSUP"),
  };
  for (const fs of [recording, withoutLinks]) {
    const release = await takeProcessLock(lockPath(), { fs, timeoutMs: 1000, unreadable: "held" });
    const lock = await readFile(lockPath(), "utf8");
    expect(synced.splice(0)).toEqual(
      fs === recording ? [`before: ${lock}`] : [`before: ${lock}`, `in place: ${lock}`],
    );
    await release?.();
  }
  await (
    await takeProcessLock(lockPath(), { fs: recording, timeoutMs: 1000 })
  )?.();
  expect(synced).toEqual([]);

  const failing = { ...withoutLinks, syncFile: refusing(nodeFileSystem.syncFile, "EIO") };
  const options = { fs: failing, timeoutMs: 1000, unreadable: "held" as const };
  await expect(takeProcessLock(lockPath(), options)).rejects.toMatchObject({ code: "EIO" });
  expect(await nodeFileSystem.stat(lockPath())).toBeNull();
});

test.skipIf(process.platform === "win32")(
  "a lock gets the permissions the caller names, with and without hard links",
  async () => {
    const withoutLinks = {
      ...nodeFileSystem,
      linkExclusive: refusing(nodeFileSystem.linkExclusive, "ENOTSUP"),
    };
    for (const fs of [nodeFileSystem, withoutLinks]) {
      const release = await takeProcessLock(lockPath(), { fs, timeoutMs: 1000, mode: 0o600 });
      expect((await stat(lockPath())).mode & 0o777).toBe(0o600);
      await release?.();
    }
  },
);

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

test("a lock of another computer stays held, although its process isn't found here", async () => {
  const text = `${JSON.stringify({ ...JSON.parse(lockJson(process.pid, "gone")), computer: "b" })}\n`;
  await writeFile(lockPath(), text);
  const from = (computer: string) => ({
    fs: nodeFileSystem,
    timeoutMs: 200,
    details: { computer },
    isElsewhere: (lock: unknown) =>
      typeof lock === "object" && lock !== null && Reflect.get(lock, "computer") !== computer,
  });
  expect(await takeProcessLock(lockPath(), from("a"))).toBeNull();
  expect(await readFile(lockPath(), "utf8")).toBe(text);

  const release = await takeProcessLock(lockPath(), { ...from("b"), timeoutMs: 3000 });
  expect(JSON.parse(await readFile(lockPath(), "utf8"))).toMatchObject({
    pid: process.pid,
    computer: "b",
  });
  await release?.();
});
