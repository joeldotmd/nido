import { signInState } from "@/sign-in/sign-in-state";
import { checkSignIn } from "./check-sign-in";

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const EVENT_SOURCE_CLOSED = 2;

export type EventStreamHandlers = {
  /** Each named server event's data, by event name. */
  events: Record<string, (data: unknown) => void>;
  /**
   * Called on every open. `reopened` is true only when this opened the stream again after the
   * browser gave up, so changes may have been missed. The browser's own reconnects resume from the
   * last event's ID.
   */
  onOpen?(reopened: boolean): void;
  /** Each failure, whether the browser is still trying or this will open the stream again. */
  onError?(): void;
};

/**
 * The browser reconnects a dropped stream by itself. When it gives up, this opens the stream again
 * after 1s, then twice as long each time up to 30s; an event resets the wait. A `url` function is
 * called on each open, so it can say where to continue from.
 */
export function followEventStream(
  url: string | (() => string),
  handlers: EventStreamHandlers,
): { close(): void } {
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;

  function open(reopened: boolean): void {
    const eventSource = new EventSource(typeof url === "string" ? url : url());
    source = eventSource;
    eventSource.addEventListener("open", () => {
      if (source !== eventSource) return;
      retryMs = FIRST_RETRY_MS;
      handlers.onOpen?.(reopened);
      reopened = false;
    });
    for (const [name, handle] of Object.entries(handlers.events)) {
      eventSource.addEventListener(name, (event) => {
        if (source !== eventSource) return;
        retryMs = FIRST_RETRY_MS;
        handle(event.data);
      });
    }
    eventSource.addEventListener("error", () => {
      if (source !== eventSource) return;
      handlers.onError?.();
      if (eventSource.readyState !== EVENT_SOURCE_CLOSED) return;
      eventSource.close();
      source = null;
      void checkSignIn();
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        open(true);
      }, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    });
  }

  const unfollowSignIn = signInState.subscribe(() => {
    if (signInState.get() !== "signed-in" || retryTimer === undefined) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    retryMs = FIRST_RETRY_MS;
    open(true);
  });

  open(false);
  return {
    close() {
      unfollowSignIn();
      clearTimeout(retryTimer);
      retryTimer = undefined;
      source?.close();
      source = null;
    },
  };
}

/** A server event's JSON data, or null when it isn't JSON. */
export function parseEventData(data: unknown): unknown {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}
