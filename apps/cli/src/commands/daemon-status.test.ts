import { beforeEach, describe, expect, test } from "bun:test";
import type { DaemonHealth, DaemonState, HandoverRecord, PausedRecord } from "@nido/core";
import { configureCliColor } from "../ui/style.js";
import {
  DAEMON_ACTIONS,
  daemonErrorLine,
  daemonStatusLines,
  durationWords,
} from "./daemon-status.js";

beforeEach(() => configureCliColor("never"));

const now = new Date("2026-11-20T12:00:00.000Z");
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();

function health(nests: DaemonHealth["nests"], updatedAt = secondsAgo(2)): DaemonHealth {
  return {
    schema: "nido.daemon-health.v1",
    pid: 4242,
    state: "running",
    startedAt: secondsAgo(600),
    updatedAt,
    heartbeatMs: 5000,
    homePath: "/home/test/nido",
    nests,
  };
}

function state(overrides: Partial<DaemonState>): DaemonState {
  return {
    state: "stopped",
    health: null,
    catchingUpSince: null,
    olderMonitor: null,
    handover: null,
    paused: null,
    unfinishedChanges: false,
    ...overrides,
  };
}

describe("daemonStatusLines", () => {
  test("up to date", () => {
    const nests = [{ id: "w", slug: "work", lastReconcileAt: secondsAgo(180) }];
    expect(daemonStatusLines(state({ state: "running", health: health(nests) }), now)).toEqual([
      "Background monitor: Up to date",
      "PID: 4242",
      "work: up to date, last cataloged 3 minutes ago",
    ]);
  });

  test("catching up", () => {
    const nests = [
      { id: "p", slug: "personal", lastReconcileAt: secondsAgo(300), pendingSince: secondsAgo(12) },
      { id: "w", slug: "work", lastReconcileAt: secondsAgo(180) },
    ];
    const running = state({
      state: "running",
      health: health(nests),
      catchingUpSince: secondsAgo(12),
    });
    expect(daemonStatusLines(running, now)).toEqual([
      "Background monitor: Catching up for 12 seconds",
      "PID: 4242",
      "personal: catching up for 12 seconds",
      "work: up to date, last cataloged 3 minutes ago",
    ]);
  });

  test("not responding", () => {
    const nests = [{ id: "w", slug: "work", lastReconcileAt: secondsAgo(180) }];
    const hung = state({ state: "not-responding", health: health(nests, secondsAgo(120)) });
    expect(daemonStatusLines(hung, now)).toEqual([
      "Background monitor: Not responding",
      "Its last heartbeat was 2 minutes ago.",
      "Run `nido daemon restart` to restart it.",
      "PID: 4242",
      "work: last cataloged 3 minutes ago",
    ]);
  });

  test("leaves out any time it can't read", () => {
    const nests = [
      { id: "p", slug: "personal", lastReconcileAt: "not a time", pendingSince: "not a time" },
      { id: "w", slug: "work", lastReconcileAt: "not a time" },
    ];
    const running = state({
      state: "running",
      health: health(nests),
      catchingUpSince: "not a time",
    });
    expect(daemonStatusLines(running, now)).toEqual([
      "Background monitor: Catching up",
      "PID: 4242",
      "personal: catching up",
      "work: up to date",
    ]);
    const hung = state({ state: "not-responding", health: health(nests, "not a time") });
    expect(daemonStatusLines(hung, now)).toEqual([
      "Background monitor: Not responding",
      "Run `nido daemon restart` to restart it.",
      "PID: 4242",
    ]);
  });

  test("stopped", () => {
    expect(daemonStatusLines(state({ state: "stopped" }), now)).toEqual([
      "Background monitor: Stopped",
      "Run `nido daemon restart` to start it.",
    ]);
  });

  test("stopped with changes it couldn't finish", () => {
    expect(daemonStatusLines(state({ state: "stopped", unfinishedChanges: true }), now)).toEqual([
      "Background monitor: Stopped",
      "Some recent changes aren't in your history yet. You can add them by running `nido daemon restart`.",
    ]);
  });

  test("unfinished changes don't show in any other state", () => {
    for (const other of ["running", "not-responding", "not-installed"] as const) {
      const lines = daemonStatusLines(state({ state: other, unfinishedChanges: true }), now);
      expect(lines.join("\n")).not.toContain("Some recent changes");
    }
  });

  test("not installed", () => {
    expect(daemonStatusLines(state({ state: "not-installed" }), now)).toEqual([
      "Background monitor: Not installed",
      "Run `nido daemon install` to install it.",
    ]);
  });

  test("an older monitor still running", () => {
    expect(daemonStatusLines(state({ state: "stopped", olderMonitor: "running" }), now)).toEqual([
      "Background monitor: Stopped",
      "An older version of the background monitor is running for this Home. Run `nido daemon restart` to replace it.",
    ]);
  });

  test("an older monitor's folder left in the Home", () => {
    const nests = [{ id: "w", slug: "work", lastReconcileAt: secondsAgo(180) }];
    expect(
      daemonStatusLines(
        state({ state: "running", health: health(nests), olderMonitor: "files" }),
        now,
      ),
    ).toEqual([
      "Background monitor: Up to date",
      "`.nido/daemon/` is from an older Nido and isn't used anymore. You can delete it once every computer that uses this Home runs this version.",
      "PID: 4242",
      "work: up to date, last cataloged 3 minutes ago",
    ]);
  });
});

describe("daemonStatusLines with the copy the monitor runs from", () => {
  const installed = { folder: "/opt/nido/abc123", installed: true };
  const devBuild = { folder: "/home/user/nido/.worktrees/editor", installed: false };
  const nests = [{ id: "w", slug: "work", lastReconcileAt: secondsAgo(180) }];
  const withCopy = (copy: DaemonHealth["copy"], updatedAt?: string) => ({
    ...health(nests, updatedAt),
    copy,
  });

  test("the installed copy, in each state", () => {
    expect(
      daemonStatusLines(state({ state: "running", health: withCopy(installed) }), now),
    ).toEqual([
      "Background monitor is running the installed copy (`/opt/nido/abc123`) and is up to date.",
      "PID: 4242",
      "work: up to date, last cataloged 3 minutes ago",
    ]);
    const catchingUp = state({
      state: "running",
      health: withCopy(installed),
      catchingUpSince: secondsAgo(12),
    });
    expect(daemonStatusLines(catchingUp, now)[0]).toBe(
      "Background monitor is running the installed copy (`/opt/nido/abc123`) and is catching up.",
    );
    const hung = state({ state: "not-responding", health: withCopy(installed, secondsAgo(120)) });
    expect(daemonStatusLines(hung, now)).toEqual([
      "Background monitor is running the installed copy (`/opt/nido/abc123`) and is not responding.",
      "Its last heartbeat was 2 minutes ago.",
      "Run `nido daemon restart` to restart it.",
      "PID: 4242",
      "work: last cataloged 3 minutes ago",
    ]);
    const stopping = { ...withCopy(installed), state: "stopping" as const };
    expect(daemonStatusLines(state({ state: "stopped", health: stopping }), now)).toEqual([
      "Background monitor is running the installed copy (`/opt/nido/abc123`) and is stopped.",
      "Run `nido daemon restart` to start it.",
    ]);
  });

  test("a dev build", () => {
    expect(daemonStatusLines(state({ state: "running", health: withCopy(devBuild) }), now)[0]).toBe(
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is up to date.",
    );
    const catchingUp = state({
      state: "running",
      health: withCopy(devBuild),
      catchingUpSince: secondsAgo(12),
    });
    expect(daemonStatusLines(catchingUp, now)[0]).toBe(
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is catching up.",
    );
  });

  test("a status from an older monitor names no copy, so it keeps the label line", () => {
    expect(daemonStatusLines(state({ state: "running", health: health(nests) }), now)[0]).toBe(
      "Background monitor: Up to date",
    );
  });
});

describe("daemonStatusLines while a dev build holds the monitor", () => {
  const checkout = "/home/user/nido/.worktrees/editor";
  const installed = "/opt/nido/abc123";
  const handover: HandoverRecord = {
    schema: "nido.daemon-handover.v1",
    pid: 4242,
    startedAt: secondsAgo(600),
    copy: { folder: checkout, installed: false },
    starter: null,
  };
  const paused: PausedRecord = {
    schema: "nido.daemon-paused.v1",
    pid: 77,
    startedAt: secondsAgo(600),
    copy: { folder: installed, installed: true },
    since: secondsAgo(600),
  };
  const nests = [{ id: "w", slug: "work", lastReconcileAt: secondsAgo(180) }];
  const devHealth = (updatedAt?: string): DaemonHealth => ({
    ...health(nests, updatedAt),
    copy: { folder: checkout, installed: false },
    role: "dev",
  });

  test("names the dev build, its state and the paused installed monitor", () => {
    expect(
      daemonStatusLines(state({ state: "running", health: devHealth(), handover, paused }), now),
    ).toEqual([
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is up to date. The installed background monitor (`/opt/nido/abc123`) is paused in the meantime.",
      "PID: 4242",
      "work: up to date, last cataloged 3 minutes ago",
    ]);
    const catchingUp = state({
      state: "running",
      health: devHealth(),
      catchingUpSince: secondsAgo(12),
      handover,
      paused,
    });
    expect(daemonStatusLines(catchingUp, now)[0]).toBe(
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is catching up. The installed background monitor (`/opt/nido/abc123`) is paused in the meantime.",
    );
  });

  test("a dev monitor that isn't responding: no step that would end the dev build", () => {
    const hung = state({
      state: "not-responding",
      health: devHealth(secondsAgo(120)),
      handover,
      paused,
    });
    expect(daemonStatusLines(hung, now)).toEqual([
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is not responding. The installed background monitor (`/opt/nido/abc123`) is paused in the meantime.",
      "Its last heartbeat was 2 minutes ago.",
      "PID: 4242",
      "work: last cataloged 3 minutes ago",
    ]);
  });

  test("its monitor has stopped while the dev build runs", () => {
    expect(daemonStatusLines(state({ state: "stopped", handover, paused }), now)).toEqual([
      "Background monitor from the dev build (`/home/user/nido/.worktrees/editor`) has stopped. The installed background monitor (`/opt/nido/abc123`) stays paused until you stop this dev build.",
    ]);
  });

  test("leaves out the installed monitor when there's none", () => {
    expect(
      daemonStatusLines(state({ state: "running", health: devHealth(), handover }), now)[0],
    ).toBe(
      "Background monitor is running the dev build from `/home/user/nido/.worktrees/editor` and is up to date.",
    );
  });
});

describe("durationWords", () => {
  test("says the largest whole unit", () => {
    expect(
      [0, 1000, 12_400, 60_000, 150_000, 3_600_000, 7_200_000, 86_400_000].map(durationWords),
    ).toEqual([
      "1 second",
      "1 second",
      "12 seconds",
      "1 minute",
      "2 minutes",
      "1 hour",
      "2 hours",
      "1 day",
    ]);
  });
});

describe("daemonErrorLine", () => {
  test("names each action in front of an error that doesn't say what failed", () => {
    const failed = "Command failed: systemctl --user enable --now nido-daemon.service";
    expect(daemonErrorLine("install", failed)).toBe(
      `Unable to install the background monitor: ${failed}`,
    );
    expect(daemonErrorLine("uninstall", failed)).toBe(
      `Unable to uninstall the background monitor: ${failed}`,
    );
    expect(daemonErrorLine("restart", "EISDIR: illegal operation on a directory")).toBe(
      "Unable to restart the background monitor: EISDIR: illegal operation on a directory",
    );
    expect(daemonErrorLine("stop", "EISDIR: illegal operation on a directory")).toBe(
      "Unable to stop the background monitor: EISDIR: illegal operation on a directory",
    );
    expect(daemonErrorLine("status", "No Nido Home is set up yet. Run `nido setup`.")).toBe(
      "Unable to check the background monitor: No Nido Home is set up yet. Run `nido setup`.",
    );
  });

  test("puts the restart prefix in front of the not-installed message", () => {
    expect(daemonErrorLine("restart", "Daemon not installed. Run nido daemon install first.")).toBe(
      "Unable to restart the background monitor: Daemon not installed. Run nido daemon install first.",
    );
  });

  test("never says Unable to twice", () => {
    const timeout = "Unable to stop the background monitor within 5 seconds.";
    for (const action of [...DAEMON_ACTIONS, undefined]) {
      expect(daemonErrorLine(action, timeout)).toBe(timeout);
    }
  });

  test("shows the monitor's own error as is for nido daemon alone", () => {
    const held = "Unable to start the background monitor: it's already running (pid 42).";
    expect(daemonErrorLine(undefined, held)).toBe(held);
    const noHome = "No Nido Home is set up yet. Run `nido setup`.";
    expect(daemonErrorLine(undefined, noHome)).toBe(noHome);
  });
});
