import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createId } from "../utils/id.js";
import {
  createTestHome,
  removeFolder,
  tempFolder,
  testDevice,
  writeTestFile,
} from "./test-helpers.js";
import { versioningRoot } from "./versioning-paths.js";
import { readHistoryWriter, takeWriterLock } from "./writer-lock.js";

let root: string;
let home: string;
const device = testDevice();
const lockFile = () => join(versioningRoot(home), "writer.lock");
const take = (by = device) => takeWriterLock(home, by);

beforeEach(async () => {
  root = await tempFolder("writer-lock");
  home = await createTestHome(root);
});
afterEach(() => removeFolder(root));

/** Takes the lock, then changes what it says. */
async function leaveLock(changes: Record<string, unknown>): Promise<string> {
  await take();
  const lock: unknown = JSON.parse(await readFile(lockFile(), "utf8"));
  const text = JSON.stringify({ ...Object(lock), ...changes });
  await writeFile(lockFile(), text);
  return text;
}

/** A process of its own that runs until it's killed. */
async function withOtherProcess(work: (pid: number) => Promise<void>): Promise<void> {
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
  try {
    await work(child.pid);
  } finally {
    child.kill();
    await child.exited;
  }
}

test("every account can see who saves, until the lock is let go", async () => {
  expect(await readHistoryWriter(home)).toEqual({ status: "none" });
  const release = await take();
  expect(await readHistoryWriter(home)).toEqual({ status: "this-computer", pid: process.pid });
  if (process.platform !== "win32") expect((await stat(lockFile())).mode & 0o777).toBe(0o644);
  await release?.();
  expect(await readHistoryWriter(home)).toEqual({ status: "none" });
});

test("a second monitor on this computer waits, also one of another account", async () => {
  await withOtherProcess(async (pid) => {
    const text = await leaveLock({ pid, processStartedAt: undefined });
    // Another account has a state folder, and so a device ID, of its own.
    expect(await take(testDevice())).toBeNull();
    expect(await readFile(lockFile(), "utf8")).toBe(text);
  });
  expect(await take(testDevice())).not.toBeNull();
});

test("a lock of another computer stays, and names it", async () => {
  const place = { computer: "another", deviceId: createId(), deviceName: "studio" };
  const text = await leaveLock({ ...place, processStartedAt: "gone" });
  expect(await take()).toBeNull();
  expect(await readFile(lockFile(), "utf8")).toBe(text);
  expect(await readHistoryWriter(home)).toEqual({ status: "other-computer", deviceName: "studio" });
});

test("this computer's own lock is taken again after its name changed", async () => {
  await leaveLock({ computer: "old name", processStartedAt: "gone" });
  expect(await readHistoryWriter(home, { deviceId: device.id })).toEqual({ status: "none" });
  expect(await take()).not.toBeNull();
});

test("a lock that this process left behind is taken again", async () => {
  expect(await take()).not.toBeNull();
  expect(await take()).not.toBeNull();
});

test("a lock that can't be read isn't taken", async () => {
  await writeTestFile(home, ".nido/versioning/writer.lock", "{ not a lock");
  expect(await take()).toBeNull();
  expect(await readFile(lockFile(), "utf8")).toBe("{ not a lock");
  expect(await readHistoryWriter(home)).toEqual({ status: "unknown" });
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a lock that this account may not read isn't taken",
  async () => {
    await leaveLock({ processStartedAt: "gone" });
    await chmod(lockFile(), 0o000);
    expect(await take()).toBeNull();
  },
);
