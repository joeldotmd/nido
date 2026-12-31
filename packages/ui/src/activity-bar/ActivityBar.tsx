import type { IconRoleId } from "@nido/core/icon-roles";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/tooltip";
import { UiIcon } from "../icons/UiIcon";
import { moved, useHoldToMove } from "./use-hold-to-move";

/**
 * The label names the button for tooltips and screen readers. Use `wrap` to add a menu
 * that opens on right-click or touch and hold. Close it when `held` becomes true.
 */
export type ActivityBarContext<Id extends string> = {
  id: Id;
  label: string;
  icon: IconRoleId;
  wrap?(button: ReactElement, held: boolean): ReactElement;
};

/**
 * A tab the panel holds. Its tooltip and screen readers give `label`; `wrap` puts the button in,
 * say, the tab's right-click menu.
 */
export type ActivityBarTab = {
  id: string;
  label: string;
  icon: ReactNode;
  wrap?(button: ReactElement): ReactElement;
};

/** A button at the bottom of the bar that does something rather than switch the list, like Settings. */
export type ActivityBarAction = { id: string; label: string; icon: IconRoleId; onClick(): void };

type ActivityBarProps<Id extends string> = {
  /**
   * The panel edge it sits on. Its border faces the panel's content, and its tooltips open toward
   * it.
   */
  position?: "left" | "right";
  contexts: readonly ActivityBarContext<Id>[];
  /** Fixed below the other contexts, separated by a divider. */
  last?: ActivityBarContext<Id>;
  /** The context whose list shows. */
  current: NoInfer<Id> | null;
  /** Runs when a context is chosen, the current one included. */
  onChoose(id: NoInfer<Id>): void;
  /** The ID of the list the contexts switch. */
  controls?: string;
  /**
   * Runs with every context's ID in the new order, top to bottom, when one is moved. Without it,
   * the order is fixed.
   */
  onReorder?(order: Id[]): void;
  /** Buttons kept at the bottom of the bar, below the contexts, outside their tab list. */
  actions?: readonly ActivityBarAction[];
  tabs?: readonly ActivityBarTab[];
  /** The held tab shown, in place of `current`'s list. */
  currentTab?: string | null;
  /** Runs when a held tab is chosen. */
  onChooseTab?(id: string): void;
  className?: string;
};

/**
 * A vertical tab list on a side panel's outer edge. Tab reaches the current context; the arrow
 * keys, Home and End move between contexts, and Enter or Space chooses one. Actions stay at the
 * bottom, out of the scroll, each its own Tab stop. With `onReorder`, a context moves by press and
 * hold followed by a drag, or with Alt+Up and Alt+Down. Screen readers announce the new
 * position. Touch and hold to open a menu. Dragging closes it and moves the icon.
 */
export function ActivityBar<Id extends string>({
  position = "left",
  contexts,
  last,
  current,
  onChoose,
  controls,
  onReorder,
  actions = [],
  tabs = [],
  currentTab = null,
  onChooseTab,
  className,
}: ActivityBarProps<Id>) {
  const buttons = useRef(new Map<Id, HTMLButtonElement>());
  // Arrow keys move focus without choosing. The focused button is the Tab stop while focus is in
  // the bar; otherwise Tab reaches the one shown.
  const [focused, setFocused] = useState<string | null>(null);
  const stops: string[] = [...contexts, ...(last ? [last] : []), ...tabs].map(({ id }) => id);
  const tabStop =
    [focused, currentTab, current].find((id) => id !== null && stops.includes(id)) ?? stops[0];
  // A name shows on hover or keyboard focus, not when a panel opening puts focus on the bar.
  const [named, setNamed] = useState<string | null>(null);
  const showName = (id: string, button: HTMLElement | null | undefined, open: boolean) =>
    setNamed((shown) => {
      if (!open) return shown === id ? null : shown;
      return button?.matches(":hover, :focus-visible") ? id : shown;
    });
  const actionButtons = useRef(new Map<string, HTMLButtonElement>());

  const tooltipSide = position === "left" ? "right" : "left";
  const ids = contexts.map((context) => context.id);
  const hold = useHoldToMove<Id>({
    ids,
    buttons,
    onMove: onReorder && ((order, id) => reorder(order, order.indexOf(id))),
    onHold: () => setNamed(null),
    menuOnTouch: contexts.some((context) => context.wrap),
  });
  // What screen readers hear after a move.
  const [status, setStatus] = useState("");
  const hint = useId();
  // The context moved with the keys keeps focus once the bar draws the new order.
  const keepFocus = useRef<Id | null>(null);
  const order = ids.join("\n");
  useLayoutEffect(() => {
    const id = keepFocus.current;
    keepFocus.current = null;
    if (id) buttons.current.get(id)?.focus();
  }, [order]);

  const reorder = (next: Id[], place: number) => {
    const context = contexts.find((each) => each.id === next[place]);
    if (!onReorder || !context) return;
    onReorder(next);
    setStatus(`${context.label} moved to position ${place + 1} of ${next.length}`);
  };

  // The fade shows only while there's more below; a bar that fits has nothing to fade.
  const fadeWhenScrolling = useCallback((bar: HTMLDivElement | null) => {
    if (!bar) return;
    const fade = () =>
      bar.style.setProperty(
        "mask-image",
        bar.scrollHeight - bar.scrollTop > bar.clientHeight + 1 ? "" : "none",
      );
    fade();
    bar.addEventListener("scroll", fade);
    // Some browsers have no ResizeObserver; there the fade follows scrolling only.
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fade);
    resize?.observe(bar);
    return () => {
      bar.removeEventListener("scroll", fade);
      resize?.disconnect();
    };
  }, []);

  const holdColumn = hold.column;
  const column = useCallback(
    (element: HTMLDivElement | null) => {
      const unfade = fadeWhenScrolling(element);
      const unhold = holdColumn(element);
      return () => {
        unfade?.();
        unhold?.();
      };
    },
    [fadeWhenScrolling, holdColumn],
  );

  const onKeyDown = (event: KeyboardEvent, from: string) => {
    const context = contexts.find((each) => each.id === from);
    if (
      context &&
      onReorder &&
      event.altKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      const index = contexts.indexOf(context);
      const place = event.key === "ArrowUp" ? index - 1 : index + 1;
      if (place < 0 || place > contexts.length - 1) return;
      keepFocus.current = context.id;
      reorder(moved(ids, context.id, place), place);
      return;
    }
    const index = stops.indexOf(from);
    const end = stops.length - 1;
    const to =
      event.key === "ArrowDown"
        ? index === end
          ? 0
          : index + 1
        : event.key === "ArrowUp"
          ? index === 0
            ? end
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? end
              : null;
    const target = to === null ? undefined : stops[to];
    if (target === undefined) return;
    event.preventDefault();
    (buttons.current.get(target as Id) ?? actionButtons.current.get(target))?.focus();
  };

  const contextButton = (context: ActivityBarContext<Id>, movable: boolean) => {
    const selected = currentTab === null && context.id === current;
    const held = hold.held === context.id;
    const holdHandlers = movable ? hold.handlers(context.id) : {};
    const button = (
      <Tooltip
        key={context.id}
        open={named === context.id}
        onOpenChange={(open) => showName(context.id, buttons.current.get(context.id), open)}
      >
        <TooltipTrigger asChild pressAndHold={!movable}>
          <button
            ref={(button) => {
              if (button) buttons.current.set(context.id, button);
              else buttons.current.delete(context.id);
            }}
            type="button"
            role="tab"
            data-nido-part="activity-bar-button"
            data-context={context.id}
            aria-label={context.label}
            aria-selected={selected}
            aria-controls={selected ? controls : undefined}
            aria-describedby={movable ? hint : undefined}
            aria-keyshortcuts={movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
            tabIndex={context.id === tabStop ? 0 : -1}
            onFocus={() => setFocused(context.id)}
            onBlur={() => setFocused(null)}
            {...holdHandlers}
            onKeyDown={(event) => onKeyDown(event, context.id)}
            onClick={() => {
              if (!hold.endsHold()) onChoose(context.id);
            }}
            data-held={held || undefined}
            style={held ? { transform: `translateY(${hold.offset}px)` } : undefined}
            className={cn(
              BUTTON,
              movable && "touch-manipulation select-none [-webkit-touch-callout:none]",
              selected ? "bg-accent text-foreground" : "hover:bg-accent/60 hover:text-foreground",
              held &&
                "bg-accent text-foreground relative z-10 cursor-grabbing shadow-(--held-row-shadow)",
            )}
          >
            <UiIcon icon={context.icon} active={selected} size="activity-bar" />
          </button>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide} sideOffset={7}>
          {context.label}
        </TooltipContent>
      </Tooltip>
    );
    return context.wrap ? (
      <div key={context.id} className="flex">
        {context.wrap(button, held)}
      </div>
    ) : (
      button
    );
  };

  return (
    <div
      className={cn(
        "border-divider flex w-(--activity-bar-width) shrink-0 flex-col max-sm:w-(--activity-bar-width-phone)",
        position === "left"
          ? "border-r-(length:--activity-bar-edge-width)"
          : "border-l-(length:--activity-bar-edge-width)",
        className,
      )}
    >
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={position === "left" ? "Left panel views" : "Right panel views"}
        className={cn(
          "flex min-h-0 flex-1 flex-col items-center gap-(--activity-bar-gap) overflow-y-auto py-(--activity-bar-padding-y) [scrollbar-width:none] max-sm:pt-(--activity-bar-padding-top-phone)",
          "[mask-image:linear-gradient(to_bottom,#000_calc(100%-36px),transparent)]",
        )}
        ref={column}
      >
        {hold.order.map((id) => {
          const context = contexts.find((each) => each.id === id);
          return context ? contextButton(context, onReorder !== undefined) : null;
        })}
        {last && contexts.length > 0 ? DIVIDER : null}
        {last ? contextButton(last, false) : null}
        {tabs.length > 0 ? DIVIDER : null}
        {tabs.map((tab) => {
          const selected = tab.id === currentTab;
          const button = (
            <Tooltip
              key={tab.id}
              open={named === tab.id}
              onOpenChange={(open) => showName(tab.id, actionButtons.current.get(tab.id), open)}
            >
              <TooltipTrigger asChild>
                <button
                  ref={(node) => {
                    if (node) actionButtons.current.set(tab.id, node);
                    else actionButtons.current.delete(tab.id);
                  }}
                  type="button"
                  role="tab"
                  data-nido-part="activity-bar-button"
                  aria-label={tab.label}
                  aria-selected={selected}
                  aria-controls={selected ? controls : undefined}
                  tabIndex={tab.id === tabStop ? 0 : -1}
                  onFocus={() => setFocused(tab.id)}
                  onBlur={() => setFocused(null)}
                  onKeyDown={(event) => onKeyDown(event, tab.id)}
                  onClick={() => onChooseTab?.(tab.id)}
                  className={cn(
                    BUTTON,
                    selected
                      ? "bg-accent text-foreground"
                      : "hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  {tab.icon}
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide} sideOffset={7}>
                {tab.label}
              </TooltipContent>
            </Tooltip>
          );
          return tab.wrap ? (
            <div key={tab.id} className="flex">
              {tab.wrap(button)}
            </div>
          ) : (
            button
          );
        })}
      </div>
      {onReorder ? (
        <>
          <span id={hint} hidden>
            Press and hold to move, or press Alt+Up or Alt+Down.
          </span>
          <p role="status" className="sr-only">
            {status}
          </p>
        </>
      ) : null}
      {actions.length > 0 ? (
        <div className="flex shrink-0 flex-col items-center gap-(--activity-bar-gap) py-(--activity-bar-padding-y)">
          {actions.map((action) => (
            <Tooltip
              key={action.id}
              open={named === action.id}
              onOpenChange={(open) =>
                showName(action.id, actionButtons.current.get(action.id), open)
              }
            >
              <TooltipTrigger asChild>
                <button
                  ref={(button) => {
                    if (button) actionButtons.current.set(action.id, button);
                    else actionButtons.current.delete(action.id);
                  }}
                  type="button"
                  data-nido-part="activity-bar-button"
                  aria-label={action.label}
                  onClick={action.onClick}
                  className={cn(BUTTON, "hover:bg-accent/60 hover:text-foreground")}
                >
                  <UiIcon icon={action.icon} size="activity-bar" />
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide} sideOffset={7}>
                {action.label}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const BUTTON =
  "nido-motion-fast rounded-icon-button text-muted-foreground focus-visible:ring-ring inline-flex size-(--activity-button-size) shrink-0 items-center justify-center transition-colors outline-none focus-visible:ring-(length:--focus-ring-width) max-sm:size-(--touch-target-size)";

const DIVIDER = <div aria-hidden className="bg-divider my-1 h-px w-5 shrink-0" />;
