import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  chatsServiceLockHolder,
  chatsServicePlaces,
  ChatsServiceHealthSchema,
  type ChatsServiceHealth,
} from "./chats-service.js";

describe("chatsServicePlaces", () => {
  const folder = join("/x", "nido", "chats", "0123456789abcdef", "service");

  test("keeps the lock, the health file, the socket and the log in the service folder", () => {
    expect(chatsServicePlaces(folder, "linux")).toEqual({
      lock: join(folder, "lock.json"),
      health: join(folder, "health.json"),
      socket: join(folder, "chats.sock"),
      log: join(folder, "service.log"),
    });
    expect(chatsServicePlaces(folder, "darwin").socket).toBe(join(folder, "chats.sock"));
  });

  test("names a pipe per folder on Windows, in any case", () => {
    const pipe = chatsServicePlaces(folder, "win32").socket;
    expect(pipe).toMatch(/^\\\\\.\\pipe\\nido-chats-[0-9a-f]{16}$/);
    expect(chatsServicePlaces(folder.toUpperCase(), "win32").socket).toBe(pipe);
    expect(chatsServicePlaces(join(folder, "other"), "win32").socket).not.toBe(pipe);
  });
});

describe("ChatsServiceHealthSchema", () => {
  const health: ChatsServiceHealth = {
    schema: "nido.chats-service-health.v1",
    pid: 42,
    startedAt: "2026-12-08T10:00:00.000Z",
    socket: "/x/chats.sock",
  };

  test("reads a health file the service wrote", () => {
    expect(ChatsServiceHealthSchema.parse(health)).toEqual(health);
  });

  test("refuses one from another version, or with no process", () => {
    expect(ChatsServiceHealthSchema.safeParse({ ...health, schema: "v2" }).success).toBe(false);
    expect(ChatsServiceHealthSchema.safeParse({ ...health, pid: 0 }).success).toBe(false);
  });
});

describe("chatsServiceLockHolder", () => {
  test("names the process the service wrote in its lock", () => {
    const holder = { pid: 42, startedAt: "Tue Dec  8 10:00:00 2026" };
    expect(chatsServiceLockHolder(`${JSON.stringify(holder)}\n`)).toEqual(holder);
    expect(chatsServiceLockHolder('{"pid":42,"startedAt":null}')).toEqual({
      pid: 42,
      startedAt: null,
    });
  });

  test("names none for a lock it didn't write", () => {
    expect(chatsServiceLockHolder("")).toBeNull();
    expect(chatsServiceLockHolder("{")).toBeNull();
    expect(chatsServiceLockHolder('{"pid":0,"startedAt":null}')).toBeNull();
    expect(chatsServiceLockHolder('{"pid":42}')).toBeNull();
  });
});
