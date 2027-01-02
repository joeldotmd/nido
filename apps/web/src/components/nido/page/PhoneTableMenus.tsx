import type { IconRoleId } from "@nido/core/icon-roles";
import {
  cn,
  UiIcon,
  useGlassTheme,
  useOnScreenKeyboard,
  useOnScreenKeyboardBottom,
  usePortalContainer,
} from "@nido/ui";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { PHONE_BAR_HEIGHT } from "./phone-bar";
import {
  keepFocus,
  ROOM_AROUND,
  PHONE_PATCH,
  PHONE_ROW,
  PhoneGroupItem,
  PhoneItem,
  PhoneLine,
  PhoneMenu,
} from "./PhoneMenu";
import type { WrittenAs } from "./page-edits";
import { PhoneMoveRows, PhoneMoveTo } from "./PhoneBlockMenu";
import type { Blocks } from "./block-actions";
import { pickBlocks } from "./block-handle";
import { blockRows, runBlockAction, type BlockRow } from "./block-menu-rows";
import { deleteTable } from "./table-add-delete";
import { pickRow } from "./table-cell-view";
import { alignColumn, columnActions, columnAlignment, runColumnAction } from "./table-columns";
import {
  ALIGNMENTS,
  COLUMN_GROUPS_AFTER,
  COLUMN_GROUPS_BEFORE,
  ROW_GROUPS,
  type MenuRow,
} from "./table-menu-rows";
import {
  closePhoneTableMenu,
  closesPhoneTableMenu,
  phoneColumnHandle,
  phoneRowHandle,
  phoneTableAt,
  phoneTableMenuOf,
  togglePhoneTableGroup,
  togglePhoneTableMenu,
  type Box,
  type PhoneTableMenu,
  type PhoneTablePlace,
} from "./table-phone";
import { clearCells, rowActions, runRowAction } from "./table-rows";

/** The menus' names, as on desktop. */
const NAMES: Record<PhoneTableMenu["kind"], string> = {
  row: "Row actions",
  column: "Column actions",
  table: "Table actions",
};

const samePlace = (one: PhoneTablePlace | null, other: PhoneTablePlace | null) =>
  JSON.stringify(one) === JSON.stringify(other);

/** The table at `position`, as a block. */
const tableAt = (editor: Editor, position: number): Blocks => ({
  from: position,
  to: position + (editor.state.doc.nodeAt(position)?.nodeSize ?? 0),
});

/** The box `element` scrolls in: its nearest ancestor that can scroll up and down. */
function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return document.scrollingElement;
}

/** The cell at `place` as shown, with its row, its column's header cell and its table. */
function shownCell(editor: Editor, place: PhoneTablePlace) {
  const cell = editor.view.nodeDOM(place.cell);
  if (!(cell instanceof HTMLTableCellElement)) return null;
  const row = cell.parentElement;
  const table = cell.closest("table");
  const header = table?.rows[0]?.cells[cell.cellIndex];
  if (!row || !table || !header) return null;
  return { cell, row, header, table };
}

type HandleBoxes = {
  row: { area: Box; handle: Box } | null;
  column: { area: Box; handle: Box } | null;
};

/** Whether `box` shows between the top of the Page's scroller and the bar. */
const inSight = (box: Box, top: number, bottom: number) =>
  box.top >= top && box.top + box.height <= bottom;

/**
 * The handles' places, measured again when the Page or the table scrolls or the Page changes. A
 * handle is null while it's under the Page's header or the bar, or its column is scrolled out of
 * the table's box.
 */
function useHandles(editor: Editor, place: PhoneTablePlace): HandleBoxes | null {
  const [handles, setHandles] = useState<HandleBoxes | null>(null);
  const bottom = useOnScreenKeyboardBottom();
  useLayoutEffect(() => {
    const measure = () => {
      const shown = shownCell(editor, place);
      const scroller = scrollerOf(editor.view.dom);
      if (shown === null || scroller === null) {
        setHandles(null);
        return;
      }
      const page = scroller.getBoundingClientRect();
      const table = shown.table.getBoundingClientRect();
      const top = Math.max(0, page.top);
      const end = bottom - PHONE_BAR_HEIGHT;
      const row = phoneRowHandle(table, shown.row.getBoundingClientRect(), Math.max(0, page.left));
      const column = phoneColumnHandle(table, shown.header.getBoundingClientRect());
      const next = {
        row: inSight(row.handle, top, end) ? row : null,
        column: column !== null && inSight(column.handle, top, end) ? column : null,
      };
      setHandles((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    measure();
    let frame = 0;
    const measureSoon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    window.addEventListener("scroll", measureSoon, { capture: true, passive: true });
    window.addEventListener("resize", measureSoon);
    editor.on("transaction", measureSoon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measureSoon, { capture: true });
      window.removeEventListener("resize", measureSoon);
      editor.off("transaction", measureSoon);
    };
  }, [editor, place, bottom]);
  return handles;
}

/**
 * Handles show for the cursor's row and column in a table Core can save, but not while words or
 * cells are selected. They take taps in the margin and above the table, never on a cell. A menu
 * opens above the bar so the keyboard stays open, and the Page scrolls to keep the row or the
 * column's handle in view.
 */
export function PhoneTableMenus({
  editor,
  writtenAs = () => undefined,
  onMoveTo,
}: {
  editor: Editor;
  /** The text of a block that hasn't changed since it was read, for Copy. */
  writtenAs?: WrittenAs;
  /** Open the Move to window for the whole table. Omit this callback to hide Move to… */
  onMoveTo?: (blocks: Blocks) => void;
}) {
  const keyboard = useOnScreenKeyboard();
  const store = phoneTableMenuOf(editor);
  const menu = useSyncExternalStore(store.subscribe, store.current, () => null);
  const [place, setPlace] = useState<PhoneTablePlace | null>(null);
  const container = usePortalContainer() ?? document.body;

  useEffect(() => {
    if (!keyboard) {
      setPlace(null);
      return;
    }
    const update = () => {
      const next = editor.isEditable && editor.view.hasFocus() ? phoneTableAt(editor.state) : null;
      setPlace((now) => (samePlace(now, next) ? now : next));
    };
    update();
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", update);
    return () => {
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", update);
    };
  }, [editor, keyboard]);

  // The menu closes with the keyboard, out of the table, and as the Page or the cursor changes.
  useEffect(() => {
    if (place === null) closePhoneTableMenu(editor);
  }, [editor, place]);
  useEffect(() => {
    if (menu === null) return;
    const close = ({ transaction }: { transaction: Transaction }) => {
      if (closesPhoneTableMenu(transaction)) closePhoneTableMenu(editor);
    };
    editor.on("transaction", close);
    return () => {
      editor.off("transaction", close);
    };
  }, [editor, menu]);

  // The row is tinted while its menu is open. `place` stays the same object while it's the same.
  const picked = menu?.kind === "row" ? (place?.row ?? null) : null;
  useEffect(() => {
    if (picked === null) return;
    pickRow(editor.view, picked);
    return () => {
      if (!editor.isDestroyed) pickRow(editor.view, null);
    };
  }, [editor, picked]);

  // The whole table is outlined while "Table"'s menu is open.
  const whole = menu?.kind === "table" ? (place?.row.table ?? null) : null;
  useEffect(() => {
    if (whole === null) return;
    editor.view.dispatch(pickBlocks(editor.state, tableAt(editor, whole)));
    return () => {
      if (!editor.isDestroyed) editor.view.dispatch(pickBlocks(editor.state, null));
    };
  }, [editor, whole]);

  if (place === null) return null;
  return createPortal(
    <>
      {place.handles ? <Handles editor={editor} place={place} open={menu?.kind ?? null} /> : null}
      {menu ? (
        <Panel
          editor={editor}
          menu={menu}
          place={place}
          writtenAs={writtenAs}
          onMoveTo={onMoveTo}
        />
      ) : null}
    </>,
    container,
  );
}

/** The handles of the cursor's row and column, those in sight. */
function Handles({
  editor,
  place,
  open,
}: {
  editor: Editor;
  place: PhoneTablePlace;
  open: PhoneTableMenu["kind"] | null;
}) {
  const handles = useHandles(editor, place);
  return (
    <>
      {handles?.row ? (
        <Handle
          kind="row"
          shown={handles.row}
          open={open === "row"}
          onPress={() => togglePhoneTableMenu(editor, "row")}
        />
      ) : null}
      {handles?.column ? (
        <Handle
          kind="column"
          shown={handles.column}
          open={open === "column"}
          onPress={() => togglePhoneTableMenu(editor, "column")}
        />
      ) : null}
    </>
  );
}

/** A handle: the area that takes the tap, with the handle drawn in it as on desktop. */
function Handle({
  kind,
  shown: { area, handle },
  open,
  onPress,
}: {
  kind: "row" | "column";
  shown: { area: Box; handle: Box };
  open: boolean;
  onPress: () => void;
}) {
  const surface = useGlassTheme();
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={NAMES[kind]}
      aria-haspopup="menu"
      aria-expanded={open}
      data-nido-table-handle=""
      data-on={open || undefined}
      className="fixed z-40 touch-manipulation"
      style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      onMouseDown={keepFocus}
      onPointerDown={keepFocus}
      onClick={onPress}
    >
      <span
        {...surface}
        aria-hidden
        className={cn(
          surface.className,
          "nido-floating-surface rounded-menu absolute flex items-center justify-center border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow)",
          open && "border-primary bg-primary text-primary-foreground",
        )}
        style={{
          left: handle.left - area.left,
          top: handle.top - area.top,
          width: handle.width,
          height: handle.height,
        }}
      >
        <UiIcon
          icon={kind === "row" ? "ui.table.row.handle" : "ui.table.column.handle"}
          size={14}
        />
      </span>
    </button>
  );
}

/**
 * The first two groups, the inserts and the moves, each run down their own column. Later groups go
 * two actions to a line, with a line between groups.
 */
function Groups<Action extends string>({
  groups,
  offered,
  run,
  between,
}: {
  groups: MenuRow<Action>[][];
  offered: Record<Action, boolean> | null;
  run: (action: Action) => void;
  /** What goes after the first two groups, as a column's alignment. */
  between?: ReactNode;
}) {
  const item = (row: MenuRow<Action>) => (
    <PhoneItem
      key={row.action}
      label={row.label}
      icon={row.icon}
      disabled={offered?.[row.action] !== true}
      red={row.action === "delete"}
      onPick={() => run(row.action)}
    />
  );
  const [inserts = [], moves = [], ...rest] = groups;
  return (
    <>
      <div className="col-span-2 grid grid-flow-col grid-cols-2 grid-rows-2 gap-x-1">
        {inserts.map(item)}
        {moves.map(item)}
      </div>
      {between}
      {rest.map((group) => [<PhoneLine key={`line-${group[0]!.action}`} />, ...group.map(item)])}
    </>
  );
}

/** The row's actions, for the cursor's row. */
function RowRows({ editor, place, done }: RowsProps) {
  return (
    <Groups
      groups={ROW_GROUPS}
      offered={rowActions(editor.state, place.row)}
      run={(action) => {
        done();
        runRowAction(editor.state, editor.view.dispatch, place.row, action);
      }}
    />
  );
}

/** The column's actions, for the cursor's column, its alignment in one line of three. */
function ColumnRows({ editor, place, done }: RowsProps) {
  const align = columnAlignment(editor.state, place.column);
  const alignment = (
    <>
      <PhoneLine />
      <div role="group" aria-label="Alignment" className="col-span-2">
        <div className="text-muted-foreground px-3 pt-1.5 pb-0.5 text-[13px] font-medium">
          Alignment
        </div>
        <div className="grid grid-cols-3 gap-x-1">
          {ALIGNMENTS.map((row) => {
            const name = row.action.charAt(0).toUpperCase() + row.action.slice(1);
            const checked = align === row.action;
            return (
              <div
                key={row.action}
                role="menuitemradio"
                aria-label={name}
                aria-checked={checked}
                className={cn(PHONE_ROW, "active:bg-accent active:text-accent-foreground px-2.5")}
                onClick={() => {
                  done();
                  alignColumn(editor.state, editor.view.dispatch, place.column, row.action);
                }}
              >
                <UiIcon icon={row.icon} size={18} className="text-muted-foreground" />
                <span className="min-w-0">{name}</span>
                {checked ? (
                  <span className="ms-auto inline-flex ps-1">
                    <UiIcon icon="ui.menu.checked" size={16} />
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
  return (
    <Groups
      groups={[...COLUMN_GROUPS_BEFORE, ...COLUMN_GROUPS_AFTER]}
      offered={columnActions(editor.state, place.column)}
      run={(action) => {
        done();
        runColumnAction(editor.state, editor.view.dispatch, place.column, action);
      }}
      between={alignment}
    />
  );
}

type RowsProps = { editor: Editor; place: PhoneTablePlace; done: () => void };

/** The open menu, full width above the bar, in two columns. */
function Panel({
  editor,
  menu,
  place,
  writtenAs,
  onMoveTo,
}: {
  editor: Editor;
  menu: PhoneTableMenu;
  place: PhoneTablePlace;
  writtenAs: WrittenAs;
  onMoveTo?: (blocks: Blocks) => void;
}) {
  const done = useCallback(() => closePhoneTableMenu(editor), [editor]);
  // The Page scrolls so the row, or the column's handle, stays in view above the menu. For
  // "Table"'s menu that's the whole table where it fits.
  const kept = useCallback(
    (room: number) => {
      const shown = shownCell(editor, place);
      if (shown === null) return null;
      const table = shown.table.getBoundingClientRect();
      if (menu.kind === "table" && table.height + ROOM_AROUND <= room) return table;
      if (menu.kind !== "column") return shown.row.getBoundingClientRect();
      const handle = phoneColumnHandle(
        shown.table.getBoundingClientRect(),
        shown.header.getBoundingClientRect(),
      );
      if (handle === null) return null;
      const { left, top, width, height } = handle.handle;
      return new DOMRect(left, top, width, height);
    },
    [editor, place, menu.kind],
  );

  let rows: ReactNode;
  if (menu.kind === "row") rows = <RowRows editor={editor} place={place} done={done} />;
  else if (menu.kind === "column") rows = <ColumnRows editor={editor} place={place} done={done} />;
  else {
    const group = (open: "row" | "column") => (
      <div
        key={`${open}-group`}
        role="group"
        aria-label={open === "row" ? "Row" : "Column"}
        className={PHONE_PATCH}
      >
        {open === "row" ? (
          <RowRows editor={editor} place={place} done={done} />
        ) : (
          <ColumnRows editor={editor} place={place} done={done} />
        )}
      </div>
    );
    const table = tableAt(editor, place.row.table);
    const blocks = blockRows(editor.state, table, { canMoveTo: onMoveTo !== undefined });
    const run = ({ action }: BlockRow) => {
      done();
      runBlockAction(editor, action, table, writtenAs, onMoveTo);
    };
    rows = (
      <>
        <PhoneGroupItem
          label="Row"
          icon="ui.table.row"
          open={menu.group === "row"}
          onPick={() => togglePhoneTableGroup(editor, "row")}
        />
        <PhoneGroupItem
          label="Column"
          icon="ui.table.column"
          open={menu.group === "column"}
          onPick={() => togglePhoneTableGroup(editor, "column")}
        />
        {menu.group ? group(menu.group) : null}
        <PhoneItem
          label="Clear contents"
          icon="ui.table.cell.clear"
          onPick={() => {
            done();
            clearCells(editor.state, editor.view.dispatch, place.cell + 1);
          }}
        />
        <PhoneLine />
        <PhoneMoveRows rows={blocks} onPick={run} />
        <PhoneLine />
        <PhoneMoveTo rows={blocks} onPick={run} />
        <PhoneItem
          label="Delete"
          icon="ui.table.delete"
          red
          onPick={() => {
            done();
            deleteTable(editor.state, editor.view.dispatch, place.cell + 1);
          }}
        />
      </>
    );
  }
  return (
    <PhoneMenu editor={editor} label={NAMES[menu.kind]} kept={kept} changed={menu} onClose={done}>
      {rows}
    </PhoneMenu>
  );
}
