import { expect, test } from "bun:test";
import type { AgentSummary } from "../contract";
import { installView, megabytes, progressFrom, type InstallProgress } from "./install-view";

const adapter = {
  state: "not-installed" as const,
  version: null,
  listedVersion: null,
  installedAt: null,
  askedBy: null,
};
const agent: Pick<AgentSummary, "name" | "programName" | "status" | "adapter"> = {
  name: "Claude Agent",
  programName: "Claude Code",
  status: "not-installed",
  adapter,
};
const withProgram = { ...agent, status: "ready" as const };
const none: InstallProgress = { kind: "none" };
const base = {
  agentId: "claude-code",
  startedAt: "2026-12-23T14:02:11Z",
  askedBy: "screen" as const,
};

test("before an install, says whether the agent's program is on this computer", () => {
  expect(installView(agent, none, 0)).toEqual({
    status: "Not installed",
    action: { kind: "install", label: "Install" },
    lines: [{ kind: "plain", text: "Install Claude Code on this computer to use in Chats." }],
  });
  expect(installView(withProgram, none, 0)).toEqual({
    status: null,
    action: { kind: "install", label: "Install" },
    lines: [{ kind: "plain", text: "Use your existing Claude Code installation." }],
  });
});

test("while installing, the timer and each step, the current one in progress", () => {
  const at = (step: Parameters<typeof progressFrom>[0]) =>
    progressFrom(step, 10_000, { kind: "none" });
  const finding = at({
    ...base,
    type: "install-step",
    elapsedMs: 1_000,
    step: { kind: "finding-version" },
  });
  expect(installView(agent, finding, 16_400)).toEqual({
    status: "Installing · 7s",
    action: { kind: "cancel", label: "Cancel" },
    lines: [{ kind: "working", text: "Finding the latest version…" }],
  });
  const downloading = at({
    ...base,
    type: "install-step",
    elapsedMs: 6_000,
    step: { kind: "downloading", version: "0.119.2", bytes: 42_300_000 },
  });
  expect(installView(agent, downloading, 10_000).lines).toEqual([
    { kind: "done", text: "Version 0.119.2" },
    { kind: "working", text: "Downloading 42 MB…" },
  ]);
  const starting = at({
    ...base,
    type: "install-step",
    elapsedMs: 9_000,
    step: { kind: "starting", version: "0.119.2", bytes: 42_300_000 },
  });
  expect(installView(agent, starting, 10_000)).toMatchObject({
    status: "Installing · 9s",
    lines: [
      { kind: "done", text: "Version 0.119.2" },
      { kind: "done", text: "Downloaded 42 MB" },
      { kind: "working", text: "Claude Agent is starting…" },
    ],
  });
});

test("with no size yet, the download says so without one", () => {
  const step = { kind: "downloading" as const, version: "0.119.2", bytes: 0 };
  const view = installView(agent, { kind: "running", step, startedAt: 0 }, 0);
  expect(view.lines.at(-1)).toEqual({ kind: "working", text: "Downloading…" });
  const started = { kind: "starting" as const, version: "0.119.2", bytes: 0 };
  expect(installView(agent, { kind: "running", step: started, startedAt: 0 }, 0).lines[1]).toEqual({
    kind: "done",
    text: "Download complete",
  });
});

test("the end: ready, failed with its reason, or canceled", () => {
  const ended = (end: Extract<InstallProgress, { kind: "ended" }>["end"]) =>
    installView(agent, { kind: "ended", end, version: "0.119.2" }, 0);
  expect(ended({ kind: "installed", version: "0.119.2" })).toEqual({
    status: null,
    action: null,
    lines: [{ kind: "done", text: "Claude Agent is ready." }],
  });
  for (const [reason, text] of [
    ["unreachable", "Unable to install: the download server isn't responding"],
    ["timeout", "Unable to install: the download server isn't responding"],
    ["disk-full", "Unable to install: not enough disk space"],
    ["start-check", "Unable to install: Claude Agent didn't start"],
    ["adapter-invalid", "Unable to install: Claude Agent didn't start"],
    ["registry-refused", "Unable to install: the agent list couldn't be read"],
    ["entry-refused", "Unable to install: the agent list couldn't be read"],
    ["not-listed", "Unable to install: Claude Agent isn't listed right now"],
    ["version-missing", "Unable to install: version 0.119.2 isn't available to download"],
    ["integrity", "Unable to install: the download didn't match the expected file"],
    ["failed", "Unable to install: unknown error"],
  ] as const) {
    expect(ended({ kind: "failed", reason })).toEqual({
      status: "Not installed",
      action: { kind: "retry", label: "Try again" },
      lines: [{ kind: "error", text }],
    });
  }
  expect(ended({ kind: "canceled" })).toEqual({
    status: "Not installed",
    action: { kind: "install", label: "Install" },
    lines: [{ kind: "plain", text: "Installation canceled." }],
  });
});

test("a missing version is the one the steps said, else the listed one", () => {
  const failed = { kind: "failed", reason: "version-missing" } as const;
  const ended = progressFrom(
    { ...base, type: "install-ended", elapsedMs: 9_000, end: failed },
    10_000,
    {
      kind: "running",
      startedAt: 0,
      step: { kind: "downloading", version: "0.120.0", bytes: 0 },
    },
  );
  expect(ended).toEqual({ kind: "ended", end: failed, version: "0.120.0" });
  expect(installView(agent, ended, 0).lines).toEqual([
    { kind: "error", text: "Unable to install: version 0.120.0 isn't available to download" },
  ]);
  const listed = { ...agent, adapter: { ...adapter, listedVersion: "0.121.0" } };
  const noStep = { kind: "ended", end: failed, version: null } as const;
  expect(installView(listed, noStep, 0).lines).toEqual([
    { kind: "error", text: "Unable to install: version 0.121.0 isn't available to download" },
  ]);
  const unlisted = { ...agent, adapter: { ...adapter, listedVersion: null } };
  expect(installView(unlisted, noStep, 0).lines).toEqual([
    { kind: "error", text: "Unable to install: unknown error" },
  ]);
});

test("a refused install shows the server's sentence, with Try again", () => {
  const message = "Unable to install: `claude` isn't installed on this computer";
  expect(installView(agent, { kind: "refused", message }, 0)).toEqual({
    status: "Not installed",
    action: { kind: "retry", label: "Try again" },
    lines: [{ kind: "error", text: message }],
  });
});

test("sizes round to whole megabytes, never below 1", () => {
  expect(megabytes(42_300_000)).toBe("42 MB");
  expect(megabytes(118_452_310)).toBe("118 MB");
  expect(megabytes(20_000)).toBe("1 MB");
});
