import { describe, expect, test } from "bun:test";
import { isDaemonHealth, type DaemonHealth, type DaemonNestHealth } from "./daemon-health.js";
import { daemonDisplayState, daemonStateLabel } from "./daemon-state-labels.js";
import { daemonState, isDaemonUpToDate, type DaemonState } from "./daemon-state.js";

const now = new Date("2026-11-20T12:00:00.000Z");
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();

function health(overrides: Partial<DaemonHealth> = {}): DaemonHealth {
  return {
    schema: "nido.daemon-health.v1",
    pid: 42,
    state: "running",
    startedAt: secondsAgo(60),
    updatedAt: secondsAgo(1),
    heartbeatMs: 5000,
    homePath: "/home/test/nido",
    nests: [],
    ...overrides,
  };
}

const alive = () => true;
const gone = () => false;

/** The state of `status` on a computer with the service installed, unless it says otherwise. */
function stateOf(
  status: DaemonHealth | null,
  options: { installed?: boolean; isAlive?: () => boolean } = {},
) {
  return daemonState({
    health: status,
    installed: options.installed ?? true,
    now,
    isAlive: options.isAlive ?? alive,
  });
}

describe("daemonState", () => {
  test("a fresh heartbeat from a live process is running", () => {
    expect(stateOf(health())).toBe("running");
    expect(stateOf(health({ updatedAt: secondsAgo(20) }))).toBe("running");
  });

  test("a heartbeat older than 20s is not responding, even when its process ID is alive", () => {
    // The ID may belong to a hung monitor, or to another process that reused it.
    expect(stateOf(health({ updatedAt: secondsAgo(21) }))).toBe("not-responding");
    expect(stateOf(health({ updatedAt: "not a time" }))).toBe("not-responding");
  });

  test("a status whose process is gone is not responding", () => {
    expect(stateOf(health(), { isAlive: gone })).toBe("not-responding");
  });

  test("no status, or one that's stopping, is stopped", () => {
    expect(stateOf(null)).toBe("stopped");
    expect(stateOf(health({ state: "stopping" }))).toBe("stopped");
  });

  test("no status and no service is not installed", () => {
    expect(stateOf(null, { installed: false })).toBe("not-installed");
    // A monitor run manually still counts, with or without a service.
    expect(stateOf(health(), { installed: false })).toBe("running");
  });

  test("a status from before the heartbeat and the per-Nest marks still parses", () => {
    const { heartbeatMs: _, ...older } = health({
      nests: [{ slug: "main", lastReconcileAt: secondsAgo(5), events: 1, findings: 0 }],
    });
    expect(isDaemonHealth(older)).toBe(true);
    expect(isDaemonHealth({ ...older, heartbeatMs: "5000" })).toBe(false);
    expect(isDaemonHealth({ ...health(), nests: [{ slug: "main", pendingSince: 5 }] })).toBe(false);
  });

  test("a status names the copy the monitor runs from, and one from an older monitor still parses", () => {
    const copy = { folder: "/opt/nido/abc123", installed: true };
    expect(isDaemonHealth(health({ copy }))).toBe(true);
    expect(isDaemonHealth(health())).toBe(true);
    expect(isDaemonHealth({ ...health(), copy: { folder: "/opt/nido/abc123" } })).toBe(false);
    expect(isDaemonHealth({ ...health(), copy: { ...copy, installed: "yes" } })).toBe(false);
    expect(isDaemonHealth({ ...health(), copy: "/opt/nido/abc123" })).toBe(false);
  });
});

function runningWith(nests: DaemonNestHealth[]): DaemonState {
  const pending = nests.flatMap((nest) => nest.pendingSince ?? []).sort();
  return {
    state: "running",
    health: health({ nests }),
    catchingUpSince: pending[0] ?? null,
    olderMonitor: null,
    unfinishedChanges: false,
    handover: null,
    paused: null,
  };
}

describe("isDaemonUpToDate", () => {
  test("answers for one Nest", () => {
    const state = runningWith([
      { id: "a", slug: "personal", pendingSince: secondsAgo(12) },
      { id: "b", slug: "work", lastReconcileAt: secondsAgo(180) },
    ]);
    expect(isDaemonUpToDate(state, "a")).toBe(false);
    expect(isDaemonUpToDate(state, "b")).toBe(true);
    // A Nest the monitor doesn't know yet hasn't been cataloged by it.
    expect(isDaemonUpToDate(state, "c")).toBe(false);
    expect(isDaemonUpToDate({ ...state, state: "not-responding" }, "b")).toBe(false);
  });
});

describe("daemon state labels", () => {
  test("a running monitor is catching up while a Nest is pending, and up to date otherwise", () => {
    expect(daemonDisplayState("running", secondsAgo(12))).toBe("catching-up");
    expect(daemonDisplayState("running", null)).toBe("up-to-date");
    expect(daemonDisplayState("not-responding", secondsAgo(12))).toBe("not-responding");
  });

  test("people read five words", () => {
    expect(
      (["up-to-date", "catching-up", "not-responding", "stopped", "not-installed"] as const).map(
        daemonStateLabel,
      ),
    ).toEqual(["Up to date", "Catching up", "Not responding", "Stopped", "Not installed"]);
  });
});
