import type { IconRoleId } from "@nido/core/icon-roles";
import {
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useOnScreenKeyboard,
  UiIcon,
  usePortalContainer,
} from "@nido/ui";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type RefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { linkAtCursor, linkPlace } from "./page-link-popup";
import type { WrittenAs } from "./page-edits";
import type { Blocks } from "./block-actions";
import { blockRows, runBlockAction, type BlockRow } from "./block-menu-rows";
import { PhoneTableMenus } from "./PhoneTableMenus";
import { deleteTable } from "./table-add-delete";
import { pickRow } from "./table-cell-view";
import {
  ALIGNMENTS,
  COLUMN_GROUPS_AFTER,
  COLUMN_GROUPS_BEFORE,
  ROW_GROUPS,
  type MenuRow,
} from "./table-menu-rows";
import {
  alignColumn,
  columnActions,
  columnAlignment,
  columnAt,
  runColumnAction,
  type ColumnAction,
  type ColumnPlace,
} from "./table-columns";
import { showsHandles } from "./block-handle";
import { around, clearCells, rowActions, rowAt, runRowAction, type RowPlace } from "./table-rows";

/** A handle's long and short sides, and the gap between it and the table, which still counts as on it. */
const HANDLE_LONG = 26;
const HANDLE_SHORT = 18;
const HANDLE_GAP = 4;

/** A handle, or a menu: the pointer on one doesn't leave the row or column it's on. */
const KEEPS_HOVER = '[data-nido-table-handle], [role="menu"]';

/** A menu's parts, a dropdown's or a context menu's. */
type MenuParts = {
  Item: ComponentType<{
    onSelect?: (event: Event) => void;
    disabled?: boolean;
    variant?: "default" | "destructive";
    children: ReactNode;
  }>;
  Separator: ComponentType;
  /** One choice among rows, as the alignment is. */
  RadioGroup: ComponentType<{ value: string | null; children: ReactNode }>;
  /** A row of a choice, with a check at its right when chosen, as the alignment rows are drawn. */
  RadioItem: ComponentType<{
    value: string;
    indicator: "check";
    onSelect?: (event: Event) => void;
    disabled?: boolean;
    children: ReactNode;
  }>;
};

const DROPDOWN_PARTS: MenuParts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
};
const CONTEXT_PARTS: MenuParts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
};

/** Groups of actions as menu rows, a line between groups, those not offered dimmed. */
function ActionRows<Action extends string>({
  parts: { Item, Separator },
  groups,
  offered,
  run,
}: {
  parts: MenuParts;
  groups: MenuRow<Action>[][];
  offered: Record<Action, boolean> | null;
  run: (action: Action) => void;
}) {
  return groups.map((group, index) => (
    <Fragment key={group[0]!.action}>
      {index > 0 ? <Separator /> : null}
      {group.map((item) => (
        <Item
          key={item.action}
          disabled={offered?.[item.action] !== true}
          variant={item.action === "delete" ? "destructive" : "default"}
          onSelect={() => run(item.action)}
        >
          <UiIcon icon={item.icon} />
          {item.label}
        </Item>
      ))}
    </Fragment>
  ));
}

type RowsProps<Place> = { parts: MenuParts; editor: Editor; place: () => Place | null };

/** The row's actions as menu rows. */
function RowActionRows({ parts, editor, place }: RowsProps<RowPlace>) {
  const now = place();
  return (
    <ActionRows
      parts={parts}
      groups={ROW_GROUPS}
      offered={now === null ? null : rowActions(editor.state, now)}
      run={(action) => {
        const at = place();
        if (at !== null) runRowAction(editor.state, editor.view.dispatch, at, action);
      }}
    />
  );
}

/** The column's actions as menu rows, its alignment checked. */
function ColumnActionRows({ parts, editor, place }: RowsProps<ColumnPlace>) {
  const { Separator, RadioGroup, RadioItem } = parts;
  const now = place();
  const offered = now === null ? null : columnActions(editor.state, now);
  const align = now === null ? null : columnAlignment(editor.state, now);
  const run = (action: ColumnAction) => {
    const at = place();
    if (at !== null) runColumnAction(editor.state, editor.view.dispatch, at, action);
  };
  return (
    <>
      <ActionRows parts={parts} groups={COLUMN_GROUPS_BEFORE} offered={offered} run={run} />
      <Separator />
      <RadioGroup value={align}>
        {ALIGNMENTS.map((item) => (
          <RadioItem
            key={item.action}
            value={item.action}
            indicator="check"
            disabled={now === null}
            onSelect={() => {
              const at = place();
              if (at !== null) alignColumn(editor.state, editor.view.dispatch, at, item.action);
            }}
          >
            <UiIcon icon={item.icon} />
            {item.label}
          </RadioItem>
        ))}
      </RadioGroup>
      <Separator />
      <ActionRows parts={parts} groups={COLUMN_GROUPS_AFTER} offered={offered} run={run} />
    </>
  );
}

/**
 * A row's or a column's place kept up to date while a menu for it is open: its table's place
 * moves with every change to the Page, and it's gone when the table is.
 */
function usePlace<Place extends { table: number }>(editor: Editor, start: Place | null) {
  // Where `start` has moved to, recorded against the `start` it moved from.
  const moved = useRef<{ from: Place; to: Place | null } | null>(null);
  const current = () => (moved.current?.from === start ? moved.current.to : start);
  useEffect(() => {
    if (start === null) return;
    const follow = ({ transaction }: { transaction: Transaction }) => {
      const now = moved.current?.from === start ? moved.current.to : start;
      if (now === null || !transaction.docChanged) return;
      const mapped = transaction.mapping.mapResult(now.table, 1);
      moved.current = { from: start, to: mapped.deleted ? null : { ...now, table: mapped.pos } };
    };
    editor.on("transaction", follow);
    return () => {
      editor.off("transaction", follow);
    };
  }, [editor, start]);
  return current;
}

/** The cell of `editor` that `element` is in, and a place inside it. */
function cellOf(editor: Editor, element: Element) {
  const cell = element.closest("td, th");
  if (!(cell instanceof HTMLTableCellElement) || !editor.view.dom.contains(cell)) return null;
  try {
    return { cell, inside: editor.view.posAtDOM(cell, 0) };
  } catch {
    return null;
  }
}

/** What a handle is for: a row, at the table's left, or a column, above the table. */
type HandleKind<Place> = {
  label: string;
  icon: IconRoleId;
  /** Where the handle is: left of the table, or above it. */
  side: "left" | "top";
  /** The element the handle goes with, and its place, for the cell `element` is in. */
  find: (editor: Editor, element: Element) => { shown: HTMLElement; place: Place } | null;
  /** Where the handle goes, from its element's box and its table's. */
  at: (shown: DOMRect, table: DOMRect) => { left: number; top: number };
  /** Shows the row or column as picked while its menu is open, or no longer, with null. */
  pick?: (view: EditorView, place: Place | null) => void;
  Rows: ComponentType<RowsProps<Place>>;
};

const ROW_HANDLE: HandleKind<RowPlace> = {
  label: "Row actions",
  icon: "ui.table.row.handle",
  side: "left",
  find: (editor, element) => {
    const found = cellOf(editor, element);
    const shown = found?.cell.parentElement;
    const place = found ? rowAt(editor.state, found.inside) : null;
    return place === null || !(shown instanceof HTMLElement) ? null : { shown, place };
  },
  at: (shown, table) => ({
    left: table.left - HANDLE_SHORT - HANDLE_GAP,
    top: shown.top + shown.height / 2 - HANDLE_LONG / 2,
  }),
  pick: pickRow,
  Rows: RowActionRows,
};

const COLUMN_HANDLE: HandleKind<ColumnPlace> = {
  label: "Column actions",
  icon: "ui.table.column.handle",
  side: "top",
  find: (editor, element) => {
    const found = cellOf(editor, element);
    const place = found ? columnAt(editor.state, found.inside) : null;
    // The column's header cell: the same element wherever in the column the pointer is.
    const shown = found?.cell.closest("table")?.rows[0]?.cells[found.cell.cellIndex];
    return place === null || !shown ? null : { shown, place };
  },
  at: (shown, table) => ({
    left: shown.left + shown.width / 2 - HANDLE_LONG / 2,
    top: table.top - HANDLE_SHORT - HANDLE_GAP,
  }),
  Rows: ColumnActionRows,
};

/**
 * A table's row and column handles and their menus, and the right-click menu on a cell, on
 * desktop. The pointer over a cell of a table Core can save shows its row's
 * handle at the table's left and its column's above the table; hovering never opens a menu. A
 * click on a handle, or a right-click, opens its row's or column's actions; the row is tinted
 * while its menu is open. Right-click in a cell, or the Menu key with the cursor in one, opens
 * "Row" and "Column", whose actions open at their side, or in place under them where there's no
 * room there, and "Clear contents", for the cell or, when it's among cells selected as cells, every
 * selected cell. Below are the block menu's actions for the whole table. None shows on a touch screen or in a table Core can't save. Above a phone's
 * on-screen keyboard, the phone's own handles and menus show instead (`PhoneTableMenus`).
 */
export function TableMenus({
  editor,
  writtenAs,
  onMoveTo,
}: {
  editor: Editor;
  writtenAs?: WrittenAs;
  onMoveTo?: (blocks: Blocks) => void;
}) {
  return (
    <>
      <Handle editor={editor} kind={ROW_HANDLE} />
      <Handle editor={editor} kind={COLUMN_HANDLE} />
      <CellMenu editor={editor} writtenAs={writtenAs} onMoveTo={onMoveTo} />
      <PhoneTableMenus editor={editor} writtenAs={writtenAs} onMoveTo={onMoveTo} />
    </>
  );
}

const samePlace = <Place,>(one: Place | undefined, other: Place | undefined) =>
  JSON.stringify(one) === JSON.stringify(other);

function Handle<Place extends { table: number }>({
  editor,
  kind,
}: {
  editor: Editor;
  kind: HandleKind<Place>;
}) {
  const [hovered, setHovered] = useState<{ shown: HTMLElement; place: Place } | null>(null);
  const [open, setOpen] = useState(false);
  const [onHandle, setOnHandle] = useState(false);
  const handleRef = useRef<HTMLDivElement>(null);
  // Set from a close until the menu has finished closing: the handle stays until then, hidden if
  // its row or column is gone or drawn anew, so the menu can give focus back to the Page.
  const closing = useRef(false);
  const container = usePortalContainer() ?? document.body;
  // Above an on-screen keyboard, the phone's handles show instead.
  const keyboard = useOnScreenKeyboard();
  const place = usePlace(editor, open ? (hovered?.place ?? null) : null);

  // The row or column under the pointer, kept while the pointer is on a handle or a menu, and
  // while this handle's menu is open.
  useEffect(() => {
    if (open) return;
    const onMove = (event: PointerEvent) => {
      // Kept while the menu finishes closing, wherever the pointer goes.
      if (closing.current) return;
      const { target } = event;
      if (!(target instanceof Element) || target.closest(KEEPS_HOVER)) return;
      const found =
        event.pointerType === "mouse" && showsHandles(editor) ? kind.find(editor, target) : null;
      setHovered((now) =>
        now?.shown === found?.shown && samePlace(now?.place, found?.place) ? now : found,
      );
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [editor, kind, open]);

  // Placed by its row or column, and again as the Page scrolls or changes; hidden once it's gone.
  useLayoutEffect(() => {
    const handle = handleRef.current;
    if (!handle || hovered === null) return;
    const place = () => {
      const { shown } = hovered;
      const table = shown.closest("table");
      if (!shown.isConnected || !table) {
        if (open || closing.current) handle.style.visibility = "hidden";
        else setHovered(null);
        return;
      }
      const { left, top } = kind.at(shown.getBoundingClientRect(), table.getBoundingClientRect());
      Object.assign(handle.style, { left: `${left}px`, top: `${top}px`, visibility: "" });
    };
    place();
    let frame = 0;
    const placeSoon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    window.addEventListener("scroll", placeSoon, { capture: true, passive: true });
    window.addEventListener("resize", placeSoon);
    editor.on("transaction", placeSoon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", placeSoon, { capture: true });
      window.removeEventListener("resize", placeSoon);
      editor.off("transaction", placeSoon);
    };
  }, [editor, hovered, kind, open]);

  if (hovered === null || keyboard) return null;
  const on = open || onHandle;
  const change = (next: boolean) => {
    if (!next) {
      closing.current = true;
      setOpen(false);
      kind.pick?.(editor.view, null);
      setOnHandle(false);
      return;
    }
    // The place is read again as the menu opens: the Page may have changed above the table while
    // the pointer rested on the row or column.
    const { shown } = hovered;
    const cell = shown.matches("td, th") ? shown : shown.querySelector("td, th");
    const now = cell === null ? null : kind.find(editor, cell);
    if (now === null) return;
    setHovered(now);
    setOpen(true);
    kind.pick?.(editor.view, now.place);
  };
  const left = kind.side === "left";
  const size = left
    ? { width: HANDLE_SHORT, height: HANDLE_LONG }
    : { width: HANDLE_LONG, height: HANDLE_SHORT };
  return createPortal(
    <div
      ref={handleRef}
      data-nido-table-handle=""
      // The gap between the handle and the table is part of it, so the pointer can cross it.
      className={cn("fixed z-40 flex justify-start", !left && "flex-col")}
      style={
        left
          ? { width: size.width + HANDLE_GAP, height: size.height }
          : { width: size.width, height: size.height + HANDLE_GAP }
      }
      onPointerEnter={() => setOnHandle(true)}
      onPointerLeave={() => setOnHandle(false)}
    >
      <DropdownMenu
        open={open}
        onOpenChange={change}
        onOpenChangeComplete={(opened) => {
          if (opened) return;
          closing.current = false;
          if (!hovered.shown.isConnected) setHovered(null);
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            tabIndex={-1}
            aria-label={kind.label}
            data-on={on || undefined}
            className={cn(
              "nido-floating-surface rounded-menu flex items-center justify-center border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow)",
              on && "border-primary bg-primary text-primary-foreground",
            )}
            style={size}
            // The cursor stays where it is in the Page.
            onMouseDown={(event) => event.preventDefault()}
            // A right-click on the handle opens its menu too.
            onContextMenu={(event) => {
              event.preventDefault();
              change(true);
            }}
          >
            <UiIcon icon={kind.icon} size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label={kind.label}
          side="bottom"
          align="start"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Unless the chosen action has already put focus somewhere outside the menu.
            if (document.activeElement === document.body) editor.view.focus();
          }}
        >
          <kind.Rows parts={DROPDOWN_PARTS} editor={editor} place={place} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>,
    container,
  );
}

/** The last right-click's menu, kept after it closes so it can finish closing and give focus back. */
type CellMenuState = {
  x: number;
  y: number;
  row: RowPlace;
  column: ColumnPlace;
  key: number;
  open: boolean;
};

/** The table at `position`, as a block, or null if there's none there. */
function tableAt({ doc }: EditorState, position: number): Blocks | null {
  const table = doc.nodeAt(position);
  if (table?.type.spec.tableRole !== "table") return null;
  return { from: position, to: position + table.nodeSize };
}

function CellMenu({
  editor,
  writtenAs = () => undefined,
  onMoveTo,
}: {
  editor: Editor;
  writtenAs?: WrittenAs;
  onMoveTo?: (blocks: Blocks) => void;
}) {
  const canMoveTo = onMoveTo !== undefined;
  const [menu, setMenu] = useState<CellMenuState | null>(null);
  /** The whole table's actions, kept while the menu closes. */
  const [rows, setRows] = useState<BlockRow[][]>([]);
  const row = usePlace(editor, menu?.row ?? null);
  const column = usePlace(editor, menu?.column ?? null);
  const cell = useRef<number | null>(null);
  const pointer = useRef<string>("mouse");
  // What the right button last pressed on.
  const pressed = useRef<EventTarget | null>(null);

  useEffect(() => {
    const { dom } = editor.view;
    let opened = 0;
    const listening = dom.ownerDocument;
    const onPointerDown = (event: PointerEvent) => {
      pointer.current = event.pointerType;
      pressed.current = event.button === 2 ? event.target : null;
    };
    const onKeyDown = () => {
      pointer.current = "keyboard";
    };
    const onContextMenu = (event: MouseEvent) => {
      if (pointer.current === "touch" || pointer.current === "pen" || !showsHandles(editor)) return;
      const { target } = event;
      // A link Nido opens shows its own popup (`PageEditor`), for the Menu key as for a
      // right-click, which go to the link under the cursor or the button.
      const showsLinkPopup = (under: EventTarget | null) => {
        const link = under instanceof Element ? under.closest("a[data-link]") : null;
        return (
          link instanceof HTMLAnchorElement && !event.shiftKey && linkPlace(link, dom) !== null
        );
      };
      let inside: number;
      let x = event.clientX;
      let y = event.clientY;
      if (pointer.current === "keyboard") {
        if (!(target instanceof Node) || !dom.contains(target)) return;
        if (showsLinkPopup(linkAtCursor(editor.view))) return;
        // The Menu key: the cell with the cursor, the menu under the cursor.
        inside = editor.state.selection.from;
        const caret = editor.view.coordsAtPos(inside);
        x = caret.left;
        y = caret.bottom;
      } else {
        // The cell the right button pressed on, or else the right-click's own: while a menu's side
        // list is open, the right-click goes to the menu, though it was made on the Page; while a
        // handle's menu is open, the press goes to its backdrop.
        const cellOf = (under: EventTarget | null) => {
          const found = under instanceof Element ? under.closest("td, th") : null;
          return found !== null && dom.contains(found) ? found : null;
        };
        const under = cellOf(pressed.current) ? pressed.current : target;
        const shown = cellOf(under);
        pressed.current = null;
        if (shown === null) return;
        if (showsLinkPopup(under)) return;
        inside = editor.view.posAtDOM(shown, 0);
        // A right click with no place given opens under its cell.
        if (x === 0 && y === 0) {
          const box = shown.getBoundingClientRect();
          x = box.left;
          y = box.bottom;
        }
      }
      const found = around(editor.state, inside);
      if (found === null) return;
      event.preventDefault();
      opened += 1;
      cell.current = inside;
      const table = tableAt(editor.state, found.table);
      if (table !== null) setRows(blockRows(editor.state, table, { canMoveTo }));
      setMenu({
        x,
        y,
        row: { table: found.table, row: found.row },
        column: { table: found.table, column: found.column },
        key: opened,
        open: true,
      });
    };
    listening.addEventListener("pointerdown", onPointerDown, true);
    listening.addEventListener("keydown", onKeyDown, true);
    listening.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      listening.removeEventListener("pointerdown", onPointerDown, true);
      listening.removeEventListener("keydown", onKeyDown, true);
      listening.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [editor, canMoveTo]);

  // The clicked cell moves with the Page's changes while the menu is open.
  useEffect(() => {
    if (menu === null) return;
    const follow = ({ transaction }: { transaction: Transaction }) => {
      if (cell.current === null || !transaction.docChanged) return;
      const mapped = transaction.mapping.mapResult(cell.current);
      cell.current = mapped.deleted ? null : mapped.pos;
    };
    editor.on("transaction", follow);
    return () => {
      editor.off("transaction", follow);
    };
  }, [editor, menu]);

  // The rows follow the page's changes too, and the menu closes once its table is gone.
  useEffect(() => {
    if (menu === null || !menu.open) return;
    const update = () => {
      const at = row();
      const table = at && tableAt(editor.state, at.table);
      if (table) setRows(blockRows(editor.state, table, { canMoveTo }));
      else setMenu({ ...menu, open: false });
    };
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  });

  if (menu === null) return null;
  const run = (action: BlockRow["action"]) => {
    const at = row();
    const table = at && tableAt(editor.state, at.table);
    if (table) runBlockAction(editor, action, table, writtenAs, onMoveTo);
  };
  const anchor = {
    getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0),
  };
  return (
    <ContextMenu
      key={menu.key}
      open={menu.open}
      onOpenChange={(next) => {
        if (!next) setMenu({ ...menu, open: false });
      }}
    >
      <ContextMenuContent
        aria-label="Table actions"
        anchor={anchor}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Unless Move to… has already put focus in its window.
          const focused = document.activeElement;
          if (focused === document.body || focused?.closest('[role="menu"]')) editor.view.focus();
        }}
      >
        <Group label="Row" icon="ui.table.row">
          <RowActionRows parts={CONTEXT_PARTS} editor={editor} place={row} />
        </Group>
        <Group label="Column" icon="ui.table.column">
          <ColumnActionRows parts={CONTEXT_PARTS} editor={editor} place={column} />
        </Group>
        <ContextMenuSeparator />
        <ContextMenuItem
          onSelect={() => {
            if (cell.current !== null) clearCells(editor.state, editor.view.dispatch, cell.current);
          }}
        >
          <UiIcon icon="ui.table.cell.clear" />
          Clear contents
        </ContextMenuItem>
        {/* The last group is Delete, which this menu has below. */}
        {rows.slice(0, -1).map((group) => (
          <Fragment key={group[0]!.action.label}>
            <ContextMenuSeparator />
            {group.map(({ action, offered }) => (
              <ContextMenuItem key={action.label} disabled={!offered} onSelect={() => run(action)}>
                <UiIcon icon={action.icon} />
                {action.label}
              </ContextMenuItem>
            ))}
          </Fragment>
        ))}
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onSelect={() => {
            if (cell.current !== null)
              deleteTable(editor.state, editor.view.dispatch, cell.current);
          }}
        >
          <UiIcon icon="ui.table.delete" />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The space kept between a side list and the window's edge. */
const EDGE = 8;

/**
 * "Row" or "Column" in the right-click menu: its actions at its side, lined up with its top. Where
 * they'd pass the window's edge there, they open in place under it instead, on a light gray patch,
 * as the "/" menu's headings do, and stay so until the menu closes.
 */
function Group({
  label,
  icon,
  children,
}: {
  label: "Row" | "Column";
  icon: IconRoleId;
  children: ReactNode;
}) {
  const [inPlace, setInPlace] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const trigger = useRef<HTMLDivElement>(null);
  if (inPlace) {
    return (
      <>
        <ContextMenuItem
          aria-expanded={expanded}
          onSelect={(event) => {
            event.preventDefault();
            setExpanded((now) => !now);
          }}
        >
          <UiIcon icon={icon} />
          {label}
          <UiIcon
            icon={expanded ? "ui.scroll.up" : "ui.dropdown.indicator"}
            size={16}
            className="ml-auto"
          />
        </ContextMenuItem>
        {expanded ? (
          <div
            role="group"
            aria-label={label}
            className="rounded-menu-item my-0.5 bg-[color-mix(in_oklab,var(--foreground)_5%,var(--popover))]"
          >
            {children}
          </div>
        ) : null}
      </>
    );
  }
  return (
    <ContextMenuSub>
      {/* The same gap as the rows below, so the labels line up. */}
      <ContextMenuSubTrigger ref={trigger} className="gap-(--menu-row-gap)">
        <UiIcon icon={icon} />
        {label}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label={label} finalFocus={false}>
        <RoomCheck trigger={trigger} onNoRoom={() => setInPlace(true)} />
        {children}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** Calls `onNoRoom` before the side list shows when it wouldn't fit right of the menu. */
function RoomCheck({
  trigger,
  onNoRoom,
}: {
  trigger: RefObject<HTMLDivElement | null>;
  onNoRoom: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const list = ref.current?.parentElement;
    const menu = trigger.current?.parentElement;
    if (!list || !menu) return;
    const room = document.documentElement.clientWidth - menu.getBoundingClientRect().right - EDGE;
    if (list.getBoundingClientRect().width > room) onNoRoom();
  });
  return <span ref={ref} hidden />;
}
