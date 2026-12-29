import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { roomAboveFooter } from "../nido/use-floating-footer";
import { FOLLOW_MS } from "../nido/use-tab-scroll";
import { readingPlace } from "./reading-place";

const NEAR_END = 24;
const OPENED_MS = 200;
// Only taps shorter than 500ms can resume following beyond the 24px margin.
const TAP_MS = 500;

/**
 * Follow the reply until the reader scrolls up, then hold their place as rows resize.
 * Show the jump button only beyond 24px from the end. Scrolling back within 24px
 * resumes following.
 */
export function useFollowReply(
  scrollRef: RefObject<HTMLElement | null>,
  { ready, returning }: { ready: boolean; returning: boolean },
) {
  const [away, setAway] = useState(false);
  const following = useRef(!returning);
  const stayHere = useRef(() => {});

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!ready || !scroller) return;
    const place = readingPlace(scroller);
    // Some browsers lack scroll anchoring. Disable it elsewhere to avoid scrolling twice.
    const correct = (on: boolean) => {
      place.correcting = on;
      scroller.style.overflowAnchor = on ? "none" : "";
      if (on) place.hold();
    };
    let top = scroller.scrollTop;
    let settled = !returning;
    if (settled) correct(true);
    let openedAt = -Infinity;
    let height = scroller.scrollHeight;
    let touch: { top: number; followed: boolean; at: number } | null = null;
    // Keep the jump button hidden during the 200ms pause after a tap.
    let catchingUp: ReturnType<typeof setTimeout> | null = null;
    const fromEnd = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const toEnd = () => {
      scroller.scrollTop = scroller.scrollHeight;
      top = scroller.scrollTop;
    };
    const update = () =>
      setAway(settled && !following.current && catchingUp === null && fromEnd() > NEAR_END);
    const stop = () => {
      following.current = false;
      if (catchingUp !== null) clearTimeout(catchingUp);
      catchingUp = null;
    };

    stayHere.current = () => {
      // useTabScroll keeps the chat at the end for 1s after it opens. A keydown ends
      // that hold so new replies don’t pull the chat away from the Find match.
      scroller.dispatchEvent(new Event("keydown"));
      settle();
      stop();
      // Ignore the pending scroll event so it doesn’t restart following.
      top = scroller.scrollTop;
      update();
    };

    // Give useTabScroll up to FOLLOW_MS to restore the tab's place. If the reader
    // takes over sooner, decide from the position they see.
    const settle = () => {
      if (settled) return;
      settled = true;
      correct(true);
      following.current = fromEnd() <= NEAR_END;
      update();
    };
    const timer = setTimeout(settle, FOLLOW_MS);

    const onScroll = () => {
      const moved = scroller.scrollTop - top;
      top = scroller.scrollTop;
      if (!settled) return;
      place.hold();
      // scrollTop can be fractional even at the end. Allow 1px for rounding.
      if (moved < 0 && fromEnd() > 1) stop();
      else if (moved > 0 && fromEnd() <= NEAR_END && touch === null) following.current = true;
      update();
    };
    const onWheel = (event: WheelEvent) => {
      settle();
      // Stop before the scroll event so a fast reply can't pull the reader back.
      if (event.deltaY < 0 && !event.ctrlKey && scroller.scrollTop > 0) stop();
    };
    const onTouchStart = () => {
      settle();
      // A second tap restarts the wait without losing the intent to follow.
      const followed = following.current || catchingUp !== null;
      touch ??= { top: scroller.scrollTop, followed, at: performance.now() };
      stop();
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (touch === null || event.touches.length > 0) return;
      const still = touch.followed && scroller.scrollTop >= touch.top;
      const tapped = still && event.type === "touchend" && performance.now() - touch.at < TAP_MS;
      touch = null;
      if (tapped) {
        // Wait 200ms so a new line can't move the row before the browser clicks it.
        const liftedAt = performance.now();
        catchingUp = setTimeout(() => {
          catchingUp = null;
          // Don't scroll past a row the tap opened.
          if (openedAt < liftedAt || fromEnd() <= 1) {
            following.current = true;
            toEnd();
          }
          update();
        }, OPENED_MS);
        update();
        return;
      }
      if (fromEnd() <= (still ? NEAR_END : 1)) following.current = true;
      update();
    };
    const onClick = ({ target }: MouseEvent) => {
      const row = target instanceof Element ? target.closest("[aria-expanded]") : null;
      if (row === null) return;
      // Anchor the clicked row as it opens or closes.
      place.hold(row);
      // Closing a row clears any recent opening so the next reply update can scroll.
      openedAt = row.getAttribute("aria-expanded") === "false" ? performance.now() : -Infinity;
    };
    // Scroll events run before resize observers in the same frame, so a scroll up wins.
    const observer = new ResizeObserver(() => {
      // A hidden tab is 0 high.
      if (!settled || scroller.clientHeight === 0) return;
      // Keep an opened row in view. A tap elsewhere can coincide with the agent writing.
      if (fromEnd() > 1 && performance.now() - openedAt < OPENED_MS) following.current = false;
      const shrank = scroller.scrollHeight < height;
      height = scroller.scrollHeight;
      // Closing a row can leave us at the end without a scroll event or a visible jump button.
      if (shrank && touch === null && fromEnd() <= 1) following.current = true;
      if (following.current) toEnd();
      // If all held text folds away, anchor the replacement text.
      else if (!place.keep()) place.hold();
      update();
    });
    observer.observe(scroller);
    for (const content of scroller.children) observer.observe(content);

    const passive = { passive: true };
    scroller.addEventListener("scroll", onScroll, passive);
    scroller.addEventListener("wheel", onWheel, passive);
    scroller.addEventListener("touchstart", onTouchStart, passive);
    scroller.addEventListener("touchend", onTouchEnd, passive);
    scroller.addEventListener("touchcancel", onTouchEnd, passive);
    scroller.addEventListener("click", onClick);
    scroller.addEventListener("pointerdown", settle, passive);
    scroller.addEventListener("keydown", settle);
    return () => {
      stayHere.current = () => {};
      clearTimeout(timer);
      correct(false);
      if (catchingUp !== null) clearTimeout(catchingUp);
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      scroller.removeEventListener("click", onClick);
      scroller.removeEventListener("pointerdown", settle);
      scroller.removeEventListener("keydown", settle);
    };
  }, [ready, returning, scrollRef]);

  const jump = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    following.current = true;
    scroller.scrollTop = scroller.scrollHeight;
    setAway(false);
  }, [scrollRef]);

  /** Hold the scroll position even at the end of a growing reply until the reader scrolls down. */
  const stay = useCallback(() => stayHere.current(), []);

  const onBoxKeyDown = useCallback(
    (event: KeyboardEvent) => {
      const scroller = scrollRef.current;
      const { target } = event;
      if (!scroller || !(target instanceof HTMLTextAreaElement) || target.value !== "") return;
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.nativeEvent.isComposing) return;
      if (!["PageUp", "PageDown", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      // The empty box is outside the scroller. Tell both useTabScroll and this hook
      // that the reader took over before moving the chat.
      scroller.dispatchEvent(new Event("keydown"));
      const page = roomAboveFooter(scroller) * 0.9;
      if (event.key === "PageUp") scroller.scrollTop -= page;
      else if (event.key === "PageDown") scroller.scrollTop += page;
      else if (event.key === "Home") scroller.scrollTop = 0;
      else jump();
    },
    [jump, scrollRef],
  );

  return { away, jump, stay, onBoxKeyDown };
}
