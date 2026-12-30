import { useSyncExternalStore } from "react";

/** `connecting` until the first answer, then whether the last request or stream reached the API. */
export type ApiConnectionState = "connecting" | "live" | "unreachable";

export type ApiConnection = {
  getState(): ApiConnectionState;
  subscribe(listener: () => void): () => void;
  /** Called by the API client and the streams after each answer or failure. */
  report(state: Exclude<ApiConnectionState, "connecting">): void;
};

export function createApiConnection(): ApiConnection {
  let state: ApiConnectionState = "connecting";
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    report(next) {
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

/** The page's one connection state, shared by every request and stream. */
export const apiConnection = createApiConnection();

/**
 * Run `then` once. If the API is unreachable, wait until the connection is live. Otherwise, run it
 * immediately.
 */
export function whenReachable(then: () => void): void {
  if (apiConnection.getState() !== "unreachable") return then();
  const stop = apiConnection.subscribe(() => {
    if (apiConnection.getState() !== "live") return;
    stop();
    then();
  });
}

export function useApiConnection(): ApiConnectionState {
  return useSyncExternalStore(apiConnection.subscribe, apiConnection.getState);
}
