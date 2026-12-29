import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
  useOnScreenKeyboardHeight,
} from "@nido/ui";
import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { SearchField, SearchRow } from "../nido/SearchRow";
import type { useFindInChat } from "./use-find-in-chat";

type Find = ReturnType<typeof useFindInChat>;

/** Handle Escape on buttons. The search field handles it separately. */
const closesOnEscape = (find: Find) => (event: KeyboardEvent) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  // Close Find without leaving Maximize.
  event.preventDefault();
  find.close();
};

const showsNote = ({ state }: Find) => state === "none" || state === "failed";

/** Keep focus in Find so Escape still works when the focused arrow disappears. */
function useNoteFocus(find: Find) {
  const retryRef = useRef<HTMLButtonElement>(null);
  const focused = useRef<Element | null>(null);
  const { fieldRef } = find;
  const note = showsNote(find);
  useLayoutEffect(() => {
    // Restore focus only if removing the button left focus on the page body.
    if (!note || !focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement !== document.body) return;
    // Focus Try again first to avoid opening the on-screen keyboard.
    (retryRef.current ?? fieldRef.current)?.focus();
  }, [note, fieldRef]);
  return {
    retryRef,
    onFocus: (event: FocusEvent) => {
      focused.current = event.target;
    },
    // Removing the focused button can skip onBlur.
    onBlur: () => {
      focused.current = null;
    },
  };
}

/** Replace the count and arrows when nothing matches or the search fails. */
function FindNote({
  find,
  retryRef,
  className,
}: {
  find: Find;
  retryRef: RefObject<HTMLButtonElement | null>;
  className?: string;
}) {
  // Use pointerdown to detect taps because WebKit reports them as mouse clicks.
  // Keyboard activation fires click without pointerdown.
  const pointerType = useRef<string | null>(null);
  if (find.state === "none") {
    return (
      <span className="text-muted-foreground px-(--viewer-text-padding-x) text-sm whitespace-nowrap">
        No results.
      </span>
    );
  }
  return (
    <>
      <span className="text-destructive-text px-(--viewer-text-padding-x) text-sm whitespace-nowrap">
        Search failed.
      </span>
      <Button
        ref={retryRef}
        variant="outline"
        size="sm"
        className={className}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
        }}
        onClick={() => {
          // Return keyboard focus to the field before the button disappears.
          // Skip this on taps to avoid opening the on-screen keyboard.
          const tapped = pointerType.current === "touch";
          pointerType.current = null;
          if (!tapped) find.fieldRef.current?.focus();
          find.retry();
        }}
      >
        Try again
      </Button>
    </>
  );
}

/** Screen readers announce the search status and any text around the current match. */
function FindAnnouncement({ find }: { find: Find }) {
  const words = {
    typing: "",
    matches: `Match ${find.count}`,
    none: "No results.",
    failed: "Search failed.",
  };
  return (
    <div aria-live="polite" className="sr-only">
      <div>{words[find.state]}</div>
      {find.around === "" ? null : <div>“{find.around}”</div>}
    </div>
  );
}

/** Show the code file search row in the upper right corner of the chat. */
export function ChatFindBar({ find }: { find: Find }) {
  const { retryRef, onFocus, onBlur } = useNoteFocus(find);
  if (!find.open) return null;
  return (
    <div className="relative z-10 h-0">
      <div
        ref={find.barRef}
        className="absolute end-4 top-4 max-w-[calc(100%-2rem)]"
        onKeyDown={closesOnEscape(find)}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <SearchRow
          fieldRef={find.fieldRef}
          query={find.query}
          count={find.count}
          canFind={find.canFind}
          tooltipSide="bottom"
          className="relative"
          end={showsNote(find) ? <FindNote find={find} retryRef={retryRef} /> : undefined}
          onQuery={find.onQuery}
          onFind={find.step}
          onClose={find.close}
        />
        <FindAnnouncement find={find} />
      </div>
    </div>
  );
}

/** On phones, the search field and close button replace the chat title row. */
export function ChatFindField({ find }: { find: Find }) {
  return (
    <div
      role="search"
      className="flex shrink-0 items-center gap-1 py-1 ps-4 pe-1"
      onKeyDown={closesOnEscape(find)}
    >
      <div className="relative min-w-0 flex-1">
        <UiIcon
          icon="ui.search"
          size={18}
          className="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2"
        />
        <SearchField
          fieldRef={find.fieldRef}
          query={find.query}
          className="h-11 w-full ps-10 text-base"
          onQuery={find.onQuery}
          onFind={find.step}
          onClose={find.close}
        />
      </div>
      <Button
        variant="ghost"
        size="icon-control"
        className="size-11"
        aria-label="Close search"
        onClick={find.close}
      >
        <UiIcon icon="ui.find.close" size={20} />
      </Button>
      <FindAnnouncement find={find} />
    </div>
  );
}

/** On phones, the match count and arrows replace the message box and stay above the keyboard. */
export function ChatFindSteps({ find }: { find: Find }) {
  const { retryRef, onFocus, onBlur } = useNoteFocus(find);
  const keyboardHeight = useOnScreenKeyboardHeight();
  return (
    <div
      role="group"
      aria-label="Matches"
      className="flex min-h-11 items-center justify-between"
      // The margin shrinks the chat area so the current match stays above the keyboard.
      style={keyboardHeight > 0 ? { marginBottom: keyboardHeight } : undefined}
      onKeyDown={closesOnEscape(find)}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {showsNote(find) ? (
        <FindNote find={find} retryRef={retryRef} className="h-11" />
      ) : (
        <>
          <span className="text-muted-foreground px-(--viewer-text-padding-x) text-sm tabular-nums">
            {find.count}
          </span>
          <div className="flex">
            {[true, false].map((previous) => (
              <Button
                key={String(previous)}
                variant="ghost"
                size="icon-control"
                className="size-11"
                aria-label={previous ? "Find previous" : "Find next"}
                disabled={!find.canFind}
                onClick={() => find.step(previous)}
              >
                <UiIcon icon={previous ? "ui.find.previous" : "ui.find.next"} size={20} />
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** On phones, the chat bar offers Find in a menu, as code files do, without a shortcut key. */
export function ChatMenu({ onFind }: { onFind(): void }) {
  const finding = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={button} variant="ghost" size="icon-sm" aria-label="More actions">
          <UiIcon icon="ui.action.more" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          // Focus the search field as the menu closes so the menu won't take focus back.
          // The tap can still open the phone keyboard at this point.
          if (!finding.current) return;
          finding.current = false;
          event.preventDefault();
          // Return focus to the element that had it before Find opened.
          button.current?.focus({ preventScroll: true });
          onFind();
        }}
      >
        <DropdownMenuItem onSelect={() => (finding.current = true)}>
          <UiIcon icon="ui.search" />
          Find
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
