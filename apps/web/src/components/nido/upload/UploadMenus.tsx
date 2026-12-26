import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import {
  Button,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { ItemActionRows, newItemActions, useUploadActions } from "../item-actions";
import { useNewItemActions } from "../new-item/new-item-rows";
import { ViewHiddenFilesItem } from "../ViewHiddenFiles";
import { useToastClearance } from "../use-toast-clearance";

/** The space between the toasts and the + below them. */
const TOAST_GAP = 12;

/**
 * The floating + at the bottom right of a view, such as Contents over the folder shown: it opens a
 * menu of `children`, the rows the place that shows it offers. It stays in the view's column, at
 * the bottom of the window as the view scrolls, and toasts sit just above it. `buttonRef` gets the
 * + itself, for focus to come back to.
 */
export function AddButton({
  buttonRef,
  children,
}: {
  buttonRef?(button: HTMLButtonElement | null): void;
  children: ReactNode;
}) {
  // State, not a ref, so the toasts move once it's on screen.
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  useToastClearance(button, { top: false, gap: TOAST_GAP });
  return (
    // Sticky in the scrolling page, so it doesn't cover the details panel beside it.
    <div className="pointer-events-none sticky bottom-0 mt-auto -mb-10 flex justify-end pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={(element) => {
              setButton(element);
              buttonRef?.(element);
            }}
            aria-label="Add"
            className="shadow-nido-floating rounded-icon-button pointer-events-auto size-(--add-button-size-phone) sm:size-(--add-button-size) [&_svg]:size-(--add-button-icon-size)"
          >
            <UiIcon icon="ui.action.add" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="end"
          sideOffset={10}
          className="min-w-52"
          onCloseAutoFocus={(event) => {
            // A row that opened a dialog, such as New folder's, leaves focus in it.
            if (document.activeElement?.closest('[role="dialog"]')) event.preventDefault();
          }}
        >
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Contents' +, over `folder`: New page, made at once, New folder and New file, which ask for the
 * name in a dialog, and New project, which opens its dialog with Location at `folder`, then Upload
 * files and Upload folder, where uploads are on, the same rows as the folder's menus. Nothing where
 * nothing can be made or uploaded, such as a file or a trashed folder. `buttonRef` gets the +, for
 * focus to come back to.
 */
export function FolderAddButton({
  folder,
  buttonRef,
}: {
  folder: ItemSummary | null;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const ownButton = useRef<HTMLButtonElement | null>(null);
  const button = buttonRef ?? ownButton;
  const actions = {
    ...newItemActions(useNewItemActions(folder, { returnFocus: () => button.current })),
    ...useUploadActions(folder),
  };
  if (Object.keys(actions).length === 0) return null;
  return (
    <AddButton
      buttonRef={(element) => {
        button.current = element;
      }}
    >
      <ItemActionRows
        Item={DropdownMenuItem}
        Separator={DropdownMenuSeparator}
        Shortcut={DropdownMenuShortcut}
        actions={actions}
      />
    </AddButton>
  );
}

/**
 * The right-click menu of a folder view's empty space, such as Contents or the Explorer, on
 * `children`: the New group for `folder` (`useNewItemActions`), then Upload files and Upload
 * folder into it, where uploads are on, then View hidden files. Items inside with menus of their
 * own keep them. Closing the dialog New folder or New file opens gives focus to `returnFocus`'s
 * answer, such as Contents' +.
 */
export function EmptySpaceMenu({
  folder,
  label,
  returnFocus = () => null,
  children,
}: {
  folder: ItemSummary | null;
  label: string;
  returnFocus?(): HTMLElement | null;
  children: ReactElement;
}) {
  // A New row that names its item in a field or a dialog leaves focus there as the menu closes.
  const named = useRef(false);
  const actions = {
    ...newItemActions(
      useNewItemActions(folder, {
        returnFocus,
        onNaming: (naming = true) => (named.current = naming),
      }),
    ),
    ...useUploadActions(folder),
  };
  const rows = Object.keys(actions).length > 0;
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        aria-label={label}
        onCloseAutoFocus={(event) => {
          if (named.current) event.preventDefault();
          named.current = false;
        }}
      >
        {rows ? (
          <>
            <ItemActionRows
              Item={ContextMenuItem}
              Separator={ContextMenuSeparator}
              Shortcut={ContextMenuShortcut}
              actions={actions}
            />
            <ContextMenuSeparator />
          </>
        ) : null}
        <ViewHiddenFilesItem
          CheckboxItem={ContextMenuCheckboxItem}
          Shortcut={ContextMenuShortcut}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
