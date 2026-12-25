import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiConnection } from "@/api/api-connection";
import { FakeEventSource } from "@/test/fake-event-source";
import { createSettingsStream, SETTINGS_EVENTS_URL } from "./settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const snapshot: SettingsSnapshot = {
  status: "ok",
  revision: "a".repeat(64),
  client: null,
  values: {
    ...DEFAULT_SETTING_VALUES,
    "appearance.theme": "nido-dark",
  },
  sources: {
    ...DEFAULT_SETTING_SOURCES,
    "appearance.theme": "file",
  },
  issues: [],
};

function latestSource(): FakeEventSource {
  const source = FakeEventSource.instances.at(-1);
  if (!source) throw new Error("expected an EventSource");
  return source;
}

describe("settings stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeEventSource.reset();
  });

  it("is offline and ready at once when the browser has no EventSource", () => {
    vi.unstubAllGlobals();
    const stream = createSettingsStream();
    stream.connect();
    expect(stream.getState()).toEqual({ connection: "offline", snapshot: null, ready: true });
  });

  it("goes live on the first snapshot and ignores messages that aren't snapshots", () => {
    const stream = createSettingsStream();
    const listener = vi.fn();
    stream.subscribe(listener);
    stream.connect();
    expect(latestSource().url).toBe(SETTINGS_EVENTS_URL);
    expect(stream.getState()).toEqual({ connection: "connecting", snapshot: null, ready: false });

    latestSource().emit("snapshot", "not json");
    latestSource().emit("snapshot", { status: "ok" });
    expect(listener).not.toHaveBeenCalled();

    latestSource().emit("snapshot", snapshot);
    expect(stream.getState()).toEqual({ connection: "live", snapshot, ready: true });
    expect(listener).toHaveBeenCalledTimes(1);
    stream.close();
  });

  it("stops waiting for the first snapshot after a second", () => {
    const stream = createSettingsStream();
    stream.connect();
    vi.advanceTimersByTime(999);
    expect(stream.getState().ready).toBe(false);
    vi.advanceTimersByTime(1);
    expect(stream.getState()).toEqual({ connection: "connecting", snapshot: null, ready: true });
    stream.close();
  });

  it("keeps the last snapshot while offline and retries with backoff", () => {
    const stream = createSettingsStream();
    stream.connect();
    latestSource().emit("snapshot", snapshot);
    expect(apiConnection.getState()).toBe("live");

    latestSource().fail(2);
    expect(stream.getState()).toEqual({ connection: "offline", snapshot, ready: true });
    expect(apiConnection.getState()).toBe("unreachable");
    expect(FakeEventSource.instances).toHaveLength(1);

    vi.advanceTimersByTime(1_000);
    expect(FakeEventSource.instances).toHaveLength(2);
    latestSource().fail(2);
    vi.advanceTimersByTime(1_999);
    expect(FakeEventSource.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(3);

    // A snapshot resets the backoff.
    latestSource().emit("snapshot", snapshot);
    expect(stream.getState().connection).toBe("live");
    latestSource().fail(2);
    vi.advanceTimersByTime(1_000);
    expect(FakeEventSource.instances).toHaveLength(4);

    stream.close();
    latestSource().fail(2);
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(4);
  });

  it("lets the browser reconnect by itself when it is still trying", () => {
    const stream = createSettingsStream();
    stream.connect();
    latestSource().emit("snapshot", snapshot);

    latestSource().fail(0);
    expect(stream.getState().connection).toBe("offline");
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);

    latestSource().emit("snapshot", snapshot);
    expect(stream.getState().connection).toBe("live");
    stream.close();
  });
});
