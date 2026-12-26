import { useRef, useState, type PointerEvent, type ReactElement } from "react";
import {
  Button,
  UiIcon,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuCheckboxItem,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuCheckboxItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@nido/ui";
import { InfoTooltip } from "./InfoTooltip";
import { openKeyboardMenuUnder } from "./ItemContextMenu";
import { useAppWindow } from "./app-window";
import { ariaShortcut, useShortcutHint, type ShortcutCommand } from "./keyboard-shortcuts";
import { isMacPlatform } from "./use-show-hidden";
import { tabPanel, type PanelPosition, type WorkspaceTab } from "./workspace-context";

/** The panels "Move to…" lists, in their order on screen. */
export const MOVE_TO_PANELS = [
  { position: "left", label: "Left panel" },
  { position: "main", label: "Main panel" },
  { position: "right", label: "Right panel" },
] as const satisfies readonly { position: PanelPosition; label: string }[];

/**
 * A tab menu's item: what it says, and the tabs it closes. It's disabled when there are none.
 * `closesTab` marks "Close tab", which shows the close shortcut where it closes the tab shown.
 */
type TabMenuItem = { label: string; closing: WorkspaceTab[]; closesTab?: true };

/**
 * The shortcut a menu item shows, as this keyboard labels it, and its `aria-keyshortcuts`, which
 * screen readers read instead of the hint.
 */
function useMenuShortcut(command: ShortcutCommand) {
  const appWindow = useAppWindow();
  return {
    hint: useShortcutHint(command),
    aria: ariaShortcut(command, isMacPlatform(), appWindow),
  };
}

/** The tab menus' items for `tab`, or for no tab when the page shown has none. */
export function tabMenuItems(tabs: WorkspaceTab[], tab: WorkspaceTab | null): TabMenuItem[] {
  const index = tab === null ? -1 : tabs.findIndex((open) => open.key === tab.key);
  const has = index !== -1;
  return [
    { label: "Close tab", closing: has ? tabs.slice(index, index + 1) : [], closesTab: true },
    { label: "Close other tabs", closing: has ? tabs.filter((_, at) => at !== index) : [] },
    { label: "Close tabs to the right", closing: has ? tabs.slice(index + 1) : [] },
    { label: "Close all tabs", closing: tabs },
  ];
}

/**
 * While the menu fades out, its items ignore the pointer. Otherwise the page changing under it
 * counts as the pointer leaving an item, and the menu takes focus back into itself as it closes, away
 * from the empty panel's title, which takes focus as it shows.
 */
function useClosingMenu() {
  const [open, setOpen] = useState(false);
  const ignoreWhileClosing = (event: PointerEvent<HTMLElement>) => {
    if (!open) event.preventDefault();
  };
  return {
    onOpenChange: setOpen,
    itemProps: { onPointerMove: ignoreWhileClosing, onPointerLeave: ignoreWhileClosing },
  };
}

/**
 * "Move to…"'s submenu leaves focus alone as it closes after a move, since the moved tab takes it
 * in its new row; its own item may be gone by then. Any other close puts focus back as usual.
 */
function useMoveFocus() {
  const moved = useRef(false);
  return {
    onOpenChange: (open: boolean) => {
      if (open) moved.current = false;
    },
    finalFocus: () => !moved.current,
    moved: () => {
      moved.current = true;
    },
  };
}

type TabMenuProps = {
  tabs: WorkspaceTab[];
  /**
   * Closes `closing`. When the shown tab is among them, `then` shows instead, if it stays open.
   */
  onClose(closing: WorkspaceTab[], then: WorkspaceTab | null): void;
  /** Whether a closed tab can be reopened; "Reopen closed tab" is disabled when not. */
  canReopen: boolean;
  /** Reopens the tabs closed last. */
  onReopen(): void;
  /** Runs as the menu closes; it can take focus from where the menu would put it back. */
  onCloseAutoFocus(event: Event): void;
  /** Moves a tab to another panel. Without it, as on a phone, there's no "Move to…". */
  onMove?(tab: WorkspaceTab, panel: PanelPosition): void;
};

/**
 * A tab's right-click menu on `children`, its tab: the close items, then "Reopen closed tab". A long press opens it on touch screens, and
 * the Menu key or Shift+F10 under the tab. It's shadcn's ContextMenu, so Base UI handles the
 * keyboard and focus. "Close tab" shows its shortcut only on the tab shown, the one it closes.
 */
export function TabContextMenu({
  tab,
  shown,
  tabs,
  onClose,
  canReopen,
  onReopen,
  onCloseAutoFocus,
  onMove,
  children,
}: TabMenuProps & { tab: WorkspaceTab; shown: boolean; children: ReactElement }) {
  const { onOpenChange, itemProps } = useClosingMenu();
  const moveFocus = useMoveFocus();
  const closeShortcut = useMenuShortcut("tabs.close");
  const reopenShortcut = useMenuShortcut("tabs.reopen");
  return (
    <ContextMenu modal={false} onOpenChange={onOpenChange}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => openKeyboardMenuUnder(event, event.currentTarget)}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`Actions for ${tab.label} tab`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {tabMenuItems(tabs, tab).map(({ label, closing, closesTab }) => {
          const shortcut = closesTab && shown ? closeShortcut : null;
          return (
            <ContextMenuItem
              key={label}
              {...itemProps}
              disabled={closing.length === 0}
              aria-keyshortcuts={shortcut?.aria}
              onSelect={() => onClose(closing, tab)}
            >
              {label}
              {shortcut ? (
                <ContextMenuShortcut aria-hidden className="pl-4">
                  {shortcut.hint}
                </ContextMenuShortcut>
              ) : null}
            </ContextMenuItem>
          );
        })}
        {onMove ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuSub onOpenChange={moveFocus.onOpenChange}>
              <ContextMenuSubTrigger {...itemProps}>Move to…</ContextMenuSubTrigger>
              <ContextMenuSubContent finalFocus={moveFocus.finalFocus}>
                {MOVE_TO_PANELS.map(({ position, label }) => (
                  <ContextMenuCheckboxItem
                    key={position}
                    {...itemProps}
                    checked={tabPanel(tab) === position}
                    onCheckedChange={() => {
                      moveFocus.moved();
                      onMove(tab, position);
                    }}
                  >
                    {label}
                  </ContextMenuCheckboxItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          </>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem
          {...itemProps}
          disabled={!canReopen}
          aria-keyshortcuts={reopenShortcut.aria}
          onSelect={onReopen}
        >
          Reopen closed tab
          <ContextMenuShortcut aria-hidden className="pl-4">
            {reopenShortcut.hint}
          </ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The "Tab actions" button at the end of the tabs row: the tab menu for the tab shown. */
export function TabActionsMenu({
  tabs,
  activeTab,
  onClose,
  canReopen,
  onReopen,
  onCloseAutoFocus,
  onMove,
}: TabMenuProps & { activeTab: WorkspaceTab | null }) {
  const { onOpenChange, itemProps } = useClosingMenu();
  const moveFocus = useMoveFocus();
  const closeShortcut = useMenuShortcut("tabs.close");
  const reopenShortcut = useMenuShortcut("tabs.reopen");
  return (
    <DropdownMenu modal={false} onOpenChange={onOpenChange}>
      <InfoTooltip label="Tab actions">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Tab actions">
            <UiIcon icon="ui.action.more" />
          </Button>
        </DropdownMenuTrigger>
      </InfoTooltip>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        {tabMenuItems(tabs, activeTab).map(({ label, closing, closesTab }) => {
          const shortcut = closesTab ? closeShortcut : null;
          return (
            <DropdownMenuItem
              key={label}
              {...itemProps}
              disabled={closing.length === 0}
              aria-keyshortcuts={shortcut?.aria}
              onSelect={() => onClose(closing, activeTab)}
            >
              {label}
              {shortcut ? (
                <DropdownMenuShortcut aria-hidden className="pl-4">
                  {shortcut.hint}
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          );
        })}
        {onMove && activeTab ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub onOpenChange={moveFocus.onOpenChange}>
              <DropdownMenuSubTrigger {...itemProps}>Move to…</DropdownMenuSubTrigger>
              <DropdownMenuSubContent finalFocus={moveFocus.finalFocus}>
                {MOVE_TO_PANELS.map(({ position, label }) => (
                  <DropdownMenuCheckboxItem
                    key={position}
                    {...itemProps}
                    checked={tabPanel(activeTab) === position}
                    onCheckedChange={() => {
                      moveFocus.moved();
                      onMove(activeTab, position);
                    }}
                  >
                    {label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          {...itemProps}
          disabled={!canReopen}
          aria-keyshortcuts={reopenShortcut.aria}
          onSelect={onReopen}
        >
          Reopen closed tab
          <DropdownMenuShortcut aria-hidden className="pl-4">
            {reopenShortcut.hint}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
