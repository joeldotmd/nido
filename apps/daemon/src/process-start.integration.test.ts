import { describe, expect, test } from "bun:test";
import { processStartedAt } from "./process-start.js";

describe("processStartedAt", () => {
  test("gives when a live process started, and nothing once it's gone", async () => {
    // `ps` gives whole seconds, and the runtime starts its clock a little after the process.
    const started = await processStartedAt(process.pid);
    expect(started).not.toBeNull();
    expect(Math.abs((started ?? 0) - performance.timeOrigin)).toBeLessThan(2000);

    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    child.kill();
    await child.exited;
    expect(await processStartedAt(child.pid)).toBeNull();
  });
});
