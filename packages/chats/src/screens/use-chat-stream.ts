import {
  applyChatsEvent,
  followChat,
  loadChat,
  type ChatTimeline,
  type ChatsHost,
} from "../client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Wait before showing "Reconnecting…" to avoid flashing it during brief outages
 * and give the app time to check whether the server responds.
 */
const DOWN_AFTER_MS = 1_000;

type Loaded = { timeline: ChatTimeline | null; error: unknown; loads: number };

/**
 * The chat `threadId`, loaded and kept live: its newest window, then its events from the number
 * after it. A reload or a tab shown again catches up from that number. A hidden tab closes the
 * stream, as a browser allows only six connections to the API over HTTP/1.1, and opens it again,
 * after the last event it holds, once it shows. When the server no longer has the events after
 * that number, the window loads again, and events wait for it. However fast events come, it
 * draws at most once a frame. `error` is the last load's failure; `retry` loads again.
 * `streamDown` becomes true when the stream stays disconnected for 1s in a visible tab.
 */
export function useChatStream(host: ChatsHost, threadId: string) {
  const [loaded, setLoaded] = useState<Loaded>({ timeline: null, error: null, loads: 0 });
  const [attempt, setAttempt] = useState(0);
  const [streamDown, setStreamDown] = useState(false);
  // The stream reads where to continue from here, and events apply to it before React renders.
  const current = useRef<ChatTimeline | null>(null);
  const visible = useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );

  useEffect(() => {
    const controller = new AbortController();
    loadChat(host, threadId, controller.signal).then(
      (timeline) => {
        current.current = timeline;
        setLoaded(({ loads }) => ({ timeline, error: null, loads: loads + 1 }));
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoaded((before) => ({ ...before, error }));
      },
    );
    return () => controller.abort();
  }, [host, threadId, attempt]);

  // Each load starts a stream of its own, after the number it answered with.
  const { loads } = loaded;
  useEffect(() => {
    if (loads === 0 || !visible) return;
    // Events apply as they come, and React draws what they made at most once a frame.
    let frame: number | null = null;
    let downTimer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      frame = null;
      const timeline = current.current;
      setLoaded((state) => (state.timeline === timeline ? state : { ...state, timeline }));
    };
    const stream = followChat(
      host,
      threadId,
      () => current.current?.seq ?? 0,
      (event) => {
        const before = current.current;
        // Once stale, the window loading again brings what these events would have.
        if (before === null || before.stale) return;
        const timeline = applyChatsEvent(before, event);
        if (timeline === before) return;
        current.current = timeline;
        frame ??= requestAnimationFrame(draw);
        // Only the event that made it stale asks, so later ones don't restart the load.
        if (timeline.stale) setAttempt((count) => count + 1);
      },
      (open) => {
        if (open) {
          clearTimeout(downTimer);
          downTimer = undefined;
          setStreamDown(false);
        } else {
          // Measure from the first failure so retries can't postpone the message.
          downTimer ??= setTimeout(() => setStreamDown(true), DOWN_AFTER_MS);
        }
      },
    );
    return () => {
      stream.close();
      clearTimeout(downTimer);
      setStreamDown(false);
      // What arrived since the last frame is drawn now, so a hidden tab shows it when it's back.
      if (frame !== null) {
        cancelAnimationFrame(frame);
        draw();
      }
    };
  }, [host, threadId, loads, visible]);

  return {
    timeline: loaded.timeline,
    error: loaded.error,
    streamDown,
    retry: () => setAttempt((count) => count + 1),
  };
}
