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
import { turnOfSent } from "./sent-messages";
import { boxInChat, createFreeSpace, createGlide, restingPlace } from "./sent-place";

const NEAR_END = 24;
const OPENED_MS = 200;
// Only taps shorter than 500ms can resume following beyond the 24px margin.
const TAP_MS = 500;
// A waiting message can leave the queue just before its turn's first row arrives.
const GONE_MS = 500;

/** A message sent from this window, from Send until the reply no longer needs its free space. */
type Sent = {
  key: string;
  /** Its waiting bubble, then its row. */
  element: Element | null;
  /** Once at rest, how far the top of the view is below the message's top. */
  offset: number | null;
  /** The scroll position it rests at, kept for when its element is missing. */
  place: number;
};

/**
 * Follow the reply until the reader scrolls up, then hold their place as rows resize.
 * Show the jump button only beyond 24px from the end. Scrolling back within 24px
 * resumes following.
 * With `toTop`, a message sent from this window rests near the top, with free space for its reply.
 * The view holds still there until the reader scrolls or, with `follows`, until the reply reaches
 * the message box. A message queued behind another reply shows at the end, and moves up when its own
 * turn starts. With neither, a sent message shows above the box and the view then holds still.
 * `first` is the message that started this chat.
 */
export function useFollowReply(
  scrollRef: RefObject<HTMLElement | null>,
  {
    ready,
    returning,
    toTop = true,
    follows = true,
    working = false,
    first = null,
  }: {
    ready: boolean;
    returning: boolean;
    toTop?: boolean;
    follows?: boolean;
    working?: boolean;
    first?: string | null;
  },
) {
  const [away, setAway] = useState(false);
  const following = useRef(!returning);
  const stayHere = useRef(() => {});
  const release = useRef(() => {});
  const showMessage = useRef((_key: string | null, _atOnce?: boolean) => {});
  const followsChanged = useRef(() => {});
  const latest = useRef({ toTop, follows, working });
  useEffect(() => {
    latest.current = { toTop, follows, working };
  }, [toTop, follows, working]);
  useEffect(() => {
    if (!follows) following.current = false;
    followsChanged.current();
  }, [follows]);
  const follow = useCallback(() => {
    following.current = latest.current.follows;
  }, []);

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
    const space = createFreeSpace(scroller);
    const glide = createGlide(scroller);
    /** Sent, but not at rest yet. */
    let next: Sent | null = null;
    /** At rest, or the reader scrolled away from it while its reply still needs free space. */
    let rested: Sent | null = null;
    /** The view holds still with `rested` in its place. */
    let pinned = false;
    let wanted = false;
    let rowsEnd = space.rowsEnd();
    let gone: ReturnType<typeof setTimeout> | null = null;
    const fromEnd = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const toEnd = () => {
      scroller.scrollTop = scroller.scrollHeight;
      top = scroller.scrollTop;
    };
    const update = () => {
      const moving = catchingUp !== null || glide.running();
      setAway(settled && !following.current && !moving && fromEnd() > NEAR_END);
    };
    const stop = () => {
      following.current = false;
      wanted = false;
      if (catchingUp !== null) clearTimeout(catchingUp);
      catchingUp = null;
    };

    /** The reader took over. */
    const unpin = () => {
      pinned = false;
      if (!glide.running()) return;
      glide.cancel();
      if (rested === null) space.clear();
      top = scroller.scrollTop;
    };
    release.current = unpin;
    const glideTo = (to: () => number, atOnce = false, done = () => {}) => {
      glide.start(to, {
        atOnce,
        done: () => {
          done();
          top = scroller.scrollTop;
          place.hold();
          update();
        },
      });
      update();
    };
    const restingTop = ({ element, offset, place: last }: Sent) =>
      element?.isConnected && offset !== null
        ? Math.max(0, Math.round(boxInChat(scroller, element).top + offset))
        : last;
    const rest = (sent: Sent, element: Element) => {
      sent.element = element;
      sent.place = restingPlace(scroller, element, latest.current);
      sent.offset = sent.place - boxInChat(scroller, element).top;
    };
    const elementOf = (key: string) => {
      const turnId = turnOfSent(key);
      const row = turnId && scroller.querySelector(`[data-row-id="${turnId}:0"]`);
      return row || scroller.querySelector(`[data-waiting-key="${key}"]`);
    };
    const forgetIfGone = () => {
      gone ??= setTimeout(() => {
        gone = null;
        if (next?.element && !next.element.isConnected && !elementOf(next.key)) next = null;
        if (!rested || rested.element?.isConnected || elementOf(rested.key)) return;
        // Undo send took the message back. Close the space it left.
        [rested, pinned] = [null, false];
        if (fromEnd() >= space.size()) {
          space.clear();
          return;
        }
        follow();
        const end = () => scroller.scrollHeight - space.size() - scroller.clientHeight;
        glideTo(() => Math.max(0, end()), false, space.clear);
      }, GONE_MS);
    };
    /** Moves the chat once the message sent last is in it. */
    const meet = (atOnce = false) => {
      if (next === null || next.element?.isConnected) return;
      const element = elementOf(next.key);
      if (element === null) {
        if (next.element !== null) forgetIfGone();
        return;
      }
      const isNew = next.element === null;
      next.element = element;
      if (!wanted && !following.current) {
        next = null;
        return;
      }
      if (!latest.current.toTop) {
        const to = restingPlace(scroller, element, latest.current);
        next = null;
        stop();
        glideTo(() => to, atOnce);
        return;
      }
      if (latest.current.working && !element.hasAttribute("data-row-id")) {
        if (!isNew) return;
        pinned = false;
        follow();
        glideTo(() => scroller.scrollHeight - scroller.clientHeight, atOnce);
        return;
      }
      stop();
      const sent = next;
      [rested, next, pinned] = [sent, null, true];
      rest(sent, element);
      space.reach(sent.place);
      glideTo(
        () => restingTop(sent),
        atOnce,
        () => {
          keepSpace();
          followOn();
          if (following.current) toEnd();
        },
      );
    };
    /** Keeps the free space right as the reply grows, folds, or replaces the waiting bubble. */
    const keepSpace = () => {
      if (rested === null) return;
      if (!rested.element?.isConnected) {
        const element = elementOf(rested.key);
        if (element) rest(rested, element);
        else forgetIfGone();
      }
      rested.place = restingTop(rested);
      space.reach(rested.place);
      if (following.current && space.size() === 0) rested = null;
    };
    /** Once the reply has used up the free space, following takes over from holding still. */
    const followOn = () => {
      if (!pinned || touch !== null || space.size() > 0 || !latest.current.follows) return;
      pinned = false;
      // Don't scroll past a row the reader just opened.
      if (performance.now() - openedAt < OPENED_MS) return;
      follow();
      rested = null;
    };
    /** The reader came to the end. With free space left, that's where the message rests. */
    const arrive = () => {
      if (space.size() === 0) follow();
      else if (rested !== null && fromEnd() <= 1) pinned = true;
    };
    // Turning `follows` on moves nothing by itself: the observer follows from the next new text.
    followsChanged.current = () => {
      if (!settled || glide.running()) return;
      if (!pinned && touch === null && fromEnd() <= NEAR_END) arrive();
      update();
    };
    showMessage.current = (key, atOnce) => {
      // With only `follows`, a chat at its end shows the message, and elsewhere the reader stays.
      if (!latest.current.toTop && latest.current.follows) return;
      if (key === null) {
        next = null;
        return;
      }
      if (next?.key !== key && rested?.key !== key) {
        // Sending ends useTabScroll's hold, as a key press would.
        scroller.dispatchEvent(new Event("keydown"));
        next = { key, element: null, offset: null, place: 0 };
        wanted = true;
      }
      meet(atOnce);
    };

    stayHere.current = () => {
      // useTabScroll keeps the chat at the end for 1s after it opens. A keydown ends
      // that hold so new replies don’t pull the chat away from the Find match.
      scroller.dispatchEvent(new Event("keydown"));
      settle();
      unpin();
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
      if (fromEnd() <= NEAR_END) follow();
      else following.current = false;
      update();
    };
    const takeOver = () => {
      settle();
      // A click or a key alone doesn't move the chat, so it only ends a movement under way.
      if (glide.running()) unpin();
    };
    const timer = setTimeout(settle, FOLLOW_MS);

    const onScroll = () => {
      const moved = scroller.scrollTop - top;
      top = scroller.scrollTop;
      if (!settled || glide.running()) return;
      if (pinned && rested !== null) {
        // The find bar moves the chat too, and keeps the message where it is.
        if (Math.abs(top - restingTop(rested)) <= 1) return update();
        // A reply that folds can cut off the scroll position before the observer adds free space.
        if (moved < 0 && fromEnd() <= 1 && touch === null) {
          keepSpace();
          scroller.scrollTop = rested.place;
          top = scroller.scrollTop;
          return update();
        }
        pinned = false;
      }
      place.hold();
      // scrollTop can be fractional even at the end. Allow 1px for rounding.
      if (moved < 0 && fromEnd() > 1) stop();
      else if (moved > 0 && fromEnd() <= NEAR_END && touch === null) arrive();
      update();
    };
    const onWheel = (event: WheelEvent) => {
      takeOver();
      // Stop before the scroll event so a fast reply can't pull the reader back.
      if (event.deltaY < 0 && !event.ctrlKey && scroller.scrollTop > 0) {
        unpin();
        stop();
      }
    };
    const onTouchStart = () => {
      takeOver();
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
            follow();
            toEnd();
          }
          update();
        }, OPENED_MS);
        update();
        return;
      }
      if (!pinned && fromEnd() <= (still ? NEAR_END : 1)) arrive();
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
      meet();
      keepSpace();
      // Keep an opened row in view. A tap elsewhere can coincide with the agent writing.
      if (fromEnd() > 1 && performance.now() - openedAt < OPENED_MS) following.current = false;
      const shrank = scroller.scrollHeight < height;
      height = scroller.scrollHeight;
      // Closing a row can leave us at the end without a scroll event or a visible jump button.
      if (shrank && touch === null && !pinned && fromEnd() <= 1) arrive();
      if (glide.running()) return update();
      // The phone keyboard and the window also use up free space, but don't move the chat.
      const end = space.rowsEnd();
      if (end > rowsEnd) followOn();
      rowsEnd = end;
      if (pinned && rested !== null) {
        if (touch === null) scroller.scrollTop = rested.place;
        top = scroller.scrollTop;
      } else if (following.current) toEnd();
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
    scroller.addEventListener("pointerdown", takeOver, passive);
    scroller.addEventListener("keydown", takeOver);
    if (first !== null) showMessage.current(first, true);
    return () => {
      stayHere.current = release.current = showMessage.current = () => {};
      followsChanged.current = () => {};
      glide.cancel();
      space.clear();
      if (gone !== null) clearTimeout(gone);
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
      scroller.removeEventListener("pointerdown", takeOver);
      scroller.removeEventListener("keydown", takeOver);
    };
  }, [ready, returning, scrollRef, first, follow]);

  const jump = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    // Ends useTabScroll's hold, which would bring a chat that just opened back to its saved place.
    scroller.dispatchEvent(new Event("keydown"));
    release.current();
    follow();
    scroller.scrollTop = scroller.scrollHeight;
    setAway(false);
  }, [follow, scrollRef]);

  /** Hold the scroll position even at the end of a growing reply until the reader scrolls down. */
  const stay = useCallback(() => stayHere.current(), []);

  /**
   * Call this when this window sends a message, and again once the server answers: the row can come
   * before the answer that names its turn. Pass null if the message wasn't sent.
   */
  const showSent = useCallback((key: string | null) => showMessage.current(key), []);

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

  return { away, jump, stay, showSent, onBoxKeyDown };
}
