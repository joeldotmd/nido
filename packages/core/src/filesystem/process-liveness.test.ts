import { describe, expect, test } from "bun:test";
import { isProcessAlive, isProcessRunning } from "./process-liveness.js";

function failingKill(code: string): () => never {
  return () => {
    throw Object.assign(new Error(code), { code });
  };
}

describe("isProcessAlive", () => {
  test("is alive when the signal goes through or is refused, and gone on ESRCH", () => {
    expect(isProcessAlive(42, () => true)).toBe(true);
    expect(isProcessAlive(42, failingKill("EPERM"))).toBe(true);
    expect(isProcessAlive(42, failingKill("ESRCH"))).toBe(false);
  });

  test("throws any other error", () => {
    expect(() => isProcessAlive(42, failingKill("EINVAL"))).toThrow("EINVAL");
  });
});

describe("isProcessRunning", () => {
  const alive = { isAlive: () => true, startTime: async () => "100" };

  test("runs while its ID is alive and started at the time named", async () => {
    expect(await isProcessRunning({ pid: 42, startedAt: "100" }, alive)).toBe(true);
    expect(
      await isProcessRunning({ pid: 42, startedAt: "100" }, { ...alive, isAlive: () => false }),
    ).toBe(false);
  });

  test("doesn't run when a later process has its ID", async () => {
    expect(await isProcessRunning({ pid: 42, startedAt: "99" }, alive)).toBe(false);
  });

  test("runs when an older version of Nido stored its start time in another form", async () => {
    const deps = { ...alive, olderStartTime: async () => "local 100" };
    expect(await isProcessRunning({ pid: 42, startedAt: "local 100" }, deps)).toBe(true);
    expect(await isProcessRunning({ pid: 42, startedAt: "local 99" }, deps)).toBe(false);
  });

  test("goes by the ID alone when the system can't give a start time", async () => {
    expect(await isProcessRunning({ pid: 42, startedAt: null }, alive)).toBe(true);
    expect(
      await isProcessRunning(
        { pid: 42, startedAt: "99" },
        { ...alive, startTime: async () => null },
      ),
    ).toBe(true);
  });
});
