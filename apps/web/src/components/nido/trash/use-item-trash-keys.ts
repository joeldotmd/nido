import type { ItemSummary } from "@nido/core/content-contract";
import type { KeyboardEvent } from "react";
import { isAtOrInside } from "@/lib/nest-path";
import { useAppWindow } from "../app-window";
import { inDialog, isCommandShortcut } from "../keyboard-shortcuts";
import { isNestTop, type RenamePlace } from "../move/move-actions";
import { isMacPlatform } from "../use-show-hidden";
import { useSelection } from "../several/item-selection";
import { useSeveralActions } from "../several/several-actions";
import { useDeleteActions } from "./DeleteProvider";
import { useTrashActions } from "./MoveToTrashProvider";

type KeyHandlers = { onKeyDown?(event: KeyboardEvent<HTMLElement>): void };

/** The props of an item element whose keys move it to trash and delete it. */
type ItemKeyProps = KeyHandlers & { "data-keys-place"?: string; "data-keys-path"?: string };

// The list an item element's neighbors share: a sidebar list, Contents' rows, or its cards.
const ITEM_LIST = 'nav, ul, [role="list"], #workspace-tabpanel';

const isFocusLost = () =>
  document.activeElement === null || document.activeElement === document.body;

/**
 * When `element` leaves the list and focus falls back to the page, try the next item, the previous
 * item, then the list itself. Skip the paths in `going` and their descendants. Wait while a dialog
 * is open and stop if focus moves elsewhere.
 */
function keepFocusNear(element: HTMLElement, path: string, going: readonly string[] = [path]) {
  const list = element.closest<HTMLElement>(ITEM_LIST);
  const place = element.dataset.keysPlace ?? "";
  const peers = [
    ...(list ?? document).querySelectorAll<HTMLElement>(`[data-keys-place="${CSS.escape(place)}"]`),
  ];
  const at = peers.indexOf(element);
  const goes = (other: string) => going.some((one) => isAtOrInside(other, one));
  // The item itself first, in case it was only drawn again, as after a refused move.
  const order = [
    path,
    ...[...peers.slice(at + 1), ...peers.slice(0, Math.max(at, 0)).reverse()]
      .map((peer) => peer.dataset.keysPath ?? "")
      .filter((other) => other !== "" && !goes(other)),
  ];

  const stop = () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
  };
  const onFocusIn = (event: FocusEvent) => {
    if (event.target !== element && !inDialog(event.target)) stop();
  };
  const check = () => {
    if (element.isConnected) return;
    if (!isFocusLost()) {
      // A question still open waits; focus anywhere else is someone's choice.
      if (!inDialog(document.activeElement)) stop();
      return;
    }
    stop();
    const scope = list?.isConnected ? list : document;
    for (const other of order) {
      const found = scope.querySelector<HTMLElement>(
        `[data-keys-place="${CSS.escape(place)}"][data-keys-path="${CSS.escape(other)}"]`,
      );
      if (found) {
        found.focus();
        return;
      }
    }
    if (list?.isConnected && list.hasAttribute("tabindex")) list.focus();
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", onFocusIn);
}

/**
 * Add Move to trash and Delete to the item’s existing key handlers. Ignore shortcuts inside
 * dialogs, in fields within the item, and at the top of the Nest. When the list has selected
 * items, both shortcuts act on those, even if the focused item isn’t one of them. Delete asks first. Use `place` to keep
 * focus in the same list after items disappear.
 */
export function useItemTrashKeys(
  item: ItemSummary,
  place: RenamePlace | undefined,
  key: KeyHandlers,
): ItemKeyProps {
  const trash = useTrashActions();
  const deletes = useDeleteActions();
  const appWindow = useAppWindow();
  const selection = useSelection();
  const several = useSeveralActions();
  if ((!trash && !deletes) || isNestTop(item)) return key;
  return {
    "data-keys-place": place ?? "sidebar",
    "data-keys-path": item.path,
    onKeyDown(event) {
      key.onKeyDown?.(event);
      const { nativeEvent, currentTarget } = event;
      if (event.defaultPrevented || event.target !== currentTarget || inDialog(currentTarget)) {
        return;
      }
      const mac = isMacPlatform();
      const selected = selection?.items ?? [];
      const group = several && selected.length > 0 ? several : null;
      const going = group ? selected.map(({ path }) => path) : [item.path];
      const keepFocus = () => {
        // A focused item outside the selection stays, and keeps the focus.
        if (going.some((path) => isAtOrInside(item.path, path))) {
          keepFocusNear(currentTarget, item.path, going);
        }
      };
      if (trash && isCommandShortcut(nativeEvent, "items.moveToTrash", mac, appWindow)) {
        event.preventDefault();
        if (event.repeat) return;
        keepFocus();
        if (group) group.moveToTrash(selected);
        else trash.moveToTrash(item);
      } else if (deletes && isCommandShortcut(nativeEvent, "items.delete", mac, appWindow)) {
        event.preventDefault();
        if (event.repeat) return;
        keepFocus();
        if (group) group.deleteItems(selected, currentTarget);
        else deletes.deleteItem(item, currentTarget);
      }
    },
  };
}
