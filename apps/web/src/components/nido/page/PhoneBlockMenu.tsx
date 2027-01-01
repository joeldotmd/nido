import { cn, UiIcon } from "@nido/ui";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useCallback, useLayoutEffect, useState } from "react";
import { blocksAtCursor, inPair, type Blocks } from "./block-actions";
import { pickBlocks, pickedBlocks } from "./block-handle";
import { blockRows, blockTypes, runBlockAction, type BlockRow } from "./block-menu-rows";
import type { WrittenAs } from "./page-edits";
import {
  PHONE_PATCH,
  PHONE_ROW,
  PhoneGroupItem,
  PhoneItem,
  PhoneLine,
  PhoneMenu,
  ROOM_AROUND,
} from "./phone-menu";
import { inCallout } from "./slash-menu";
import { blockTypeGroups, HEADING_ROWS, type SlashBlockRow } from "./slash-menu-items";
import { closesPhoneTableMenu } from "./table-phone";
import { calloutAround, selectedType, turnInto, turnSelectionInto } from "./turn-into";

/** Show actions or block types for the current block or its enclosing callout. */
type View = "block" | "types" | "callout" | "callout-types";

/** Return to the previous menu. */
function Back({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <>
      <div
        role="menuitem"
        aria-label={`Back from ${label}`}
        className={cn(PHONE_ROW, "active:bg-accent col-span-2")}
        onClick={onPick}
      >
        <UiIcon icon="ui.navigation.back" size={18} className="text-muted-foreground" />
        <span className="font-semibold">{label}</span>
      </div>
      <PhoneLine />
    </>
  );
}

/** Open a submenu. Show the current type on the right when available. */
function Opens({
  label,
  icon,
  now,
  wide = false,
  disabled = false,
  onPick,
}: {
  label: string;
  icon: "ui.block.turn-into" | "nido.block.callout";
  now?: string;
  wide?: boolean;
  disabled?: boolean;
  onPick: () => void;
}) {
  return (
    <div
      role="menuitem"
      aria-label={now === undefined ? label : `${label}, ${now}`}
      aria-haspopup="menu"
      aria-disabled={disabled || undefined}
      className={cn(
        PHONE_ROW,
        "active:bg-accent active:text-accent-foreground",
        wide && "col-span-2",
        disabled && "pointer-events-none opacity-50",
      )}
      onClick={disabled ? undefined : onPick}
    >
      <UiIcon icon={icon} size={18} className="text-muted-foreground" />
      <span className="min-w-0">{label}</span>
      <span className="text-muted-foreground ms-auto inline-flex items-center gap-2 ps-4">
        {now === undefined ? null : <span className="text-[14px]">{now}</span>}
        <UiIcon icon="ui.menu.submenu" size={16} />
      </span>
    </div>
  );
}

/** Check the current type and group all six heading levels under Headings. */
function TypeRows({
  current,
  groups,
  onPick,
}: {
  current: SlashBlockRow;
  groups: ReturnType<typeof blockTypeGroups>;
  onPick: (row: SlashBlockRow) => void;
}) {
  const [headings, setHeadings] = useState(false);
  const option = (row: SlashBlockRow) => {
    const checked = row.id === current.id;
    return (
      <div
        key={row.id}
        role="menuitemradio"
        aria-label={row.name}
        aria-checked={checked}
        className={cn(PHONE_ROW, "active:bg-accent active:text-accent-foreground")}
        onClick={() => onPick(row)}
      >
        <UiIcon icon={row.icon} size={18} className="text-muted-foreground" />
        <span className="min-w-0">{row.name}</span>
        {checked ? (
          <span className="ms-auto inline-flex ps-4">
            <UiIcon icon="ui.menu.checked" size={16} />
          </span>
        ) : null}
      </div>
    );
  };
  const callout = groups.at(-1)![0]!.id === "callout" ? groups.at(-1)![0]! : null;
  return (
    <>
      {groups.flat().map((row) => {
        if ("command" in row) return row === callout ? null : option(row);
        return [
          <PhoneGroupItem
            key={row.id}
            label={row.name}
            icon={row.icon}
            open={headings}
            current={current.look === "heading"}
            onPick={() => setHeadings(!headings)}
          />,
          headings ? (
            <div key="six" role="group" aria-label={row.name} className={PHONE_PATCH}>
              {HEADING_ROWS.map(option)}
            </div>
          ) : null,
        ];
      })}
      {callout !== null && "command" in callout ? (
        <>
          <PhoneLine />
          {option(callout)}
        </>
      ) : null}
    </>
  );
}

/** Show move actions on the left and Copy and Duplicate on the right. */
export function PhoneMoveRows({
  rows,
  onPick,
}: {
  rows: BlockRow[][];
  onPick: (row: BlockRow) => void;
}) {
  return (
    <div className="col-span-2 grid grid-flow-col grid-cols-2 grid-rows-2 gap-x-1">
      {rows
        .flat()
        .filter(({ action }) => action.variant === undefined && !("movesTo" in action))
        .map((row) => (
          <PhoneItem
            key={row.action.label}
            label={row.action.label}
            icon={row.action.icon}
            disabled={!row.offered}
            onPick={() => onPick(row)}
          />
        ))}
    </div>
  );
}

/** Show Move to… on its own row with a divider below it. Omit both if the action is missing. */
export function PhoneMoveTo({
  rows,
  onPick,
}: {
  rows: BlockRow[][];
  onPick: (row: BlockRow) => void;
}) {
  const row = rows.flat().find(({ action }) => "movesTo" in action);
  if (row === undefined) return null;
  return (
    <>
      <div role="none" className="col-span-2">
        <PhoneItem
          label={row.action.label}
          icon={row.action.icon}
          disabled={!row.offered}
          onPick={() => onPick(row)}
        />
      </div>
      <PhoneLine />
    </>
  );
}

/**
 * Open the handle menu's actions above the phone toolbar. Turn into shows block types. Callout
 * switches to the enclosing callout. Highlight the affected blocks until an action, an edit or a
 * cursor move closes the menu.
 */
export function PhoneBlockMenu({
  editor,
  writtenAs,
  onMoveTo,
  onClose,
}: {
  editor: Editor;
  writtenAs: WrittenAs;
  /** Open the Move to window. Omit this callback to hide Move to… */
  onMoveTo?: (blocks: Blocks) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<View>("block");
  const around = view === "callout" || view === "callout-types";
  const [blocks, setBlocks] = useState<Blocks | null>(() => blocksAtCursor(editor.state));

  // Highlight the whole callout in both its actions and its type list.
  useLayoutEffect(() => {
    const own = blocksAtCursor(editor.state);
    const next = own && around ? calloutAround(editor.state, own) : own;
    if (next === null) return onClose();
    setBlocks(next);
    editor.view.dispatch(pickBlocks(editor.state, next));
  }, [editor, around, onClose]);
  useLayoutEffect(() => {
    const change = ({ transaction }: { transaction: Transaction }) => {
      const now = pickedBlocks(editor.state);
      if (closesPhoneTableMenu(transaction) || now === null) onClose();
      else setBlocks(now);
    };
    editor.on("transaction", change);
    return () => {
      // Stop listening before clearing the highlight so the editor doesn't treat the blocks as
      // missing.
      editor.off("transaction", change);
      if (!editor.isDestroyed) editor.view.dispatch(pickBlocks(editor.state, null));
    };
  }, [editor, onClose]);

  // Keep the selected blocks above the menu if they fit. Otherwise keep the cursor's line visible.
  const kept = useCallback(
    (room: number) => {
      const { state, view: page } = editor;
      const boxes: DOMRect[] = [];
      if (blocks !== null) {
        state.doc.nodesBetween(blocks.from, blocks.to, (_node, position) => {
          if (position < blocks.from) return true;
          const element = page.nodeDOM(position);
          if (element instanceof HTMLElement) boxes.push(element.getBoundingClientRect());
          return false;
        });
      }
      const [first, last] = [boxes[0], boxes.at(-1)];
      if (first && last && last.bottom - first.top + ROOM_AROUND <= room) {
        return new DOMRect(first.left, first.top, first.width, last.bottom - first.top);
      }
      const { left, top, bottom } = page.coordsAtPos(state.selection.head);
      return new DOMRect(left, top, 0, bottom - top);
    },
    [editor, blocks],
  );

  if (blocks === null) return null;
  const { state } = editor;
  const single = blockTypes(state, blocks);
  const several = single === null ? selectedType(state, blocks) : null;
  const types =
    single ??
    (several && {
      current: several,
      groups: blockTypeGroups(several, inCallout(state, blocks.from)),
      offered: !inPair(state, blocks),
    });
  const rows = blockRows(state, blocks, { canMoveTo: onMoveTo !== undefined });
  const run = ({ action }: BlockRow) => {
    onClose();
    runBlockAction(editor, action, blocks, writtenAs, onMoveTo);
  };
  const changed = `${view} ${blocks.from}`;

  if ((view === "types" || view === "callout-types") && types !== null) {
    return (
      <PhoneMenu editor={editor} label="Turn into" kept={kept} changed={changed} onClose={onClose}>
        <Back label="Turn into" onPick={() => setView(around ? "callout" : "block")} />
        <TypeRows
          current={types.current}
          groups={types.groups}
          onPick={(row) => {
            onClose();
            if (single !== null) turnInto(editor, blocks, row, writtenAs);
            else turnSelectionInto(editor, row);
          }}
        />
      </PhoneMenu>
    );
  }
  const remove = rows.flat().filter(({ action }) => action.variant === "destructive");
  const callout = view === "block" ? calloutAround(state, blocks) : null;
  return (
    <PhoneMenu
      editor={editor}
      label="Block actions"
      kept={kept}
      changed={changed}
      onClose={onClose}
    >
      {view === "callout" ? <Back label="Callout" onPick={() => setView("block")} /> : null}
      {types !== null ? (
        <>
          <Opens
            label="Turn into"
            icon="ui.block.turn-into"
            now={types.current.name}
            wide
            disabled={!types.offered}
            onPick={() => setView(around ? "callout-types" : "types")}
          />
          <PhoneLine />
        </>
      ) : null}
      <PhoneMoveRows rows={rows} onPick={run} />
      <PhoneLine />
      <PhoneMoveTo rows={rows} onPick={run} />
      {remove.map((row) => (
        <PhoneItem
          key={row.action.label}
          label={row.action.label}
          icon={row.action.icon}
          red
          disabled={!row.offered}
          onPick={() => run(row)}
        />
      ))}
      {callout !== null ? (
        <Opens label="Callout" icon="nido.block.callout" onPick={() => setView("callout")} />
      ) : null}
    </PhoneMenu>
  );
}
