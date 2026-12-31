import { oldestRowId, type ChatsHost } from "@nido/chats/client";
import { useChatStream } from "@nido/chats/screens";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { tabPart, useTabPart } from "../nido/tab-places";
import { FOLLOW_MS, scrollPlaces } from "../nido/use-tab-scroll";
import { useWorkspace } from "../nido/workspace-context";
import { turnsThatFill } from "./first-frame";
import { keepChat, keptChat, newestRows } from "./kept-chats";
import { readingPlace } from "./reading-place";

const oldestRows = tabPart<string>();

/** Limit how long repeated keystrokes can delay older messages. */
const REST_WITHIN_MS = 200;

/**
 * Follow the live chat and load 50 older items at a time within one view height of the top.
 * `returning` means the tab has a saved scroll position. `inFrame` is the part of the chat to draw.
 */
export function useOlderMessages(
  host: ChatsHost,
  chatId: string,
  scrollRef: RefObject<HTMLElement | null>,
  tabKey: string,
) {
  const scrollPlace = useTabPart(scrollPlaces, tabKey);
  // Keep the oldest row ID with the tab so the same rows are there before we restore its scroll.
  const oldestPlace = useTabPart(oldestRows, tabKey);
  const [returning] = useState(() => scrollPlace.kept() !== null);
  const [backTo] = useState(() => (returning ? oldestPlace.kept() : null));
  const { nest, tabFor } = useWorkspace();
  const [left] = useState(() => keptChat(nest.id, chatId));
  const [kept] = useState(() => left && (returning ? left.timeline : newestRows(left.timeline)));
  const drawOlder = useCallback(
    (draw: () => void) => keepPlace(scrollRef.current, () => flushSync(draw)),
    [scrollRef],
  );
  const chat = useChatStream(host, chatId, { kept, backTo, drawOlder });
  const { timeline, older, loadOlder } = chat;

  const oldest = timeline && oldestRowId(timeline);
  useEffect(() => {
    if (oldest !== null) oldestPlace.keep(oldest);
  }, [oldest, oldestPlace]);

  const drawn = useRef(timeline);
  useEffect(() => {
    drawn.current = timeline;
  }, [timeline]);
  // The tab may not exist on first load. Save its rows on the way out, while layout effect
  // cleanup can still read the scroll position before the chat leaves the DOM.
  useLayoutEffect(
    () => () => {
      const tab = tabFor(tabKey);
      if (!tab || drawn.current === null) return;
      const scroller = scrollRef.current;
      // scrollTop can be fractional even at the end. Allow 1px for rounding.
      const atEnd =
        scroller !== null &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1;
      keepChat(nest.id, chatId, tab, { timeline: drawn.current, atEnd });
    },
    [nest.id, chatId, scrollRef, tabFor, tabKey],
  );

  // At the end, we can draw older rows after the first frame. Restoring any other scroll
  // position requires the heights of all the rows above it.
  const opensAtEnd = !returning || left?.atEnd === true;
  const loaded = timeline !== null;
  const deferred = useDeferredValue(loaded, false);
  const [atOnce, setAtOnce] = useState(!opensAtEnd);
  const whole = deferred || atOnce;
  const [height] = useState(() => window.innerHeight);
  const inFrame = useMemo(
    () => (whole || timeline === null ? timeline : turnsThatFill(timeline, height)),
    [whole, timeline, height],
  );
  /** Find needs the matching row as soon as this call returns. */
  const drawRest = useCallback(() => flushSync(() => setAtOnce(true)), []);
  // Folded notes and code can take less room than their text suggests. If the first rows leave
  // a gap, draw the rest before the browser paints so the newest message doesn't move.
  useLayoutEffect(() => {
    if (loaded && !whole && !fillsView(scrollRef.current)) setAtOnce(true);
  }, [loaded, whole, scrollRef]);
  useEffect(() => {
    if (!loaded || whole) return;
    const timer = setTimeout(() => setAtOnce(true), REST_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [loaded, whole]);

  const readyAt = useRef<number | null>(null);
  const canLoad = whole && oldest !== null && timeline?.hasMore === true && older.error === null;
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!canLoad || !scroller) return;
    // Let scroll restoration finish first. Otherwise it pulls the view back to the saved
    // offset after we adjust for the new rows above it.
    readyAt.current ??= performance.now() + (returning ? FOLLOW_MS : 0);
    const wait = readyAt.current - performance.now();
    let active = true;
    const loadNearTop = () => {
      if (!active || performance.now() < (readyAt.current ?? 0)) return;
      if (scroller.scrollTop >= scroller.clientHeight) return;
      // During the draw, this effect gets the same pending request. Check again once
      // it settles because a chat too short to scroll won't fire a scroll event.
      void loadOlder().then((more) => {
        if (more) loadNearTop();
      });
    };
    loadNearTop();
    const timer = wait > 0 ? setTimeout(loadNearTop, wait + 1) : undefined;
    scroller.addEventListener("scroll", loadNearTop, { passive: true });
    return () => {
      active = false;
      clearTimeout(timer);
      scroller.removeEventListener("scroll", loadNearTop);
    };
  }, [canLoad, oldest, loadOlder, returning, scrollRef]);

  return { ...chat, inFrame, drawRest, returning };
}

/** Exclude placeholders above the first row. They can hide a gap in the messages. */
function fillsView(scroller: HTMLElement | null): boolean {
  const first = scroller?.querySelector("[data-row-id]");
  if (!scroller || !first) return false;
  const top =
    first.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  return scroller.scrollHeight - top >= scroller.clientHeight;
}

/**
 * Draw synchronously (`flushSync`) so we can restore the anchor right away.
 * If it's gone, keep the distance from the end.
 */
export function keepPlace(scroller: HTMLElement | null, draw: () => void): void {
  if (!scroller) return draw();
  const place = readingPlace(scroller);
  const from = scroller.scrollTop;
  const fromEnd = scroller.scrollHeight - from;
  // Disable browser anchoring to avoid scrolling twice.
  scroller.style.overflowAnchor = "none";
  place.hold();
  draw();
  if (!place.keep(from)) {
    scroller.scrollTop = scroller.scrollHeight - fromEnd;
    place.hold();
  }
  requestAnimationFrame(() => {
    if (!place.correcting) scroller.style.overflowAnchor = "";
  });
}
