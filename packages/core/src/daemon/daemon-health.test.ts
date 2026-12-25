import { describe, expect, test } from "bun:test";
import { readDaemonHealthFile } from "./daemon-health.js";

describe("readDaemonHealthFile", () => {
  const refused = () =>
    Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
  const missing = () =>
    Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });

  test("on Windows, has no health when the status is deleted while it's being read", async () => {
    // A stopping monitor deletes its status, and Windows refuses to open a file being deleted.
    const answers = [refused(), missing()];
    let reads = 0;
    const read = async () => {
      reads += 1;
      throw answers.shift();
    };
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    expect(await readDaemonHealthFile("status.json", { read, wait, platform: "win32" })).toBeNull();
    expect(reads).toBe(2);
    expect(waits).toEqual([10]);
  });

  test("on Windows, fails when the status can't be read for lack of permission", async () => {
    let reads = 0;
    const read = async () => {
      reads += 1;
      throw refused();
    };
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    await expect(
      readDaemonHealthFile("status.json", { read, wait, platform: "win32" }),
    ).rejects.toMatchObject({ code: "EPERM" });
    expect(reads).toBe(5);
    expect(waits).toEqual([10, 20, 40, 80]);
  });

  test.each(["linux", "darwin"] as const)(
    "on %s, fails at once when the status can't be read for lack of permission",
    async (platform) => {
      let reads = 0;
      const read = async () => {
        reads += 1;
        throw refused();
      };
      const waits: number[] = [];
      const wait = async (ms: number) => void waits.push(ms);
      await expect(
        readDaemonHealthFile("status.json", { read, wait, platform }),
      ).rejects.toMatchObject({ code: "EPERM" });
      expect(reads).toBe(1);
      expect(waits).toEqual([]);
    },
  );
});
