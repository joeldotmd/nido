import type { IconRoleId } from "@nido/core/icon-roles";
import { cn, UiIcon, useOnScreenKeyboardBottom } from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useToastClearance } from "../use-toast-clearance";
import { PHONE_BAR_HEIGHT, PHONE_BAR_TOAST_GAP } from "./phone-bar";
import { scrollerOf, useTypedInSight } from "./typed-menu-place";

/** Shared controls for the phone's block and table menus. */

/** Leave room above the menu for the page header and the active row or handle. */
export const KEEP_FREE = 120;

/** Space above and below the block when scrolling it into view. */
export const ROOM_AROUND = 16;

/** Keep the cursor in the editor and the keyboard open when tapping a handle or menu. */
export const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

export const PHONE_ROW =
  "rounded-menu-item relative flex items-center gap-2 px-3 py-[9px] text-[16px] whitespace-nowrap select-none [--ui-icon-size:18px] [&_svg]:shrink-0";

/** Background for expanded groups such as Row, Column and Headings. */
export const PHONE_PATCH =
  "col-span-2 my-0.5 grid grid-cols-2 gap-x-1 rounded-menu-item bg-[color-mix(in_oklab,var(--foreground)_5%,transparent)]";

export const PhoneLine = () => (
  <div role="separator" className="bg-border col-span-2 -mx-1 my-1 h-px" />
);

export function PhoneItem({
  label,
  icon,
  disabled = false,
  red = false,
  onPick,
}: {
  label: string;
  icon: IconRoleId;
  disabled?: boolean;
  red?: boolean;
  onPick: () => void;
}) {
  return (
    <div
      role="menuitem"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn(
        PHONE_ROW,
        "active:bg-accent active:text-accent-foreground",
        red && "text-destructive-text",
        disabled && "pointer-events-none opacity-50",
      )}
      onClick={disabled ? undefined : onPick}
    >
      <UiIcon icon={icon} size={18} className={red ? undefined : "text-muted-foreground"} />
      <span className="min-w-0">{label}</span>
    </div>
  );
}

/** Show a chevron beside a group that expands in place. */
export function PhoneGroupItem({
  label,
  icon,
  open,
  current = false,
  onPick,
}: {
  label: string;
  icon: IconRoleId;
  open: boolean;
  /** Whether this group contains the current selection. */
  current?: boolean;
  onPick: () => void;
}) {
  return (
    <div
      role="menuitem"
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      className={cn(PHONE_ROW, (open || current) && "bg-accent text-accent-foreground")}
      onClick={onPick}
    >
      <UiIcon icon={icon} size={18} className="text-muted-foreground" />
      <span className={cn("min-w-0", open && "font-semibold")}>{label}</span>
      <span className="text-muted-foreground ms-auto inline-flex ps-4">
        <UiIcon icon={open ? "ui.scroll.up" : "ui.dropdown.indicator"} size={16} />
      </span>
    </div>
  );
}

/**
 * Show a full-width menu in two columns above the toolbar. Pass the available height to `kept` and
 * scroll its target into view whenever `changed` changes. Escape closes the menu.
 */
export function PhoneMenu({
  editor,
  label,
  kept,
  changed,
  onClose,
  children,
}: {
  editor: Editor;
  label: string;
  kept: (room: number) => DOMRect | null;
  changed: unknown;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const setPanel = useCallback((next: HTMLDivElement | null) => {
    panel.current = next;
    setElement(next);
  }, []);
  const bottom = useOnScreenKeyboardBottom();
  const inSight = useCallback(() => {
    const top = scrollerOf(editor.view.dom)?.getBoundingClientRect().top ?? 0;
    return kept((panel.current?.getBoundingClientRect().top ?? 0) - Math.max(0, top));
  }, [editor, kept]);
  useTypedInSight(editor, true, panel, inSight, changed);
  useToastClearance(element, { top: false, gap: PHONE_BAR_TOAST_GAP });
  // Focus stays in the editor. Capture Escape so it closes only the menu.
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", close, true);
    return () => document.removeEventListener("keydown", close, true);
  }, [onClose]);
  return (
    <div
      ref={setPanel}
      role="menu"
      aria-label={label}
      data-slot="phone-menu"
      className="bg-popover text-popover-foreground shadow-nido-floating fixed inset-x-0 z-50 -translate-y-full overflow-y-auto overscroll-contain border-t border-(--floating-edge)"
      // Leave the toolbar visible below the menu.
      style={{
        top: bottom - PHONE_BAR_HEIGHT,
        maxHeight: Math.max(0, bottom - PHONE_BAR_HEIGHT - KEEP_FREE),
      }}
      onMouseDown={keepFocus}
      onPointerDown={keepFocus}
    >
      <div className="grid grid-cols-2 gap-x-1 p-1">{children}</div>
    </div>
  );
}
