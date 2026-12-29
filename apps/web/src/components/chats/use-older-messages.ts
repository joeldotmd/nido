import { oldestRowId, type ChatsHost } from "@nido/chats/client";
import { useChatStream } from "@nido/chats/screens";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { tabPart, useTabPart } from "../nido/tab-places";
import { FOLLOW_MS, scrollPlaces } from "../nido/use-tab-scroll";
import { useWorkspace } from "../nido/workspace-context";
import { keepChat, keptChat, newestRows } from "./kept-chats";
import { readingPlace } from "./reading-place";

const oldestRows = tabPart<string>();

/**
 * Follow the live chat and load 50 older items at a time within one view height of the top.
 * `returning` means the tab has a saved scroll position.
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
  const { nest, tabFor, openTabs } = useWorkspace();
  const [kept] = useState(() => {
    const left = keptChat(nest.id, chatId, openTabs());
    return left && !returning ? newestRows(left) : left;
  });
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
  // Save rows when leaving because the tab may not exist on the first load.
  useEffect(
    () => () => {
      const tab = tabFor(tabKey);
      if (tab && drawn.current !== null) keepChat(nest.id, chatId, tab, drawn.current);
    },
    [nest.id, chatId, tabFor, tabKey],
  );

  const readyAt = useRef<number | null>(null);
  const canLoad = oldest !== null && timeline?.hasMore === true && older.error === null;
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

  return { ...chat, returning };
}

/**
 * Draw synchronously (`flushSync`) so we can restore the anchor right away.
 * If it's gone, keep the distance from the end.
 */
export function keepPlace(scroller: HTMLElement | null, draw: () => void): void {
  if (!scroller) return draw();
  const place = readingPlace(scroller);
  const fromEnd = scroller.scrollHeight - scroller.scrollTop;
  // Disable browser anchoring to avoid scrolling twice.
  scroller.style.overflowAnchor = "none";
  place.hold();
  draw();
  if (!place.keep()) {
    scroller.scrollTop = scroller.scrollHeight - fromEnd;
    place.hold();
  }
  requestAnimationFrame(() => {
    if (!place.correcting) scroller.style.overflowAnchor = "";
  });
}
