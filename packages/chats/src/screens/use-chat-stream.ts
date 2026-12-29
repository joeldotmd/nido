import {
  applyChatsEvent,
  followChat,
  loadChat,
  loadOlderWindow,
  oldestRowId,
  withOlderItems,
  type ChatTimeline,
  type ChatsHost,
} from "../client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Wait before showing "Reconnecting…" to avoid flashing it during brief outages
 * and give the app time to check whether the server responds.
 */
const DOWN_AFTER_MS = 1_000;

export type OlderItems = { loading: boolean; error: unknown };
const IDLE: OlderItems = { loading: false, error: null };

type Loaded = { timeline: ChatTimeline | null; error: unknown; loads: number };

/**
 * Load from `backTo` and follow events after the newest window, drawing at most once
 * per frame. A hidden browser tab closes the stream to free one of six HTTP/1.1 connections
 * to the API. When visible again, it resumes after the last event it received.
 * If the server has lost that history, pause updates and reload back to the oldest row we
 * hold. `error` reports a failed load or reload. `retry` tries again.
 * `streamDown` becomes true when the stream stays disconnected for 1s in a visible tab.
 *
 * Call `loadOlder(limit?)` again while it resolves to true. It returns false at the start
 * of the chat, on failure (see `older.error`), or when the chat closes.
 * Concurrent calls share one request. We discard its rows if the oldest row changed.
 * `drawOlder` wraps every update to `older` so the app can keep the reader's place when
 * placeholders, an error row, or older messages replace one another.
 */
export function useChatStream(
  host: ChatsHost,
  threadId: string,
  {
    backTo = null,
    drawOlder = (draw) => draw(),
  }: { backTo?: string | null; drawOlder?: (draw: () => void) => void } = {},
) {
  const [loaded, setLoaded] = useState<Loaded>({ timeline: null, error: null, loads: 0 });
  const [older, setOlder] = useState<OlderItems>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const [streamDown, setStreamDown] = useState(false);
  // The stream reads where to continue from here, and events apply to it before React renders.
  const current = useRef<ChatTimeline | null>(null);
  const following = useRef<{ close(): void } | null>(null);
  const visible = useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );

  const latest = useRef({ backTo, drawOlder });
  useEffect(() => {
    latest.current = { backTo, drawOlder };
  });

  useEffect(() => {
    const controller = new AbortController();
    const held = current.current && oldestRowId(current.current);
    loadChat(host, threadId, controller.signal, held ?? latest.current.backTo).then(
      (timeline) => {
        // The stream may be past events this window lacks. The next one asks for them.
        following.current?.close();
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
    following.current = stream;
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

  const loadingOlder = useRef<Promise<boolean> | null>(null);
  const closed = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    closed.current = controller;
    return () => controller.abort();
  }, [host, threadId]);
  const loadOlder = useCallback(
    (limit?: number): Promise<boolean> => {
      const load = async () => {
        const { signal } = closed.current;
        const before = current.current?.hasMore ? oldestRowId(current.current) : null;
        if (before === null) return false;
        latest.current.drawOlder(() => setOlder({ loading: true, error: null }));
        try {
          const window = await loadOlderWindow(host, threadId, before, signal, limit);
          const now = current.current;
          if (signal.aborted) return false;
          if (now !== null && oldestRowId(now) === before) {
            current.current = withOlderItems(now, window);
          }
          latest.current.drawOlder(() => {
            setLoaded((state) => ({ ...state, timeline: current.current }));
            setOlder(IDLE);
          });
          return current.current?.hasMore === true;
        } catch (error) {
          if (!signal.aborted) latest.current.drawOlder(() => setOlder({ loading: false, error }));
          return false;
        }
      };
      // Start in a microtask so loadingOlder.current holds the promise before drawOlder
      // runs synchronously. Otherwise the draw can trigger a second request.
      loadingOlder.current ??= Promise.resolve()
        .then(load)
        .finally(() => {
          loadingOlder.current = null;
        });
      return loadingOlder.current;
    },
    [host, threadId],
  );

  return {
    timeline: loaded.timeline,
    error: loaded.error,
    streamDown,
    older,
    loadOlder,
    retry: () => setAttempt((count) => count + 1),
  };
}
