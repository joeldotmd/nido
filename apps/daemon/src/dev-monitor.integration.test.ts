import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readHandoverRecord } from "@nido/core";
import { TAKEOVER_TIMEOUT_MESSAGE } from "./dev-monitor.js";
import { createHarness, waitFor, type Harness } from "./testing/handover-harness.js";

// The lock's holder is a live program; Windows ends children differently.
const posix = process.platform !== "win32";

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.cleanup();
  harness = undefined;
});

describe("a dev monitor that can't take over", () => {
  test.if(posix)(
    "says another monitor is still running, and leaves no record",
    async () => {
      harness = await createHarness();
      const h = harness;
      // Another monitor holds the lock: it can't pause and has no status to stop it by.
      const other = h.startProgram();
      await waitFor(() => other.child.pid !== undefined);
      await mkdir(h.stateDir, { recursive: true });
      await writeFile(join(h.stateDir, "lock.json"), JSON.stringify({ pid: other.pid }));

      const dev = h.startDev();
      await dev.waitForLine(TAKEOVER_TIMEOUT_MESSAGE, 20_000);
      expect(await dev.exited).toBe(1);
      expect(await readHandoverRecord(h.stateDir)).toBeNull();
    },
    40_000,
  );
});
