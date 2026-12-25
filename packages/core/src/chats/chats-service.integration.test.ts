import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readChatsServiceHealth, type ChatsServiceHealth } from "./chats-service.js";

test("readChatsServiceHealth gives null for a missing or broken file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nido-chats-health-"));
  try {
    const path = join(folder, "health.json");
    expect(await readChatsServiceHealth(path)).toBeNull();
    await writeFile(path, "{");
    expect(await readChatsServiceHealth(path)).toBeNull();
    const health: ChatsServiceHealth = {
      schema: "nido.chats-service-health.v1",
      pid: 7,
      startedAt: "x",
      socket: "s",
    };
    await writeFile(path, JSON.stringify(health));
    expect(await readChatsServiceHealth(path)).toEqual(health);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
