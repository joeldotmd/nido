import { afterEach, describe, expect, test } from "bun:test";
import { readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readHandoverRecord } from "@nido/core";
import {
  PAUSED_LINE,
  STOPPED_LINE,
  STOPPED_RUNNING_AGAIN_LINE,
  takenOverLine,
  takenOverRunLine,
  takeoverLine,
} from "./dev-monitor.js";
import { recordsCopiesFolder } from "./records-copy.js";
import {
  createHarness,
  devRuns,
  servicePaused,
  serviceRuns,
  waitFor,
  type Harness,
} from "./testing/handover-harness.js";

// Signals end and pause processes here; Windows has no SIGINT handler for a child or SIGSTOP.
const posix = process.platform !== "win32";
// Every dev build in these tests runs from this checkout.
const checkout = resolve(import.meta.dir, "..", "..", "..");

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.cleanup();
  harness = undefined;
});

/** A Home whose service's monitor is paused for dev build A. */
async function pausedForA() {
  harness = await createHarness();
  const h = harness;
  const service = h.startService();
  await waitFor(() => serviceRuns(h, service.pid));
  const a = h.startDev();
  await a.waitForLine(PAUSED_LINE);
  await waitFor(() => devRuns(h, a.pid));
  await waitFor(() => servicePaused(h, service.pid));
  return { h, service, a };
}

describe("a newer dev build takes over the monitor", () => {
  test.if(posix)(
    "the record names the newest, the previous one lets go and says so, and the installed one stays paused",
    async () => {
      const { h, service, a } = await pausedForA();
      const b = h.startDev();
      await waitFor(() => devRuns(h, b.pid));
      await b.waitForLine(takeoverLine(checkout, checkout));
      await a.waitForLine(takenOverLine(checkout));
      expect(b.lines).not.toContain(PAUSED_LINE);
      const status = await h.status();
      expect(status.handover?.pid).toBe(b.pid);
      expect(status.paused?.pid).toBe(service.pid);
      // A keeps its process, idle: its API and Web app keep running.
      expect(a.child.exitCode).toBeNull();
      // No records copy at a takeover between dev builds.
      expect(await readdir(recordsCopiesFolder(h.stateDir))).toHaveLength(1);
    },
    40_000,
  );

  test.if(posix)(
    "when the newest stops, the installed monitor takes over again, never the previous dev build",
    async () => {
      const { h, service, a } = await pausedForA();
      const b = h.startDev();
      await waitFor(() => devRuns(h, b.pid));
      await a.waitForLine(takenOverLine(checkout));

      // A stopping never removes a record that names another.
      a.child.kill("SIGINT");
      await a.waitForLine(STOPPED_LINE);
      expect(await a.exited).toBe(0);
      expect((await readHandoverRecord(h.stateDir))?.pid).toBe(b.pid);

      b.child.kill("SIGINT");
      await b.waitForLine(STOPPED_RUNNING_AGAIN_LINE);
      await waitFor(() => serviceRuns(h, service.pid));
    },
    40_000,
  );

  test.if(posix)(
    "when the newest is killed, the installed monitor takes over again, and the previous stays idle",
    async () => {
      const { h, service, a } = await pausedForA();
      const b = h.startDev();
      await waitFor(() => devRuns(h, b.pid));
      await a.waitForLine(takenOverLine(checkout));

      b.child.kill("SIGKILL");
      await b.exited;
      await waitFor(() => serviceRuns(h, service.pid));
      // Give A time it would need to come back: it doesn't.
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500));
      expect(await serviceRuns(h, service.pid)).toBe(true);
      expect(a.child.exitCode).toBeNull();
    },
    40_000,
  );

  test.if(posix)(
    "a bun --watch rerun of a taken-over dev monitor stays idle, also after the newest stopped",
    async () => {
      harness = await createHarness();
      const h = harness;
      const service = h.startService();
      await waitFor(() => serviceRuns(h, service.pid));
      const entry = join(h.base, "dev-entry.ts");
      const source = (run: number) =>
        `import { main } from ${JSON.stringify(resolve(import.meta.dir, "dev.ts"))};\nmain(); // run ${run}\n`;
      await writeFile(entry, source(1));
      const a = h.startDev({ entry, watch: true });
      await waitFor(() => devRuns(h, a.pid));
      const b = h.startDev();
      await waitFor(() => devRuns(h, b.pid));
      await a.waitForLine(takenOverLine(checkout));

      await writeFile(entry, source(2));
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500));
      expect(await devRuns(h, b.pid)).toBe(true);

      b.child.kill("SIGINT");
      await waitFor(() => serviceRuns(h, service.pid));
      await writeFile(entry, source(3));
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500));
      expect(await serviceRuns(h, service.pid)).toBe(true);
      expect((await h.status()).handover).toBeNull();
      expect(a.child.exitCode).toBeNull();
    },
    40_000,
  );

  test.if(posix)(
    "a previous dev monitor that won't let go is ended after 5 seconds",
    async () => {
      const { h, service, a } = await pausedForA();
      // It hangs: it never reads the record, its stop request or SIGTERM.
      a.child.kill("SIGSTOP");
      const b = h.startDev();
      await waitFor(() => devRuns(h, b.pid), 30_000);
      await a.exited;
      expect((await h.status()).paused?.pid).toBe(service.pid);
    },
    60_000,
  );

  test.if(posix)(
    "of two dev monitors started at once, the one the record names holds the monitor",
    async () => {
      const { h, a } = await pausedForA();
      const b = h.startDev();
      const c = h.startDev();
      // Whichever wrote its record last holds the monitor. When the other had already started,
      // it was taken over, as by any newer dev build, so it stops monitoring and says so.
      let named = 0;
      await waitFor(
        async () => {
          const pid = (await h.status()).handover?.pid;
          if (pid !== b.pid && pid !== c.pid) return false;
          named = pid;
          const other = pid === b.pid ? c : b;
          return (await devRuns(h, pid)) && other.lines.at(-1) === takenOverLine(checkout);
        },
        20_000,
        "One dev monitor holding the monitor, the other taken over",
      );
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
      const status = await h.status();
      expect(status.handover?.pid).toBe(named);
      expect(status.health?.pid).toBe(named);
      expect(a.child.exitCode).toBeNull();
    },
    40_000,
  );

  test.if(posix)(
    "nido daemon in a checkout says it was taken over, and exits",
    async () => {
      harness = await createHarness();
      const h = harness;
      const run = h.startRun();
      await waitFor(() => devRuns(h, run.pid));
      const dev = h.startDev();
      await waitFor(() => devRuns(h, dev.pid));
      await run.waitForLine(takenOverRunLine(checkout));
      expect(await run.exited).toBe(0);
      expect(run.lines).not.toContain(takenOverLine(checkout));
    },
    40_000,
  );
});
