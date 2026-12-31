import { Button, useOnScreenKeyboard, useOnScreenKeyboardHeight } from "@nido/ui";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { PHONE } from "./new-item/NewItemButton";
import { SearchRow } from "./SearchRow";
import { footerSpace } from "./use-floating-footer";
import { useMediaQuery } from "./use-media-query";
import { isMacPlatform } from "./use-show-hidden";

/** Search state and actions shared by chats, pages, code files, and PDFs. */
export type QuickSearchState = {
  open: boolean;
  state: "typing" | "matches" | "none" | "failed";
  /** Matches start at 1. Use 0 when no match is selected. */
  current: number;
  total: number;
  query: string;
  fieldRef: RefObject<HTMLInputElement | null>;
  /** Measure the floating bar to keep matches below it. On phones, the ref stays null. */
  barRef?: RefObject<HTMLDivElement | null>;
  /** Text around the current match for screen readers. */
  around?: string;
  /** Skip duplicate announcements when the viewer announces results. */
  announcesItself?: boolean;
  onQuery(text: string): void;
  step(previous: boolean): void;
  close(): void;
  retry?(): void;
};

/** Places for the bar outside the scrolling content. */
export const QuickSearchSlots = createContext<{
  /** On phones, below the title row. */
  top: HTMLElement | null;
  /** Elsewhere, over the top of the content. */
  over: HTMLElement | null;
}>({ top: null, over: null });

/** Return the slot below the title row on phones, or null on wider screens. */
export function usePhoneSearchSlot() {
  const { top } = useContext(QuickSearchSlots);
  return useMediaQuery(PHONE) ? top : null;
}

/** Chats, pages, code files, and PDFs use the same screen reader announcements. */
export const announcedCount = ({
  state,
  current,
  total,
}: Pick<QuickSearchState, "state" | "current" | "total">) =>
  ({
    typing: "",
    matches: `Match ${current} of ${total}`,
    none: "No results.",
    failed: "Search failed.",
  })[state];

/** Keep Escape working when the focused arrow is disabled or replaced by the error. */
function useKeptFocus({ state, fieldRef }: QuickSearchState) {
  const retryRef = useRef<HTMLButtonElement>(null);
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const last = focused.current;
    if (!last || (last.isConnected && !last.matches(":disabled"))) return;
    focused.current = null;
    // Leave focus alone if it moved to another control.
    const now = document.activeElement;
    if (now !== document.body && now !== last) return;
    // Prefer Try again so the keyboard stays closed.
    (retryRef.current ?? fieldRef.current)?.focus();
  }, [state, fieldRef]);
  return {
    retryRef,
    onFocus: ({ target }: { target: Element }) => {
      focused.current = target;
    },
    // A removed button may never fire onBlur.
    onBlur: () => {
      focused.current = null;
    },
  };
}

function SearchFailure({
  search,
  retryRef,
  phone,
}: {
  search: QuickSearchState;
  retryRef: RefObject<HTMLButtonElement | null>;
  phone: boolean;
}) {
  // Some browsers report a tap as a mouse click, so check pointerdown for touch.
  // Activating the button from the keyboard skips pointerdown.
  const pointerType = useRef<string | null>(null);
  return (
    <>
      <span
        aria-hidden
        className="text-destructive-text px-(--viewer-text-padding-x) text-sm whitespace-nowrap"
      >
        Search failed.
      </span>
      <Button
        ref={retryRef}
        variant={phone ? "ghost" : "outline"}
        size="sm"
        className={phone ? "h-11" : undefined}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
        }}
        onClick={() => {
          // Restore focus before Try again disappears. After a tap, keep the keyboard closed.
          const tapped = pointerType.current === "touch";
          pointerType.current = null;
          if (!tapped) search.fieldRef.current?.focus();
          search.retry?.();
        }}
      >
        Try again
      </Button>
    </>
  );
}

/**
 * On phones the bar sits below the title row and pushes the content down. On wider screens it
 * floats at the top right. Use `still` to keep it in place while `WorkspacePage` scrolls,
 * or set `floats` to false if the parent positions the bar.
 */
export function QuickSearch({
  search,
  floats = true,
  still = false,
}: {
  search: QuickSearchState;
  floats?: boolean;
  still?: boolean;
}) {
  const phoneSlot = usePhoneSearchSlot();
  const { over } = useContext(QuickSearchSlots);
  const { retryRef, onFocus, onBlur } = useKeptFocus(search);
  if (!search.open) return null;
  const phone = phoneSlot !== null;
  const { state, current, total } = search;
  const bar = (
    <div
      ref={phone ? undefined : search.barRef}
      className={floats && !phone ? "absolute end-4 top-4 max-w-[calc(100%-2rem)]" : undefined}
      // The field handles Escape itself. This covers the buttons.
      onKeyDown={(event: ReactKeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // Keep the panel maximized when Escape closes search.
        event.preventDefault();
        search.close();
      }}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <SearchRow
        fieldRef={search.fieldRef}
        query={search.query}
        count={state === "matches" ? `${current}/${total}` : state === "none" ? "0/0" : ""}
        none={state === "none"}
        canFind={state === "matches"}
        phone={phone}
        tooltipSide="bottom"
        failure={
          state === "failed" ? (
            <SearchFailure search={search} retryRef={retryRef} phone={phone} />
          ) : undefined
        }
        onQuery={search.onQuery}
        onFind={search.step}
        onClose={search.close}
      />
      {/* Keep the count available to screen readers even when the viewer announces it. */}
      <div aria-live={search.announcesItself ? undefined : "polite"} className="sr-only">
        <div>{announcedCount(search)}</div>
        {!search.around ? null : <div>“{search.around}”</div>}
      </div>
    </div>
  );
  if (phone) return createPortal(bar, phoneSlot);
  if (!floats) return bar;
  const floating = <div className="relative z-10 h-0">{bar}</div>;
  return still && over ? createPortal(floating, over) : floating;
}

/**
 * Handle F3 and Ctrl/Cmd+G within `areas`, with Shift for the previous match.
 * Only the main panel handles these shortcuts when the document body has focus.
 */
export function useFindAgainKeys(
  areas: () => readonly (Element | null | undefined)[],
  inPanel: boolean,
  findAgain: (previous: boolean) => void,
) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    if (target === document.body ? inPanel : !areas().some((area) => area?.contains(target))) {
      return;
    }
    const [primary, other] = isMacPlatform()
      ? [event.metaKey, event.ctrlKey]
      : [event.ctrlKey, event.metaKey];
    const again = event.code === "KeyG" && primary && !other && !event.altKey;
    if (event.key !== "F3" && !again) return;
    event.preventDefault();
    findAgain(event.shiftKey);
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
}

/**
 * While the floating bar is open, leave room for it above the first line of `scroller` and scroll
 * by the same amount to keep the text still.
 */
export function useRoomForBar(
  open: boolean,
  barRef: RefObject<HTMLElement | null>,
  scroller: () => HTMLElement | null,
) {
  const find = useEffectEvent(scroller);
  useLayoutEffect(() => {
    const [area, bar] = [find(), barRef.current];
    if (!open || !area || !bar) return;
    const { style } = area;
    const room = bar.getBoundingClientRect().bottom - area.getBoundingClientRect().top;
    // With reduced motion, the 1ms transition delays the padding change by one frame.
    // The text jumps if the area scrolls before the padding changes.
    style.transitionProperty = "none";
    style.paddingTop = style.scrollPaddingTop = `${room}px`;
    area.scrollTop += room;
    return () => {
      // Near the end, the browser can lower scrollTop when the padding shrinks.
      // Use the original scrollTop so we don't subtract the bar's height twice.
      const { scrollTop } = area;
      style.paddingTop = style.scrollPaddingTop = "";
      area.scrollTop = scrollTop - room;
      style.transitionProperty = "";
    };
  }, [open, barRef]);
}

/**
 * When the search field opens the keyboard, shrink only the scrolling area so the controls
 * below it stay in place. In chats, extend the gap at the end if the keyboard is taller than
 * the message box. Call `showMatch` only when the keyboard covers more content or makes the page
 * shorter. Otherwise, the chat would jump back to the match whenever the message box grows.
 */
export function useMatchAboveKeyboard(
  area: HTMLElement | null,
  fieldRef: RefObject<HTMLElement | null>,
  showMatch: () => void,
) {
  const keyboard = useOnScreenKeyboard();
  const keyboardHeight = useOnScreenKeyboardHeight();
  // The message box and page editor handle their own keyboard spacing.
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (!area) return;
    const follow = () => setSearching(document.activeElement === fieldRef.current);
    follow();
    document.addEventListener("focusin", follow);
    return () => document.removeEventListener("focusin", follow);
  }, [area, fieldRef]);
  const height = searching ? keyboardHeight : 0;
  const shrunk = useEffectEvent(showMatch);
  // The browser already shortened the scroll area. Bring the match back into view after the resize.
  const shorter = searching && keyboard && keyboardHeight === 0;
  useLayoutEffect(() => {
    if (!area || !shorter) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      shrunk();
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [area, shorter]);
  useLayoutEffect(() => {
    if (!area || height === 0) return;
    const covered = area.getBoundingClientRect().bottom - (window.innerHeight - height);
    const space = footerSpace(area);
    if (covered <= 0) return;
    const hides = covered > (space?.offsetHeight ?? 0);
    // Reduced motion would delay the new size by one frame.
    const { transitionProperty } = area.style;
    area.style.transitionProperty = "none";
    if (space) space.style.transitionProperty = "none";
    // With a floating footer, extend the space at the end instead of shrinking the scroll area.
    const property = space ? "--keyboard-cover" : "margin-bottom";
    area.style.setProperty(property, `${covered}px`);
    // The first call comes after the observers that keep the bottom line in place.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      shrunk();
    });
    if (hides) observer.observe(area);
    return () => {
      observer.disconnect();
      area.style.removeProperty(property);
      area.style.transitionProperty = transitionProperty;
      if (space) space.style.transitionProperty = "";
    };
  }, [area, height]);
}
