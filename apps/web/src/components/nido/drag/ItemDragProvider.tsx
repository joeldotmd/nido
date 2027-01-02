import { PointerActivationConstraints, PreventSelection } from "@dnd-kit/dom";
import {
  DragDropProvider,
  PointerSensor,
  useDragDropManager,
  useDragDropMonitor,
  useDraggable,
} from "@dnd-kit/react";
import type { ItemSummary } from "@nido/core/content-contract";
import type { TrashShow } from "@nido/core/trash-shows";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { canDropAllInto, isAtOrInside } from "@/lib/nest-path";
import { useSettings } from "@/settings/settings-context";
import { isNestTop } from "../move/move-actions";
import { outermost } from "../several/outermost";
import { isMacPlatform } from "../use-show-hidden";
import { useWorkspace } from "../workspace-context";
import { DragLabel, placeDragLabel, type DragPoint } from "./DragLabel";
import { useHoverOpen } from "./drop-spot";
import { useEdgeScroll } from "./edge-scroll";
import {
  DraggingContext,
  ItemDragsContext,
  type DragList,
  type DropTarget,
  type ItemDrags,
  type ListRows,
  type SidebarList,
} from "./item-drags";
import type { ItemDrop } from "./use-move-dropped";

/** The distance in pixels the mouse or pen must move before a drag starts. */
const DRAG_DISTANCE = 5;
/**
 * Allow a little more movement on touch screens so a slight shift of the finger keeps the menu
 * open.
 */
const TOUCH_DRAG_DISTANCE = 10;

type ListData = {
  /** Checks whether a drag can start where the user pressed. */
  press(event: PointerEvent): boolean;
  /** Whether the current touch has opened the row’s menu. */
  held(): boolean;
};

/** Every drag source gets its `ListData` from `DraggedList`. */
const listData = (source: { data: unknown }) => source.data as ListData;

/** Ignore touch movement until the row’s menu opens so a swipe can scroll the list. */
class HeldDistance extends PointerActivationConstraints.Distance {
  constructor(private readonly held: () => boolean) {
    super({ value: TOUCH_DRAG_DISTANCE });
  }
  override onEvent(event: PointerEvent) {
    if (event.type !== "pointermove" || this.held()) super.onEvent(event);
  }
}

// Use dnd-kit for pointer tracking and text selection. Keep the existing keyboard controls and
// screen reader labels so Enter still opens a row. The sidebar handles scrolling and the cursor for
// both item drags and uploads.
const SENSORS = [
  PointerSensor.configure({
    activationConstraints: (event, source) => [
      event.pointerType === "touch"
        ? new HeldDistance(listData(source).held)
        : new PointerActivationConstraints.Distance({ value: DRAG_DISTANCE }),
    ],
    preventActivation: (event, source) => !listData(source).press(event),
  }),
];
const PLUGINS = [PreventSelection];

/**
 * Track mouse, pen, and touch drags across Explorer, Pages, Projects, and Contents even if the
 * original card or row scrolls out of view. On a touch screen, hold the item until its menu opens,
 * then move your finger to close the menu and start dragging. With a mouse or pen, hold Alt (Option
 * on a Mac) as you drop the item into a folder to copy it. Drops on Trash always move the item.
 * Call `onDrop` for a valid destination or `onTrash` for Trash. Cancel on Escape, when the window
 * loses focus, or when a list or Trash row disappears. Turning off `files.dragAndDrop` cancels the
 * drag and prevents new ones. Starting a drag on a selected item includes every selected item in that
 * list.
 */
export function ItemDragProvider({
  onDrop,
  onTrash,
  children,
}: DropHandlers & { children: ReactNode }) {
  return (
    <DragDropProvider sensors={SENSORS} plugins={PLUGINS}>
      <Drags onDrop={onDrop} onTrash={onTrash}>
        {children}
      </Drags>
    </DragDropProvider>
  );
}

type DropHandlers = {
  onDrop(drop: ItemDrop): void;
  onTrash(items: readonly ItemSummary[]): void;
};

type AddedList = { id: string; list: DragList; element: HTMLElement; rows(): ListRows };

/** Track which item the user pressed so we can restore focus to its row after the drop. */
type Dragging = {
  item: ItemSummary;
  items: readonly ItemSummary[];
  list: DragList;
  element: HTMLElement;
  focused: boolean;
};

/** For touch, set `held` when the row’s menu opens. Only then can this press start a drag. */
type Pressed = Dragging & { rows: AddedList["rows"]; touch: boolean; held: boolean };

function Drags({ onDrop, onTrash, children }: DropHandlers & { children: ReactNode }) {
  const { nest } = useWorkspace();
  const { snapshot } = useSettings();
  const enabled = snapshot?.values["files.dragAndDrop"] ?? true;
  const manager = useDragDropManager();
  const [lists, setLists] = useState<readonly AddedList[]>([]);
  const listsNow = useRef(lists);
  listsNow.current = lists;
  const trashRows = useRef<readonly { show: TrashShow; element: HTMLElement }[]>([]);
  const [dragged, setDragged] = useState<Dragging | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  // Event handlers need the current drag and target before React renders again.
  const dragging = useRef<Dragging | null>(null);
  const targetNow = useRef<DropTarget | null>(null);
  const pressed = useRef<Pressed | null>(null);
  const pointer = useRef<DragPoint>({ x: 0, y: 0, touch: false });
  /** Whether a drop on a folder would copy the item. */
  const copying = useRef(false);
  const label = useRef<HTMLDivElement>(null);
  const drawn = useRef(0);
  const drop = useRef({ onDrop, onTrash });
  drop.current = { onDrop, onTrash };
  const hover = useHoverOpen();

  /**
   * Check for a Trash row first, then look for a destination in the list under the pointer.
   */
  const spotUnderPointer = useCallback(() => {
    const element = document.elementFromPoint(pointer.current.x, pointer.current.y);
    if (!element) return null;
    const trash = trashRows.current.find((one) => one.element.contains(element));
    if (trash) return { trash: trash.show };
    const added = listsNow.current.find((one) => one.element.contains(element));
    return added ? { added, spot: added.rows().spotAt(element) } : null;
  }, []);

  /**
   * Update the drop target only when the pointer moves, the list scrolls, or Alt is pressed or
   * released. If another change shifts the rows under a stationary pointer, keep the highlighted
   * folder as the destination.
   */
  const look = useCallback(() => {
    const drag = dragging.current;
    if (!drag) return;
    const found = spotUnderPointer();
    const trash = found?.trash ? { trash: found.trash } : null;
    const under = found?.added ? found : null;
    const rows = under?.added.rows();
    const scroller = rows?.scrollRef ? rows.scrollRef.current : under?.added.element;
    if (rows && scroller) scroll.at(scroller, pointer.current.y, rows.rowHeight);
    else scroll.stop();
    const spot = under?.spot ?? null;
    const paths = drag.items.map(({ path }) => path);
    // Don’t open a dragged folder or any of its subfolders on hover. None can accept the drop.
    const open = spot?.open;
    hover.over(open && !paths.some((path) => isAtOrInside(open.path, path)) ? open : undefined);
    const copy = copying.current;
    const next: DropTarget | null =
      under && spot && canDropAllInto(paths, spot.folder.path, copy)
        ? { folder: spot.folder, list: under.added.list, element: under.added.element, copy }
        : trash;
    targetNow.current = next;
    setTarget((current) => (sameTarget(current, next) ? current : next));
  }, [hover, spotUnderPointer]);
  // Restart the hover timer on each scroll step so folders passing under the pointer stay closed.
  const onScrolled = useCallback(() => {
    hover.stop();
    look();
    // Check again on the next frame, after the list renders the newly visible rows.
    cancelAnimationFrame(drawn.current);
    drawn.current = requestAnimationFrame(look);
  }, [hover, look]);
  useEffect(() => () => cancelAnimationFrame(drawn.current), []);
  const scroll = useEdgeScroll(onScrolled);

  const cancel = useCallback(() => {
    if (dragging.current) void manager?.actions.stop({ canceled: true });
  }, [manager]);

  /** Check whether the pointer moved or the drag switched between moving and copying. */
  const hasChanged = useCallback(
    (event: PointerEvent) =>
      event.clientX !== pointer.current.x ||
      event.clientY !== pointer.current.y ||
      copies(event) !== copying.current,
    [],
  );

  useDragDropMonitor(
    useMemo(
      () => ({
        onBeforeDragStart(event) {
          const from = event.operation.activatorEvent;
          if (!pressed.current) return event.preventDefault();
          if (from instanceof PointerEvent) {
            pointer.current = pointOf(from);
            copying.current = copies(from);
          }
          dragging.current = pressed.current;
          setDragged(dragging.current);
          look();
        },
        onDragMove(event) {
          const move = event.nativeEvent;
          if (!(move instanceof PointerEvent)) return;
          // The window can miss the release event if the user releases the mouse button or lifts
          // the pen outside it.
          if (move.buttons === 0) return cancel();
          if (!hasChanged(move)) return;
          pointer.current = pointOf(move);
          copying.current = copies(move);
          placeDragLabel(label.current, pointer.current);
          look();
        },
        onDragEnd(event) {
          const drag = dragging.current;
          const up = event.nativeEvent;
          // Check the destination again if the pointer moved or the copy mode changed before
          // release.
          if (drag && !event.canceled && up instanceof PointerEvent && hasChanged(up)) {
            pointer.current = pointOf(up);
            copying.current = copies(up);
            look();
          }
          if (copying.current) window.addEventListener("keyup", ignoreAltUp, { capture: true });
          copying.current = false;
          const target = targetNow.current;
          dragging.current = null;
          pressed.current = null;
          targetNow.current = null;
          hover.stop();
          scroll.stop();
          setDragged(null);
          setTarget(null);
          if (!drag || event.canceled || !target) return;
          const { item, items, focused } = drag;
          if ("trash" in target) return drop.current.onTrash(items);
          const { folder } = target;
          const list = shownIn(target.list, drag.list);
          drop.current.onDrop({ item, items, folder, focused, list, copy: target.copy });
        },
      }),
      [cancel, hasChanged, hover, look, scroll],
    ),
  );
  // Position the label before the first paint so it won’t flash in the corner.
  useLayoutEffect(() => {
    if (!dragged) return;
    placeDragLabel(label.current, pointer.current);
    // The menu can hide the destination when a touch drag starts. Check again on the next frame in
    // case the finger hasn’t moved.
    if (pointer.current.touch) drawn.current = requestAnimationFrame(look);
  }, [dragged, look]);

  useEffect(() => {
    if (!dragged) return;
    // Handle Escape first so canceling a drag leaves panels and dialogs open.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    // Switch between moving and copying even if the pointer stays still. Prevent the default action
    // because Alt can move focus to the browser’s menu on Windows and Linux.
    const onAlt = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      event.preventDefault();
      const copy = event.type === "keydown" && !pointer.current.touch;
      if (copy === copying.current) return;
      copying.current = copy;
      look();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keydown", onAlt, { capture: true });
    window.addEventListener("keyup", onAlt, { capture: true });
    window.addEventListener("blur", cancel);
    // Scroll events don’t bubble. Listen during capture to catch scrolling in any list.
    document.addEventListener("scroll", onScrolled, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keydown", onAlt, { capture: true });
      window.removeEventListener("keyup", onAlt, { capture: true });
      window.removeEventListener("blur", cancel);
      document.removeEventListener("scroll", onScrolled, { capture: true });
    };
  }, [dragged, cancel, look, onScrolled]);

  // Set the cursor for the whole window, including controls with their own cursor styles.
  const copy = target !== null && "folder" in target && target.copy;
  const shape = !dragged ? null : copy ? "copies" : target ? "takes" : "refuses";
  useLayoutEffect(() => {
    if (shape === null) return;
    document.documentElement.dataset.itemDrag = shape;
    return () => {
      delete document.documentElement.dataset.itemDrag;
    };
  }, [shape]);

  // Cancel the drag when the Nest or drag setting changes.
  useEffect(() => cancel, [cancel, nest.id, enabled]);

  const listCount = useRef(0);
  const addList = useCallback<ItemDrags["addList"]>(
    (list, element, rows) => {
      const one = { id: `${list}-${(listCount.current += 1)}`, list, element, rows };
      setLists((all) => [...all, one]);
      return () => {
        cancel();
        setLists((all) => all.filter((other) => other !== one));
      };
    },
    [cancel],
  );

  const addTrash = useCallback<ItemDrags["addTrash"]>(
    (show, element) => {
      const added = { show, element };
      trashRows.current = [...trashRows.current, added];
      return () => {
        cancel();
        trashRows.current = trashRows.current.filter((one) => one !== added);
      };
    },
    [cancel],
  );

  const press = useCallback((event: PointerEvent, { list, element, rows }: AddedList) => {
    pressed.current = null;
    // On macOS, Control-click opens the context menu.
    if (event.ctrlKey && isMacPlatform()) return false;
    if (!(event.target instanceof Element) || !startsDrag(event.target)) return false;
    const item = rows().itemAt(event.target);
    if (!item || isNestTop(item)) return false;
    const { selection } = rows();
    const items = selection?.has(item.path) ? selection.items : [item];
    const active = document.activeElement;
    const focused =
      active !== null && element.contains(active) && rows().itemAt(active)?.path === item.path;
    const touch = event.pointerType === "touch";
    pressed.current = { item, items, list, element, focused, rows, touch, held: false };
    return true;
  }, []);
  const held = useCallback(() => pressed.current?.held ?? false, []);

  // Keep a touch press active so the user can drag without lifting their finger. Clear mouse and
  // pen presses when the menu opens.
  useEffect(() => {
    const onMenu = (event: Event) => {
      const press = pressed.current;
      if (!press) return;
      // Allow a touch drag only if the pressed item’s menu opened. Holding the indent can open the
      // list’s menu instead.
      const opened = event.target instanceof Element ? press.rows().itemAt(event.target) : null;
      if (press.touch && opened?.path === press.item.path) press.held = true;
      else pressed.current = null;
    };
    document.addEventListener("contextmenu", onMenu, { capture: true });
    return () => document.removeEventListener("contextmenu", onMenu, { capture: true });
  }, []);

  const value = useMemo<ItemDrags>(
    () => ({ dragged, target, addList, addTrash }),
    [dragged, target, addList, addTrash],
  );
  return (
    <ItemDragsContext value={value}>
      <DraggingContext value={dragged !== null}>{children}</DraggingContext>
      {enabled
        ? lists.map((added) => (
            <DraggedList key={added.id} added={added} press={press} held={held} />
          ))
        : null}
      {dragged ? (
        <DragLabel
          ref={label}
          items={outermost(dragged.items)}
          titled={dragged.list === "pages" || dragged.list === "projects"}
        />
      ) : null}
    </ItemDragsContext>
  );
}

const pointOf = (event: PointerEvent): DragPoint => ({
  x: event.clientX,
  y: event.clientY,
  touch: event.pointerType === "touch",
});

/** Touch drags always move the item, even with Alt held down. */
const copies = (event: PointerEvent) => event.altKey && event.pointerType !== "touch";

/**
 * Prevent the default action when Alt is released after a copy, so focus stays on the page instead
 * of moving to the browser’s menu.
 */
function ignoreAltUp(event: KeyboardEvent) {
  if (event.key !== "Alt") return;
  event.preventDefault();
  window.removeEventListener("keyup", ignoreAltUp, { capture: true });
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === null || b === null) return a === b;
  if ("trash" in a || "trash" in b) return "trash" in a && "trash" in b && a.trash === b.trash;
  return a.element === b.element && a.folder.path === b.folder.path && a.copy === b.copy;
}

/**
 * Show the moved item in the sidebar list that received the drop. For a drop in Contents, use the
 * sidebar list the item came from. If the drag also started in Contents, use Explorer.
 */
function shownIn(list: DragList, from: DragList): SidebarList {
  if (list !== "contents") return list;
  return from === "contents" ? "explorer" : from;
}

/**
 * Register the entire list once so scrolling rows into or out of view doesn’t interrupt the drag.
 */
function DraggedList({
  added,
  press,
  held,
}: {
  added: AddedList;
  press(event: PointerEvent, added: AddedList): boolean;
  held(): boolean;
}) {
  const data = useMemo<ListData>(
    () => ({ press: (event) => press(event, added), held }),
    [added, press, held],
  );
  useDraggable({ id: added.id, element: added.element, data });
  useEffect(() => keepFromScrolling(added.element, data), [added.element, data]);
  return null;
}

/**
 * Browser scrolling can interrupt a drag. Disable it while a pen is over the list. Some pens
 * register only on contact, so also prevent scrolling on `touchmove` after a pen press that can
 * start a drag. For touch, allow scrolling until the row’s menu opens. Cleanup removes the
 * listeners and resets `touch-action`.
 */
function keepFromScrolling(list: HTMLElement, { press, held }: ListData): () => void {
  let penPressed = false;
  const onOver = (event: PointerEvent) => {
    list.style.touchAction = event.pointerType === "pen" ? "none" : "";
  };
  const onLeave = () => {
    list.style.touchAction = "";
  };
  const onDown = (event: PointerEvent) => {
    penPressed = event.pointerType === "pen" && press(event);
  };
  const onTouchMove = (event: TouchEvent) => {
    if ((penPressed || held()) && event.cancelable) event.preventDefault();
  };
  list.addEventListener("pointerover", onOver);
  list.addEventListener("pointerleave", onLeave);
  list.addEventListener("pointerdown", onDown, { capture: true });
  list.addEventListener("touchmove", onTouchMove, { passive: false });
  return () => {
    list.removeEventListener("pointerover", onOver);
    list.removeEventListener("pointerleave", onLeave);
    list.removeEventListener("pointerdown", onDown, { capture: true });
    list.removeEventListener("touchmove", onTouchMove);
    list.style.touchAction = "";
  };
}

/**
 * A drag can start on the button or link that opens the item, or the space beside it. Ignore other
 * controls and rows being renamed.
 */
function startsDrag(element: Element): boolean {
  const control = element.closest("button, a, input, textarea");
  if (control && !control.hasAttribute("data-entry-main")) return false;
  return !element
    .closest("[data-row-index], [data-drop-path]")
    ?.querySelector("[data-rename-field]");
}
