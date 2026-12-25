import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatsServiceRunningError, takeChatsServiceLock } from "./lock.js";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function lockPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nido-chats-lock-"));
  folders.push(folder);
  return join(folder, "service", "lock.json");
}

// Each start that loses checks whether the holder still runs: a read of /proc on Linux, but a
// process list on Windows and a run of `ps` on macOS. So only Linux runs enough rounds to catch a
// narrow race; the others check the same once.
const rounds = process.platform === "linux" ? 100 : 5;

test("only one of many starts at once takes the lock", async () => {
  for (let round = 0; round < rounds; round++) {
    const path = await lockPath();
    const tries = await Promise.allSettled(
      Array.from({ length: 16 }, () => takeChatsServiceLock(path)),
    );
    const taken = tries.filter((each) => each.status === "fulfilled");
    expect(taken).toHaveLength(1);
    for (const each of tries) {
      if (each.status === "rejected") expect(each.reason).toBeInstanceOf(ChatsServiceRunningError);
    }
    // The lock on disk is whole the moment it exists.
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ pid: process.pid });
  }
});

test("release leaves a lock another service took over", async () => {
  const path = await lockPath();
  const release = await takeChatsServiceLock(path);
  const other = JSON.stringify({ pid: process.pid + 1, startedAt: "other" });
  await writeFile(path, other);
  await release();
  expect(await readFile(path, "utf8")).toBe(other);
});
