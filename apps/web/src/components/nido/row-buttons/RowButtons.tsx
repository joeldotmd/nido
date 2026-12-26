import type { ItemSummary } from "@nido/core/content-contract";
import { rowPlusClick, type RowPlusList } from "@nido/core/setting-choices";
import { useId, useRef, useState, type ReactNode } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { InfoTooltip } from "../InfoTooltip";
import { itemTitle } from "../item-labels";
import { ITEM_ACTIONS, useUploadActions } from "../item-actions";
import { PHONE } from "../new-item/NewItemButton";
import {
  NEW_ITEM_ROWS,
  NewItemRow,
  type NewItemRowId,
  useNewItemActions,
} from "../new-item/new-item-rows";
import { useMediaQuery } from "../use-media-query";
import {
  CREATE_HEADING,
  MORE_ACTIONS,
  moreActionsFor,
  plusName,
  UPLOAD_HEADING,
} from "./row-buttons-text";

/**
 * How long the pointer rests on the "+" before its menu opens, in milliseconds: after its tooltip,
 * which shows at the app's usual delay and hides as the menu opens.
 */
const PLUS_MENU_DELAY = 800;

/**
 * Whether sidebar rows have their buttons: on a computer, not on a phone or a touch screen, where
 * a long press opens the row's menu instead.
 */
export function useRowButtonsShown(): boolean {
  const phone = useMediaQuery(PHONE);
  const touch = useMediaQuery("(pointer: coarse)");
  return !phone && !touch;
}

// The row draws the keyboard ring (`nido-focus-row`); a button shows its focus, and its open menu,
// by its fill. `dark:hover:` replaces the ghost variant's own, which beats a plain `hover:` and in
// dark is the hovered row's color, so the fill would vanish.
const ROW_BUTTON =
  "hover:bg-foreground/8 dark:hover:bg-foreground/8 focus-visible:bg-foreground/8 focus-visible:border-transparent focus-visible:ring-0 data-[popup-open]:bg-foreground/8";

/**
 * A sidebar row's buttons, at its end, for `SidebarEntry`'s `action`: on an item that can hold
 * others, "+", which makes something inside it (`RowPlusButton`), then "⋯", last, which opens the
 * row's right-click menu. They take no width until they show, so the row's name keeps the whole row:
 * while the pointer is over the row, the keyboard is on it, or one of their menus is open. With no
 * width they can still take focus, which shows them. They name the row as it shows: a Nido Page by its
 * title in Pages and Projects, by its name in the Explorer.
 */
export function RowButtons({
  item,
  list,
  onOpenRow,
}: {
  item: ItemSummary;
  /** Which list the row is in, whose setting says what the "+" click makes. */
  list: RowPlusList;
  /** Opens the row, to show what the "+" made inside it. */
  onOpenRow?(): void;
}) {
  const name = list === "explorer" ? item.name : itemTitle(item);
  return (
    <span
      className={cn(
        "flex w-0 shrink-0 overflow-hidden",
        "group-hover/entry:w-auto group-has-[:focus-visible]/entry:w-auto group-has-[[data-popup-open]]/entry:w-auto",
      )}
    >
      <RowPlusButton item={item} name={name} list={list} onOpenRow={onOpenRow} />
      <RowMoreButton name={name} />
    </span>
  );
}

/**
 * "⋯": opens the row's right-click menu (`ItemContextMenu`) under it. The row passes the
 * right-click on to its main button, as for one on its padding.
 */
function RowMoreButton({ name }: { name: string }) {
  return (
    <InfoTooltip label={MORE_ACTIONS}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={moreActionsFor(name)}
        aria-haspopup="menu"
        className={ROW_BUTTON}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new window.MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: box.left,
              clientY: box.bottom,
            }),
          );
        }}
      >
        <UiIcon icon="ui.item.more" />
      </Button>
    </InfoTooltip>
  );
}

/**
 * "+", on an item that can hold others: a click, or Enter, does at once what the list's setting
 * says (`rowPlusClick`), by default New page, made inside the row; its tooltip names that, such as
 * "New page". Resting the pointer on it a while longer, ↓ or Space opens a menu of the rest,
 * named by the "+" itself: the New group, then Upload files and Upload folder, where
 * uploads are on. It stays open while the pointer is on the "+" or the menu. Whatever it makes
 * opens the row first. None where nothing can be made inside, such as a trashed folder.
 */
function RowPlusButton({
  item,
  name,
  list,
  onOpenRow,
}: {
  item: ItemSummary;
  /** The row's name as it shows. */
  name: string;
  list: RowPlusList;
  onOpenRow?(): void;
}) {
  const button = useRef<HTMLButtonElement | null>(null);
  // New folder's and New file's field or dialog takes focus, so the menu doesn't give it back.
  const named = useRef(false);
  // ↓ or Space: the click that follows opens the menu instead of doing the default.
  const menuNext = useRef(false);
  // A click does the default; resting there afterwards doesn't open the menu until the pointer
  // comes onto the "+" again.
  const clicked = useRef(false);
  // Whether the menu was opened by the keyboard, else by the pointer resting on the "+".
  const byKey = useRef(false);
  // A menu the pointer opened leaves focus where it was, such as in a Page being written, and
  // gives it back there when it closes without a pick.
  const [byHover, setByHover] = useState(false);
  const before = useRef<Element | null>(null);
  const picked = useRef(false);
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const { snapshot } = useSettings();
  const news = useNewItemActions(item, {
    returnFocus: () => button.current,
    onNaming: () => (named.current = true),
  });
  const upload = useUploadActions(item);
  const createId = useId();
  const uploadId = useId();
  const ids = Object.keys(NEW_ITEM_ROWS).filter((id): id is NewItemRowId => id in NEW_ITEM_ROWS);
  const choice = snapshot ? rowPlusClick(snapshot.values, list) : "page";
  // A choice this menu doesn't have, such as a Project where none can be made, makes a Page.
  const click = ids.find((id) => id === `new-${choice}` && news[id]) ?? "new-page";
  const makeDefault = news[click];
  if (!makeDefault) return null;
  const run = (start: () => void) => {
    picked.current = true;
    onOpenRow?.();
    start();
  };
  const uploads = (["upload-files", "upload-folder"] as const).flatMap((id) => {
    const action = upload[id];
    if (!action?.onSelect) return [];
    const { label, icon } = ITEM_ACTIONS[id];
    const onSelect = action.onSelect;
    return [
      <DropdownMenuItem key={id} onSelect={() => run(onSelect)}>
        <UiIcon icon={icon} />
        {label}
      </DropdownMenuItem>,
    ];
  });
  const heading = (id: string, text: ReactNode) => (
    <DropdownMenuLabel id={id} className="font-medium">
      {text}
    </DropdownMenuLabel>
  );
  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) {
          const key = byKey.current;
          byKey.current = false;
          if (!key && clicked.current) return;
          picked.current = false;
          before.current = document.activeElement;
          setByHover(!key);
          setTip(false);
        }
        setOpen(next);
      }}
    >
      <InfoTooltip label={NEW_ITEM_ROWS[click].label} open={tip && !open} onOpenChange={setTip}>
        <DropdownMenuTrigger
          asChild
          openOnHover
          delay={PLUS_MENU_DELAY}
          // A press doesn't open the menu: the click does the default.
          onMouseDown={(event) => event.preventBaseUIHandler()}
          onClick={(event) => {
            if (menuNext.current) {
              menuNext.current = false;
              return;
            }
            event.preventBaseUIHandler();
            clicked.current = true;
            setOpen(false);
            run(makeDefault);
          }}
          // Cleared as the pointer arrives: after Enter, with the pointer elsewhere, the next rest
          // opens the menu.
          onPointerEnter={() => (clicked.current = false)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== " ") return;
            event.preventDefault();
            event.preventBaseUIHandler();
            if (event.repeat) return;
            menuNext.current = true;
            byKey.current = true;
            event.currentTarget.click();
          }}
          // Space's own click comes on its release; the press already opened the menu.
          onKeyUp={(event) => {
            if (event.key === " ") event.preventDefault();
          }}
        >
          <Button
            ref={button}
            variant="ghost"
            size="icon-sm"
            aria-label={plusName(NEW_ITEM_ROWS[click].label, name)}
            className={ROW_BUTTON}
          >
            <UiIcon icon="ui.action.add" />
          </Button>
        </DropdownMenuTrigger>
      </InfoTooltip>
      <DropdownMenuContent
        align="start"
        className="min-w-52"
        initialFocus={byHover ? false : undefined}
        onCloseAutoFocus={(event) => {
          if (named.current || byHover) event.preventDefault();
          named.current = false;
          const back = before.current;
          before.current = null;
          if (!byHover || picked.current || !(back instanceof HTMLElement) || !back.isConnected)
            return;
          if (document.activeElement === null || document.activeElement === document.body)
            back.focus();
        }}
      >
        <DropdownMenuGroup aria-labelledby={createId}>
          {heading(createId, CREATE_HEADING)}
          {ids.flatMap((id) => {
            const start = news[id];
            if (!start) return [];
            return [
              <NewItemRow key={id} id={id} Item={DropdownMenuItem} onSelect={() => run(start)} />,
            ];
          })}
        </DropdownMenuGroup>
        {uploads.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup aria-labelledby={uploadId}>
              {heading(uploadId, UPLOAD_HEADING)}
              {uploads}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
