import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "./filesystem.js";
import { currentProcessIdentity } from "./process-liveness.js";
import { takeProcessLock } from "./process-lock.js";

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
