import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { apiConnection } from "@/api/api-connection";
import { isSettingsSnapshot } from "@/api/api-guards";
import { followEventStream, parseEventData } from "@/api/event-stream";

/**
 * `connecting` until the first snapshot, `live` while the stream is open, and `offline` when the
 * API can't be reached or the browser has no EventSource.
 */
export type SettingsConnection = "connecting" | "live" | "offline";

export type SettingsStreamState = {
  connection: SettingsConnection;
  /** The last snapshot received. It stays while offline, so the page keeps its settings. */
  snapshot: SettingsSnapshot | null;
  /** False only while waiting briefly for the first snapshot, so the page doesn't flash. */
  ready: boolean;
};

export type SettingsStream = {
  getState(): SettingsStreamState;
  subscribe(listener: () => void): () => void;
  connect(): void;
  close(): void;
};

// Reaches the API through the dev and preview proxy in `vite.config.ts`, as the Web client.
export const SETTINGS_EVENTS_URL = "/v1/settings/events?client=web";
const FIRST_SNAPSHOT_TIMEOUT_MS = 1_000;

/** Follows `GET /v1/settings/events` and reports whether it reaches the API to `apiConnection`. */
export function createSettingsStream(): SettingsStream {
  const supported = typeof EventSource !== "undefined";
  let state: SettingsStreamState = supported
    ? { connection: "connecting", snapshot: null, ready: false }
    : { connection: "offline", snapshot: null, ready: true };
  const listeners = new Set<() => void>();
  let stream: { close(): void } | null = null;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;

  function update(next: Partial<SettingsStreamState>): void {
    const merged = { ...state, ...next };
    if (
      merged.connection === state.connection &&
      merged.snapshot === state.snapshot &&
      merged.ready === state.ready
    ) {
      return;
    }
    state = merged;
    for (const listener of listeners) listener();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect() {
      if (!supported || stream) return;
      readyTimer = setTimeout(() => update({ ready: true }), FIRST_SNAPSHOT_TIMEOUT_MS);
      stream = followEventStream(SETTINGS_EVENTS_URL, {
        events: {
          snapshot(data) {
            const snapshot = parseEventData(data);
            if (!isSettingsSnapshot(snapshot)) return;
            clearTimeout(readyTimer);
            update({ connection: "live", snapshot, ready: true });
            apiConnection.report("live");
          },
        },
        onError() {
          update({ connection: "offline", ready: true });
          apiConnection.report("unreachable");
        },
      });
    },
    close() {
      clearTimeout(readyTimer);
      stream?.close();
      stream = null;
    },
  };
}
