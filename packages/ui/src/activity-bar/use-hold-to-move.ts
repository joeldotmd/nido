import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

/** How long a press has to stay still before the button lifts and follows the pointer. */
export const HOLD_MS = 500;

// A press that moves farther than this, in CSS pixels, before the hold is up is a scroll or a stray
// drag, not a hold.
const SLOP = 8;

type Held<Id> = {
  id: Id;
  pointerId: number;
  /** The buttons' tops when the hold began, top to bottom: the places a button can land. */
  tops: number[];
  /** The buttons' heights when the hold began, in the same order. */
  heights: number[];
  /** Where the pointer is on the held button, from its top. */
  grab: number;
  /** The pointer's latest height. */
  y: number;
};

/** `ids` with `id` moved to place `to`. */
export function moved<Id>(ids: readonly Id[], id: Id, to: number): Id[] {
  const rest = ids.filter((other) => other !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
}

/**
 * Press and hold to move one of a column of buttons or rows. After `HOLD_MS` still, the button
 * lifts and follows the pointer, and letting go anywhere runs `onMove` if the order changed. A
 * touch that moves first scrolls as usual; once a button is held, the touch no longer scrolls.
 * Escape or a cancelled pointer puts the button back. `buttons` finds each button by its ID, and
 * `ids` lists them from top to bottom. With `menuOnTouch`, a touch or pen hold opens the menu.
 * Dragging starts only after the pointer moves beyond `SLOP`.
 */
export function useHoldToMove<Id extends string>({
  ids,
  buttons,
  onMove,
  onHold,
  menuOnTouch = false,
}: {
  ids: readonly Id[];
  buttons: { readonly current: ReadonlyMap<Id, HTMLElement> };
  /** Runs with the new order and the ID that moved. Without it, nothing moves. */
  onMove: ((order: Id[], id: Id) => void) | undefined;
  /** Runs as a button lifts. */
  onHold?(): void;
  /** Open the menu on a touch hold. The caller must close it when dragging starts. */
  menuOnTouch?: boolean;
}) {
  const [held, setHeld] = useState<Held<Id> | null>(null);
  const heldNow = useRef<Held<Id> | null>(null);
  // A press not yet held: its timer, and what removes the window's listeners for it.
  const press = useRef<{ timer: number; stop(): void } | null>(null);
  // Remove the listeners that wait for a drag or release after the menu opens.
  const menuHold = useRef<(() => void) | null>(null);
  // Let the contextmenu event dispatched by this hook reach the menu.
  const openingMenu = useRef(false);
  // Suppress the click after touchend so the menu stays open.
  const touchOpenedMenu = useRef(false);
  // A press that became a hold, so the click that ends it doesn't choose the button too.
  const wasHeld = useRef(false);
  // Removes the window's listeners for the held pointer.
  const unlisten = useRef<(() => void) | null>(null);
  // The latest `drop`, for those listeners: `ids` and `onMove` may change during a hold.
  const dropNow = useRef<(commit: boolean) => void>(() => {});

  const update = (next: Held<Id> | null) => {
    heldNow.current = next;
    setHeld(next);
  };
  const cancelPress = () => {
    if (press.current) {
      window.clearTimeout(press.current.timer);
      press.current.stop();
    }
    press.current = null;
  };
  useEffect(
    () => () => {
      cancelPress();
      menuHold.current?.();
      unlisten.current?.();
    },
    [],
  );

  // A touch on a held button must not scroll. React listens to touchmove passively, so this
  // listener is the column's own.
  const column = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const keepStill = (event: TouchEvent) => {
      if (heldNow.current || menuHold.current) event.preventDefault();
    };
    const end = (event: TouchEvent) => {
      if (touchOpenedMenu.current) event.preventDefault();
      touchOpenedMenu.current = false;
    };
    element.addEventListener("touchmove", keepStill, { passive: false });
    element.addEventListener("touchend", end, { passive: false });
    return () => {
      element.removeEventListener("touchmove", keepStill);
      element.removeEventListener("touchend", end);
    };
  }, []);

  const lift = (id: Id, pointerId: number, y: number) => {
    cancelPress();
    const button = buttons.current.get(id);
    if (!button) return;
    const boxes = ids.map((each) => buttons.current.get(each)?.getBoundingClientRect());
    const tops = boxes.map((box) => box?.top ?? 0);
    const heights = boxes.map((box) => box?.height ?? 0);
    try {
      button.setPointerCapture(pointerId);
    } catch {
      // The pointer is already gone; its pointerup will end the hold.
    }
    wasHeld.current = true;
    update({ id, pointerId, tops, heights, grab: y - button.getBoundingClientRect().top, y });
    // Follow the pointer on the window: as the held button passes another, React can move its
    // node, and the browser then drops its pointer capture.
    const ours = (event: globalThis.PointerEvent) => event.pointerId === pointerId;
    const follow = (event: globalThis.PointerEvent) => {
      const current = heldNow.current;
      if (ours(event) && current) update({ ...current, y: event.clientY });
    };
    const letGo = (event: globalThis.PointerEvent) => {
      if (!ours(event)) return;
      dropNow.current(true);
      // The click that follows, if any, comes before this.
      window.setTimeout(() => (wasHeld.current = false));
    };
    const cancel = (event: globalThis.PointerEvent) => {
      if (ours(event)) dropNow.current(false);
    };
    // Escape puts it back wherever focus is, and goes no further: in a dialog, it would close it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dropNow.current(false);
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
    unlisten.current = () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      unlisten.current = null;
    };
    onHold?.();
  };

  const openMenu = (id: Id, pointerId: number, x: number, y: number) => {
    cancelPress();
    wasHeld.current = true;
    touchOpenedMenu.current = true;
    openingMenu.current = true;
    buttons.current
      .get(id)
      ?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }),
      );
    openingMenu.current = false;
    const drags = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      if (Math.hypot(event.clientX - x, event.clientY - y) <= SLOP) return;
      menuHold.current?.();
      lift(id, pointerId, y);
      if (heldNow.current) update({ ...heldNow.current, y: event.clientY });
    };
    const ends = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      menuHold.current?.();
      window.setTimeout(() => (wasHeld.current = false));
    };
    window.addEventListener("pointermove", drags);
    window.addEventListener("pointerup", ends);
    window.addEventListener("pointercancel", ends);
    menuHold.current = () => {
      window.removeEventListener("pointermove", drags);
      window.removeEventListener("pointerup", ends);
      window.removeEventListener("pointercancel", ends);
      menuHold.current = null;
    };
  };

  /** Where the held button lands: the place nearest its middle, as it is now. */
  const landing = (current: Held<Id>) => {
    const top = current.y - current.grab;
    let nearest = 0;
    current.tops.forEach((place, index) => {
      if (Math.abs(place - top) < Math.abs((current.tops[nearest] ?? 0) - top)) nearest = index;
    });
    return nearest;
  };

  const drop = (commit: boolean) => {
    unlisten.current?.();
    const current = heldNow.current;
    update(null);
    if (!current || !commit || !onMove) return;
    const order = moved(ids, current.id, landing(current));
    if (order.some((id, index) => id !== ids[index])) onMove(order, current.id);
  };
  useEffect(() => {
    dropNow.current = drop;
  });

  const order = held ? moved(ids, held.id, landing(held)) : ids;
  /**
   * How far the held button is drawn from its place, clamped to the column. Its place is where the
   * buttons before it in `order` end, because their heights can differ.
   */
  const offset = (() => {
    if (!held) return 0;
    const height = (id: Id) => held.heights[ids.indexOf(id)] ?? 0;
    const end = held.tops.length - 1;
    const first = held.tops[0] ?? 0;
    const bottom = (held.tops[end] ?? 0) + (held.heights[end] ?? 0);
    const top = Math.min(Math.max(held.y - held.grab, first), bottom - height(held.id));
    let place = first;
    for (const [index, id] of order.slice(0, order.indexOf(held.id)).entries()) {
      // The gap after each place stays as it was.
      const gap =
        (held.tops[index + 1] ?? 0) - (held.tops[index] ?? 0) - (held.heights[index] ?? 0);
      place += height(id) + gap;
    }
    return top - place;
  })();

  const handlers = (id: Id) =>
    onMove
      ? {
          onPointerDown(event: PointerEvent<HTMLElement>) {
            wasHeld.current = false;
            if (event.button !== 0 || heldNow.current || menuHold.current) return;
            // On a Mac, a pending hold would block the Control+click menu.
            if (event.ctrlKey) return;
            cancelPress();
            touchOpenedMenu.current = false;
            const { pointerId, clientX: x, clientY: y } = event;
            const opensMenu = menuOnTouch && event.pointerType !== "mouse";
            // Watch the window: a press that moves more than `SLOP` from where it went down, or is
            // let go anywhere, before the hold is up isn't a hold.
            const strays = (moved: globalThis.PointerEvent) => {
              if (moved.pointerId !== pointerId) return;
              if (Math.hypot(moved.clientX - x, moved.clientY - y) > SLOP) cancelPress();
            };
            const ends = (ended: globalThis.PointerEvent) => {
              if (ended.pointerId === pointerId) cancelPress();
            };
            window.addEventListener("pointermove", strays);
            window.addEventListener("pointerup", ends);
            window.addEventListener("pointercancel", ends);
            press.current = {
              timer: window.setTimeout(
                () => (opensMenu ? openMenu(id, pointerId, x, y) : lift(id, pointerId, y)),
                HOLD_MS,
              ),
              stop() {
                window.removeEventListener("pointermove", strays);
                window.removeEventListener("pointerup", ends);
                window.removeEventListener("pointercancel", ends);
              },
            };
          },
          // A long press on a touch screen can open the browser's menu; a hold keeps it closed.
          onContextMenu(event: { preventDefault(): void }) {
            if (openingMenu.current) return;
            if (press.current || heldNow.current || menuHold.current) event.preventDefault();
          },
        }
      : {};

  return {
    /** The IDs top to bottom as drawn: while a button is held, with it at the place it would land. */
    order,
    /** The held button's ID, else null. */
    held: held?.id ?? null,
    offset,
    handlers,
    column,
    /** Whether the press that ends in this click was a hold, so the caller chooses nothing. */
    endsHold: () => {
      const ends = wasHeld.current;
      wasHeld.current = false;
      return ends;
    },
  };
}
