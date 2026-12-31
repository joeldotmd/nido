import type { ItemSummary } from "@nido/core/content-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import { Fragment, useContext, useEffect, type ComponentType, type ReactNode } from "react";
import { UiIcon } from "@nido/ui";
import { useDataSource } from "@/api/data-source";
import { archiveUrl, rawUrl } from "@/api/raw-url";
import { useAppWindow } from "./app-window";
import { itemFullPath } from "./item-full-path";
import {
  ariaShortcut,
  isCommandShortcut,
  type ShortcutCommand,
  useShortcutHint,
} from "./keyboard-shortcuts";
import { NEW_ITEM_ROWS, NewItemRow, type NewItemRowId } from "./new-item/new-item-rows";
import { CLEAR_SELECTION } from "./several/several-sentences";
import { useEntryFor, useTrashedPlace } from "./trash/trashed-place";
import { holdsItems } from "./upload/picked-files";
import { useUploads } from "./upload/UploadProvider";
import { isMacPlatform } from "./use-show-hidden";
import { WorkspaceContext } from "./workspace-context";
import { readingOf } from "@/api/readings";
import { checkedDownload } from "./checked-download";

/**
 * Every action on an item, by ID. Share isn't available yet; Favorite and History do nothing yet.
 * `description` is the tooltip of those shown as buttons, and `shortcut` the command whose key
 * menus show beside it.
 */
export const ITEM_ACTIONS = {
  select: { label: "Select", icon: "ui.menu.checked", disabled: false },
  favorite: {
    label: "Favorite",
    description: "Add this content to favorites.",
    icon: "ui.action.favorite",
    disabled: false,
  },
  share: {
    label: "Share",
    description: "Sharing isn't available yet.",
    icon: "ui.action.share",
    disabled: true,
  },
  "copy-link": {
    label: "Copy link",
    description: "Copy a link to this content.",
    icon: "ui.action.copy-link",
    disabled: false,
  },
  "copy-path": { label: "Copy path", icon: "ui.action.copy", disabled: false },
  "copy-full-path": { label: "Copy full path", icon: "ui.action.copy", disabled: false },
  "copy-contents": {
    label: "Copy page contents",
    icon: "ui.action.copy-contents",
    disabled: false,
  },
  "copy-plain-text": {
    label: "Copy as plain text",
    icon: "ui.action.copy-plain-text",
    disabled: false,
  },
  rename: { label: "Rename", icon: "ui.action.rename", disabled: false },
  move: { label: "Move", icon: "ui.action.move", disabled: false },
  download: { label: "Download", icon: "ui.action.download", disabled: false },
  "upload-files": { label: "Upload files", icon: "ui.action.upload-files", disabled: false },
  "upload-folder": { label: "Upload folder", icon: "ui.action.upload-folder", disabled: false },
  history: { label: "History", icon: "ui.action.history", disabled: false },
  details: { label: "View details", icon: "ui.action.details", disabled: false },
  "move-to-trash": {
    label: "Move to trash",
    icon: "ui.action.move-to-trash",
    disabled: false,
    destructive: true,
    shortcut: "items.moveToTrash",
  },
  delete: {
    label: "Delete",
    icon: "ui.action.delete",
    disabled: false,
    destructive: true,
    shortcut: "items.delete",
  },
  deselect: { label: "Deselect", icon: "ui.menu.checked", disabled: false },
  "clear-selection": { label: CLEAR_SELECTION, icon: "ui.action.close", disabled: false },
} satisfies Record<
  string,
  {
    label: string;
    description?: string;
    icon: IconRoleId;
    disabled: boolean;
    /** Shown in red, as an action that takes the item away. */
    destructive?: boolean;
    shortcut?: ShortcutCommand;
  }
>;

export type ItemActionId = keyof typeof ITEM_ACTIONS;

/**
 * The one order of an item's actions, in groups, wherever they show: in More actions and in the
 * right-click menu. Select comes first, in a list that supports selection, then the New group
 * (`NEW_ITEM_ROWS`), on items that can hold others;
 * then the Page bar's buttons, which head the menu only where the bar doesn't show them.
 */
export const ITEM_ACTION_GROUPS = [
  ["select"],
  ["new-page", "new-collection", "new-folder", "new-file", "new-project"],
  ["favorite", "share", "copy-link", "copy-path", "copy-full-path"],
  ["copy-contents", "copy-plain-text"],
  ["rename", "move", "download", "upload-files", "upload-folder"],
  ["history", "details"],
  ["move-to-trash", "delete"],
  ["deselect", "clear-selection"],
] as const satisfies readonly (readonly (ItemActionId | NewItemRowId)[])[];

/** The actions the Page bar shows as buttons, in order, while it's wide enough. */
export const BAR_ACTION_IDS = [
  "favorite",
  "share",
  "copy-link",
] as const satisfies readonly ItemActionId[];

/**
 * What picking an action does: run `onSelect`, or save the file at `download`. `label` replaces the
 * action’s own, such as Deselect for Select on a selected item.
 */
export type ItemAction = { onSelect?(): void; download?: string; label?: string };

/** The actions a menu shows, the New group's among them; those left out don't apply there. */
export type ItemActions = Partial<Record<ItemActionId | NewItemRowId, ItemAction>>;

const isNewItemRow = (id: ItemActionId | NewItemRowId): id is NewItemRowId => id in NEW_ITEM_ROWS;

/** The New group's rows (`useNewItemActions`) as a menu's actions. */
export function newItemActions(actions: Partial<Record<NewItemRowId, () => void>>): ItemActions {
  return Object.fromEntries(Object.entries(actions).map(([id, onSelect]) => [id, { onSelect }]));
}

/**
 * The address that saves `item` through the browser, in a Nest: a file as it is, and a folder,
 * folder Page, Project or the Nest's top as a zip. Only the local API makes zips, so the demo and
 * stories leave folders out. A trashed file comes from the trash; a trashed folder has no zip.
 * Else undefined.
 */
export function useDownloadAddress(item: ItemSummary | null | undefined) {
  const workspace = useContext(WorkspaceContext);
  const { moves } = useDataSource();
  const entry = useEntryFor()(item?.path ?? "");
  if (!item || !workspace) return undefined;
  const seen = readingOf(item);
  if (item.size !== null) {
    return rawUrl(workspace.nest.id, item.path, { download: true, entry, seen });
  }
  return moves && holdsItems(item) && entry === undefined
    ? archiveUrl(workspace.nest.id, item.path, { seen })
    : undefined;
}

/**
 * Upload files and Upload folder into `item`, where it can hold items and uploads are on; never
 * into a trashed item.
 */
export function useUploadActions(item: ItemSummary | null | undefined): ItemActions {
  const uploads = useUploads();
  const trashed = useTrashedPlace();
  if (!item || !uploads || trashed || !holdsItems(item)) return {};
  return {
    "upload-files": { onSelect: () => uploads.pickFiles(item) },
    "upload-folder": { onSelect: () => uploads.pickFolder(item) },
  };
}

/**
 * Copies the text `text` gives to the clipboard; undefined where there's no `text` or the browser
 * has no clipboard (as on an address that isn't secure).
 */
function copyTextHandler(text: (() => string) | undefined) {
  if (text === undefined || !("clipboard" in navigator)) return undefined;
  return () => {
    // A refused copy changes nothing, so there's nothing to undo or say.
    navigator.clipboard.writeText(text()).catch(() => undefined);
  };
}

/**
 * Copies the address `link` gives, as a full URL, to the clipboard; undefined where there's no
 * `link` or the browser has no clipboard (as on an address that isn't secure).
 */
export function copyLinkHandler(link: (() => string) | undefined) {
  return copyTextHandler(link && (() => new URL(link(), location.href).href));
}

/**
 * Copy path, `item`'s path inside the Nest, except for the Nest's top, and Copy full path, its
 * path on disk (`itemFullPath`), as Details copies them. Left out outside a Nest, for a trashed
 * item, which isn't at its path, and where the browser has no clipboard.
 */
export function useCopyPathActions(item: ItemSummary | null | undefined): ItemActions {
  const workspace = useContext(WorkspaceContext);
  const trashed = useTrashedPlace();
  if (!item || !workspace || trashed) return {};
  const { path } = item;
  const copyPath = copyTextHandler(path === "." ? undefined : () => path);
  const copyFullPath = copyTextHandler(() => itemFullPath(workspace.nest.rootPath, path));
  return {
    "copy-path": copyPath && { onSelect: copyPath },
    "copy-full-path": copyFullPath && { onSelect: copyFullPath },
  };
}

/** A menu's own rows, from shadcn's DropdownMenu or ContextMenu. */
type MenuParts = {
  Item: ComponentType<{
    onSelect?(event: Event): void;
    disabled?: boolean;
    variant?: "default" | "destructive";
    asChild?: boolean;
    "aria-keyshortcuts"?: string;
    "data-shortcut"?: ShortcutCommand;
    children: ReactNode;
  }>;
  Separator: ComponentType;
  Shortcut: ComponentType<{ className?: string; "aria-hidden"?: boolean; children: ReactNode }>;
};

/**
 * `command`'s key, as this keyboard shows it, at the end of a menu row. A phone shows none, and
 * screen readers read the row's `aria-keyshortcuts` instead.
 */
function ActionShortcut({
  command,
  Shortcut,
}: {
  command: ShortcutCommand;
  Shortcut: MenuParts["Shortcut"];
}) {
  return (
    <Shortcut aria-hidden className="pl-4 max-sm:hidden">
      {useShortcutHint(command)}
    </Shortcut>
  );
}

/** The commands whose keys item menu rows show. */
const ROW_SHORTCUTS = Object.values(ITEM_ACTIONS).flatMap((action) =>
  "shortcut" in action ? [action.shortcut] : [],
);

/**
 * While a menu with item rows is open, a key one of its rows shows picks that row, as a click
 * does: the menu closes and the action runs. Only the open menu's own enabled rows answer.
 */
function useRowShortcuts() {
  const appWindow = useAppWindow();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const menu = event.target.closest('[role="menu"]');
      if (!menu) return;
      const mac = isMacPlatform();
      const command = ROW_SHORTCUTS.find((one) => isCommandShortcut(event, one, mac, appWindow));
      const row =
        command &&
        menu.querySelector<HTMLElement>(
          `[data-shortcut="${command}"]:not([data-disabled], [aria-disabled="true"])`,
        );
      if (!row) return;
      event.preventDefault();
      if (!event.repeat) row.click();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [appWindow]);
}

/**
 * Follow `ITEM_ACTION_GROUPS` order, placing `first` after Select and `view` before History.
 * Put separators only between nonempty groups. Each shortcut shown activates its row
 * while the menu is open.
 */
export function ItemActionRows({
  Item,
  Separator,
  Shortcut,
  actions,
  first,
  view,
}: MenuParts & { actions: ItemActions; first?: ReactNode; view?: ReactNode }) {
  const appWindow = useAppWindow();
  useRowShortcuts();
  const groups: ReactNode[][] = [
    ...ITEM_ACTION_GROUPS.flatMap((ids) => {
      const rows = ids.flatMap((id) => {
        const action = actions[id];
        if (!action) return [];
        if (isNewItemRow(id)) {
          return [<NewItemRow key={id} id={id} Item={Item} onSelect={action.onSelect} />];
        }
        const known = ITEM_ACTIONS[id];
        const { icon, disabled } = known;
        const label = action.label ?? known.label;
        const variant = "destructive" in known ? "destructive" : undefined;
        const shortcut = "shortcut" in known ? known.shortcut : undefined;
        const content = (
          <>
            <UiIcon icon={icon} />
            {label}
          </>
        );
        return action.download === undefined ? (
          <Item
            key={id}
            disabled={disabled}
            variant={variant}
            aria-keyshortcuts={
              shortcut ? ariaShortcut(shortcut, isMacPlatform(), appWindow) : undefined
            }
            data-shortcut={shortcut}
            onSelect={action.onSelect}
          >
            {content}
            {shortcut ? <ActionShortcut command={shortcut} Shortcut={Shortcut} /> : null}
          </Item>
        ) : (
          <Item key={id} asChild>
            <a href={action.download} download onClick={checkedDownload}>
              {content}
            </a>
          </Item>
        );
      });
      if (first && ids[0] === "select") {
        return [rows, [<Fragment key="first">{first}</Fragment>]];
      }
      return view && ids[0] === "history"
        ? [[<Fragment key="view">{view}</Fragment>], rows]
        : [rows];
    }),
  ].filter((rows) => rows.length > 0);
  return groups.map((rows, index) => (
    <Fragment key={index}>
      {index > 0 ? <Separator /> : null}
      {rows}
    </Fragment>
  ));
}
