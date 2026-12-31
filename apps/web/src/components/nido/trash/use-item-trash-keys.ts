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
 * Once `element`, the item at `path`, leaves the page, gives focus to the item after it in its
 * list, else the one before it, else the list itself where it can take focus. The other items that
 * go with it (`going`), and items inside any of them, are skipped. It acts only if focus fell to the page, waits while a question such as
 * Delete's is open, and stops when focus goes anywhere else.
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
 * Adds Move to trash and Delete, on their shortcuts, to `key`, the item element's own key
 * handlers. They run only while the element itself has focus, not a field inside it, and not in a
 * dialog such as the sidebar over the page; never for the Nest's top. Delete asks first and gives
 * focus back to the element. Once the item leaves its list, focus goes to the item next to it
 * (`keepFocusNear`). On one of several selected items, both keys act on all of them. `place` tells the element's list from the others on the page.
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
      const group = several && selected.length > 1 && selection?.has(item.path) ? several : null;
      const going = group ? selected.map(({ path }) => path) : [item.path];
      if (trash && isCommandShortcut(nativeEvent, "items.moveToTrash", mac, appWindow)) {
        event.preventDefault();
        if (event.repeat) return;
        keepFocusNear(currentTarget, item.path, going);
        if (group) group.moveToTrash(selected);
        else trash.moveToTrash(item);
      } else if (deletes && isCommandShortcut(nativeEvent, "items.delete", mac, appWindow)) {
        event.preventDefault();
        if (event.repeat) return;
        keepFocusNear(currentTarget, item.path, going);
        if (group) group.deleteItems(selected, currentTarget);
        else deletes.deleteItem(item, currentTarget);
      }
    },
  };
}
