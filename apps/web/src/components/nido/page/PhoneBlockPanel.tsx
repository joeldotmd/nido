import { cn, UiIcon } from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { keepFocus, PHONE_PATCH, PHONE_ROW, PhoneLine } from "./PhoneMenu";
import { blocksToAddBelow, inCallout } from "./slash-menu";
import { HEADING_ROWS, slashGroups, type SlashBlockRow, type SlashRow } from "./slash-menu-items";
import { RowName } from "./SlashMenuPopup";

function PanelRow({
  row,
  open,
  compact = false,
  onPick,
}: {
  row: SlashRow;
  /** Only the Headings row reports whether its six levels are expanded. */
  open?: boolean;
  /** Reduce the gap between heading levels. */
  compact?: boolean;
  onPick: () => void;
}) {
  return (
    <div
      role="option"
      aria-label={row.name}
      aria-selected={false}
      aria-expanded={open}
      className={cn(
        PHONE_ROW,
        "active:bg-accent active:text-accent-foreground",
        compact && "py-[7px]",
        open && "bg-accent text-accent-foreground",
      )}
      onClick={onPick}
    >
      <UiIcon icon={row.icon} size={18} className="text-muted-foreground" />
      <RowName row={row} />
      {open === undefined ? null : (
        <span className="text-muted-foreground ms-auto inline-flex ps-4">
          <UiIcon icon={open ? "ui.scroll.up" : "ui.dropdown.indicator"} size={16} />
        </span>
      )}
    </div>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="col-span-2 grid grid-cols-2 gap-x-1">
      <div id={id} className="text-muted-foreground col-span-2 px-3 pt-2 pb-1 text-[14px]">
        {name}
      </div>
      {children}
    </div>
  );
}

/** Whether + would add the block inside a callout. From the title, it goes below the callout. */
function addsInCallout({ state }: Editor): boolean {
  const blocks = blocksToAddBelow(state);
  return blocks !== null && inCallout(state, blocks.from);
}

/**
 * Show the block menu in place of the keyboard. Group the rows under Basic and More, expand
 * Headings in place and scroll when the rows don't fit.
 */
export function PhoneBlockPanel({
  editor,
  height,
  open,
  onPick,
}: {
  editor: Editor;
  height: number;
  /** False while the keyboard returns. The rows then stay as they are, and a tap does nothing. */
  open: boolean;
  onPick: (row: SlashBlockRow) => void;
}) {
  const [headings, setHeadings] = useState(false);
  const [inside, setInside] = useState(() => addsInCallout(editor));
  const picked = useRef(false);
  // Arrow keys and Undo can move the cursor while the panel is open. Adding the picked block moves
  // it too, but the rows don't change then.
  useEffect(() => {
    if (!open) return;
    picked.current = false;
    const update = () => {
      if (!picked.current) setInside(addsInCallout(editor));
    };
    update();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor, open]);
  const pick = (row: SlashBlockRow) => {
    if (!open) return;
    picked.current = true;
    onPick(row);
  };
  const groups = slashGroups(inside);
  const rows = (group: SlashRow[]) =>
    group.map((row) => {
      if ("command" in row) return <PanelRow key={row.id} row={row} onPick={() => pick(row)} />;
      return [
        <PanelRow key={row.id} row={row} open={headings} onPick={() => setHeadings(!headings)} />,
        headings ? (
          <div key="six" role="group" aria-label={row.name} className={PHONE_PATCH}>
            {HEADING_ROWS.map((heading) => (
              <PanelRow key={heading.id} row={heading} compact onPick={() => pick(heading)} />
            ))}
          </div>
        ) : null,
      ];
    });
  return (
    <div
      role="listbox"
      aria-label="Block menu"
      data-slot="phone-block-panel"
      className="bg-popover text-popover-foreground fixed inset-x-0 bottom-0 z-40 overflow-y-auto overscroll-contain"
      style={{ height }}
      onMouseDown={keepFocus}
    >
      <div className="border-divider grid grid-cols-2 gap-x-1 border-t p-1">
        <Group name="Basic">{rows(groups.slice(0, -1).flat())}</Group>
        <PhoneLine />
        <Group name="More">{rows(groups.at(-1) ?? [])}</Group>
      </div>
    </div>
  );
}
