import {
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { Sheet, SheetContent, SheetTitle } from "../components/sheet";
import { cn } from "../cn";

/** The edge of the window a side panel sits on. */
export type SidePanelPosition = "left" | "right";

/**
 * Minimum width in CSS pixels for panels shown side by side. A side panel can grow until
 * the main panel reaches this width.
 */
export const PANEL_MIN_WIDTH = 240;

/** Each side panel's widths beside the main panel, in CSS pixels. */
export const SIDE_PANEL_WIDTH = {
  left: { min: PANEL_MIN_WIDTH, initial: 296 },
  right: { min: PANEL_MIN_WIDTH, initial: 384 },
} as const satisfies Record<SidePanelPosition, { min: number; initial: number }>;

// How far each arrow key moves the panel's edge.
const KEY_STEP = 16;

/** `width` kept at the side panel's smallest width or more, in whole pixels. */
export function sidePanelWidth(position: SidePanelPosition, width: number): number {
  return Math.round(Math.max(SIDE_PANEL_WIDTH[position].min, width));
}

/**
 * What changes with the panel's edge: its name, its border, its top row's bottom border, and the
 * overlay's width. The left panel's top row lines up with the main panel's, so its border is unseen.
 */
const POSITIONS = {
  left: {
    name: "Left panel",
    border: "border-r-(length:--panel-edge-width)",
    rowBorder: "border-transparent",
    edge: "-right-1.5",
    // Moving the edge to the right widens the panel.
    widens: 1,
    overlay: "w-[min(85vw,368px)] border-r-0",
  },
  right: {
    name: "Right panel",
    border: "border-l-(length:--panel-edge-width)",
    rowBorder: "border-divider",
    edge: "-left-1.5",
    widens: -1,
    overlay: "max-sm:border-l-0",
  },
} as const;

/** Touch handlers, such as a swipe that closes the panel where it opens over the page. */
type TouchHandlers = Pick<
  HTMLAttributes<HTMLElement>,
  "onTouchStart" | "onTouchMove" | "onTouchEnd" | "onTouchCancel"
>;

/**
 * The top row's own class names and data attributes. `data-maximize-row` marks a row Maximize
 * slides away: the bar then runs up to the panel's top.
 */
export type SidePanelTopRowProps = { className?: string } & {
  [data: `data-${string}`]: string | boolean | undefined;
};

export type SidePanelProps = {
  /** The edge it sits on, resizes from and slides in from. */
  position: SidePanelPosition;
  open: boolean;
  onClose(): void;
  /** Beside the main panel, at `width`; otherwise it slides in over the page from its edge. */
  beside: boolean;
  width: number;
  onWidthChange(width: number): void;
  /** Kept out of sight beside the main panel, as while another panel is maximized. */
  hidden?: boolean;
  /**
   * Beside the main panel, filling the window in its place: it has no resize edge, and its top row
   * has no `toggle`, as bringing the other panels back is Restore's job.
   */
  maximized?: boolean;
  /**
   * The shown view's header and its buttons, ending with Maximize, in the panel's top row, beside
   * the activity bar. The row is one line, the header filling it.
   */
  header?: ReactNode;
  /**
   * The button that closes the panel, given `close`, at the top of the activity bar, in the panel's
   * outer corner, level with the top row. Without a bar, it's at the top row's outer end. Beside
   * the main panel, `close` gives focus to `returnFocus` when it had been in the panel.
   */
  toggle?(close: () => void): ReactNode;
  topRow?: SidePanelTopRowProps;
  /** The panel's activity bar, at its outer edge from top to bottom, under `toggle`. */
  bar?: ReactNode;
  /**
   * The activity bar and open button to keep at the window edge when the panel closes. An overlay
   * covers these controls with its own. Omit `closed` to hide the panel entirely when it closes.
   */
  closed?: { toggle: ReactNode; bar: ReactNode };
  children: ReactNode;
  /** Its colors and border color, where they differ from the page's. */
  className?: string;
  /** Over the page, on the panel and the dimmed page. */
  touchHandlers?: TouchHandlers;
  /** Over the page, the panel itself takes focus when it opens, not its first button. */
  focusPanelOnOpen?: boolean;
  /**
   * The button that opens it. Over the page, focus goes back to it when the panel closes, even
   * where a click doesn't focus it, as in Safari. Without one, focus goes back to whatever had it,
   * unless a tab outside the panel took it as the panel closed. Either way, a text field outside
   * the panel that took focus meanwhile, such as a new page's title, keeps it.
   */
  opener?: RefObject<HTMLElement | null>;
  /**
   * Takes focus when the panel closes with focus in it and nothing else should get it: beside the
   * main panel, unless focus is on the bar that stays (`closed`); over the page, once what had
   * focus before it is gone, such as a menu's item.
   */
  returnFocus?(): void;
  /**
   * Called as a drag or a key press on its edge starts, with the width it's drawn at: gives back
   * the most it may take then, so it never pushes into the room the main panel keeps. Without it,
   * the room beside it less one panel's smallest width (`PANEL_MIN_WIDTH`).
   */
  onResizeStart?(drawn: number): number;
};

/**
 * A panel at the left or right edge of the window, beside the main panel. Beside it, its inner
 * edge drags to resize it, or takes the arrow keys, Home and End once focused, and the browser
 * remembers the chosen width. The side panel shrinks when the main panel needs room.
 * Both keep at least `PANEL_MIN_WIDTH` pixels. A maximized panel fills the window. Over the page, on narrow screens, it slides in from its own edge as a dialog,
 * fills the screen on a phone, and closes with Escape or a tap on the dimmed page too. Its top row
 * holds the shown view's header; its activity bar runs down its outer edge beside the view, with its
 * toggle at the top. Screen readers call it "Left panel" or "Right panel" either way.
 * Pass `closed` to keep the activity bar and its toggle visible when the panel closes.
 */
export function SidePanel({
  position,
  open,
  onClose,
  beside,
  width,
  onWidthChange,
  hidden = false,
  maximized = false,
  header,
  toggle,
  topRow,
  bar,
  closed,
  children,
  className,
  touchHandlers,
  focusPanelOnOpen = false,
  opener,
  returnFocus,
  onResizeStart,
}: SidePanelProps) {
  const { name, border, rowBorder, overlay } = POSITIONS[position];
  const panelRef = useRef<HTMLElement>(null);
  // While its edge is dragged, the panel draws its own width, and reports the last one on release.
  const [dragged, setDragged] = useState<number | null>(null);
  // What had focus when the panel opened over the page, to go back to when it closes.
  const focusedBefore = useRef<Element | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const close = () => {
    const focused = document.activeElement;
    // Leave focus on the toggle or icon if it stays visible when the panel closes.
    const stays = closed !== undefined && barRef.current?.contains(focused) === true;
    const focusIn = !stays && panelRef.current?.contains(focused) === true;
    onClose();
    if (focusIn) returnFocus?.();
  };
  const shownToggle = maximized ? null : toggle?.(beside ? close : onClose);
  // The toggle goes at the top of the bar where there is one, otherwise in the top row.
  const rowToggle = bar === undefined ? shownToggle : null;
  const rowSlidesAway = maximized && topRow?.["data-maximize-row"] === true;
  const columnOf = (toggleAbove: ReactNode, barBelow: ReactNode) => (
    // The cell above the bar stays while the toggle doesn't show, so the bar never moves.
    <div ref={barRef} className="grid shrink-0 grid-rows-[auto_minmax(0,1fr)]">
      {/* Set in from the outer edge as the main panel's opener is, so it lands where that was. */}
      <div
        className={cn(
          // The top row's bottom border, unseen, so the toggle sits level with the row's buttons.
          "border-divider flex h-(--panel-header-height) items-center border-b-(length:--panel-edge-width) border-b-transparent",
          position === "left"
            ? "justify-start border-r-(length:--activity-bar-edge-width) pl-(--bar-padding-x)"
            : "justify-end border-l-(length:--activity-bar-edge-width) pr-(--bar-padding-x)",
        )}
      >
        {toggleAbove}
      </div>
      {barBelow}
    </div>
  );
  const barColumn = bar === undefined ? null : rowSlidesAway ? bar : columnOf(shownToggle, bar);
  const contents = (
    <div className="flex min-h-0 flex-1">
      {position === "left" ? barColumn : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {header === undefined && rowToggle == null ? null : (
          <div
            {...topRow}
            className={cn(
              "flex h-(--panel-header-height) shrink-0 items-center gap-(--bar-gap) border-b-(length:--panel-edge-width) px-(--bar-padding-x)",
              rowBorder,
              topRow?.className,
            )}
          >
            {position === "left" ? rowToggle : null}
            <div className="flex min-w-0 flex-1 items-center gap-(--bar-gap)">{header}</div>
            {position === "right" ? rowToggle : null}
          </div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
      {position === "right" ? barColumn : null}
    </div>
  );

  // Reuse the same element and bar position beside the page so the toggle and icons keep focus.
  // Remove the panel landmark while the panel is closed.
  const closedBar = closed && (
    <aside
      ref={beside ? panelRef : undefined}
      role="none"
      hidden={hidden}
      data-panel-bar={position}
      className={cn("bg-canvas border-divider relative flex h-full shrink-0 flex-col", className)}
    >
      {null}
      <div className="flex min-h-0 flex-1">
        {position === "left" ? columnOf(closed.toggle, closed.bar) : null}
        {null}
        {position === "right" ? columnOf(closed.toggle, closed.bar) : null}
      </div>
    </aside>
  );

  if (!beside) {
    const sheet = (
      <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
        <SheetContent
          side={position}
          showCloseButton={false}
          aria-describedby={undefined}
          // On a phone, the panel fills the screen.
          className={cn("bg-canvas gap-0 max-sm:w-full max-sm:max-w-none", overlay, className)}
          overlayProps={touchHandlers}
          {...touchHandlers}
          ref={sheetRef}
          onOpenAutoFocus={(event) => {
            focusedBefore.current = document.activeElement;
            if (!focusPanelOnOpen) return;
            // The panel itself takes focus, not its first button, whose tooltip would show.
            event.preventDefault();
            sheetRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const now = document.activeElement;
            const outside =
              now instanceof HTMLElement && now.isConnected && !sheetRef.current?.contains(now);
            // A text field the panel opened has taken focus since, such as a new page's title: it
            // keeps it.
            const field =
              now instanceof HTMLInputElement ||
              now instanceof HTMLTextAreaElement ||
              (now instanceof HTMLElement && now.isContentEditable);
            if (outside && field) return;
            if (opener) {
              opener.current?.focus();
              return;
            }
            // A tab outside the panel took focus as it closed, such as one moved out of it.
            if (outside && now.getAttribute("role") === "tab") return;
            const before = focusedBefore.current;
            if (before instanceof HTMLElement && before.isConnected && before !== document.body) {
              before.focus();
            } else returnFocus?.();
          }}
        >
          <SheetTitle className="sr-only">{name}</SheetTitle>
          {contents}
        </SheetContent>
      </Sheet>
    );
    return (
      <>
        {closedBar}
        {sheet}
      </>
    );
  }
  if (!open) return closedBar ?? null;
  return (
    <aside
      ref={panelRef}
      aria-label={name}
      hidden={hidden}
      // Never so wide that the main panel can't show anything, even after the window narrows: it
      // gives way, down to its smallest width, to the room the main panel keeps.
      data-panel={position}
      style={
        maximized
          ? undefined
          : { width: dragged ?? width, minWidth: SIDE_PANEL_WIDTH[position].min }
      }
      className={cn(
        "bg-canvas border-divider relative flex h-full flex-col",
        maximized ? "min-w-0 flex-1" : border,
        className,
      )}
    >
      {maximized ? null : (
        <ResizeEdge
          position={position}
          width={dragged ?? width}
          onDrag={setDragged}
          onWidthChange={onWidthChange}
          onResizeStart={onResizeStart}
        />
      )}
      {contents}
    </aside>
  );
}

/**
 * The panel's inner edge, toward the main panel: a separator that resizes it with keys, or by
 * dragging. A drag passes each width to `onDrag`, so only the panel draws again, then the last one
 * to `onWidthChange`.
 */
function ResizeEdge({
  position,
  width,
  onDrag,
  onWidthChange,
  onResizeStart,
}: {
  position: SidePanelPosition;
  width: number;
  onDrag(width: number | null): void;
  onWidthChange(width: number): void;
  onResizeStart?(drawn: number): number;
}) {
  const { name, edge: place, widens } = POSITIONS[position];
  const { min } = SIDE_PANEL_WIDTH[position];
  // Report the available width to screen readers once a drag or key press measures it.
  const [largest, setLargest] = useState<number | undefined>(undefined);
  // Keys pressed faster than the page draws each step still add up.
  const latest = useRef(width);
  latest.current = width;
  /**
   * Where a drag or a key press starts from, and the most the panel may take. While the main panel
   * needs the room, the panel is drawn narrower than its own width, so it starts from what's drawn
   * and the edge doesn't jump.
   */
  const begin = (edge: HTMLElement) => {
    const box = edge.parentElement?.getBoundingClientRect().width;
    const drawn = box === undefined ? latest.current : sidePanelWidth(position, box);
    const room = edge.parentElement?.parentElement?.clientWidth;
    const most = onResizeStart?.(drawn) ?? (room === undefined ? drawn : room - PANEL_MIN_WIDTH);
    // Squeezed only while the main panel has no room to spare: otherwise what's drawn can still be
    // catching up with the last key press.
    const squeezed = most <= drawn + 1 && width > drawn + 1;
    const largestNow = Math.max(min, Math.round(most));
    setLargest(largestNow);
    return { from: squeezed ? drawn : latest.current, most: largestNow };
  };
  const fit = (to: number, most: number) => Math.min(most, sidePanelWidth(position, to));
  // Ends a drag still going when the edge goes, such as on Maximize, so its listeners go too.
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`${name} width`}
      aria-valuemin={min}
      aria-valuemax={largest}
      aria-valuenow={width}
      tabIndex={0}
      className={cn(
        "group absolute inset-y-0 z-10 w-3 cursor-col-resize touch-none outline-none",
        place,
        "before:absolute before:inset-y-0 before:left-1/2 before:w-0.5 before:-translate-x-1/2",
        "hover:before:bg-ring focus-visible:before:bg-ring data-[dragging]:before:bg-ring",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Keeps the drag from selecting text on the way.
        event.preventDefault();
        const target = event.currentTarget;
        // Captured, the pointer keeps reaching the page over a frame, such as an HTML preview's.
        // Only a real pointer can be captured; a test's made-up one goes through the window.
        if (event.isTrusted) target.setPointerCapture(event.pointerId);
        target.dataset.dragging = "";
        const { from: start, most } = begin(target);
        const from = { x: event.clientX, width: start };
        // The width the drag ends at, its own: a render on the way, such as the other panel's
        // saved width, sets `latest` back.
        let last = start;
        latest.current = start;
        const move = (moved: PointerEvent) => {
          last = fit(from.width + widens * (moved.clientX - from.x), most);
          latest.current = last;
          onDrag(last);
        };
        const end = () => {
          endDrag.current = null;
          delete target.dataset.dragging;
          // Against its own width, not where the drag started: squeezed, a click or a drag back to
          // its start saves the width it's drawn at, as the other panel's was.
          if (last !== width) onWidthChange(last);
          onDrag(null);
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", end);
          window.removeEventListener("pointercancel", end);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", end);
        window.addEventListener("pointercancel", end);
        endDrag.current = end;
      }}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -widens, ArrowRight: widens, Home: -Infinity, End: Infinity }[
          event.key
        ];
        if (step === undefined) return;
        event.preventDefault();
        const { from, most } = begin(event.currentTarget);
        const to = Number.isFinite(step) ? from + step * KEY_STEP : step > 0 ? most : min;
        latest.current = fit(to, most);
        onWidthChange(latest.current);
      }}
    />
  );
}
