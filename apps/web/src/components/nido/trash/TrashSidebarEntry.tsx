import type { TrashShow } from "@nido/core/trash-shows";
import { useRouter, useRouterState, type NavigateOptions } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { UiIcon } from "@nido/ui";
import { useOpenInWorkspace } from "../open-item";
import { SidebarEntry } from "../SidebarEntry";
import { useCloseSidebarOverlay } from "../sidebar-overlay";
import { FIXED_TAB_KEYS, useWorkspace } from "../workspace-context";

/**
 * The "Trash" row pinned under a list, outside its scrolling so it's always in view. It opens the
 * Nest's one Trash tab with its switch on `show`, the list the row is in ("All" for the Explorer),
 * or goes to that tab and sets the switch when it's open. It isn't an item: no menu, no drag, no
 * drop.
 */
export function TrashSidebarEntry({ show }: { show: TrashShow }) {
  const { nestParam, tabAddress } = useWorkspace();
  const router = useRouter();
  const openInWorkspace = useOpenInWorkspace();
  const closeOverlay = useCloseSidebarOverlay();
  const current = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/n/$nest/trash"),
  });
  const destination: NavigateOptions = {
    to: "/n/$nest/trash",
    params: { nest: nestParam },
    search: show === "all" ? {} : { show },
  };
  const open = (event: MouseEvent) => {
    const target = { id: FIXED_TAB_KEYS.trash };
    if (tabAddress(target) === null) {
      openInWorkspace(target, destination, { gesture: event });
      return;
    }
    // The open Trash tab shows this list: its page takes the new address in the same tab.
    closeOverlay();
    void router.navigate(destination);
  };

  return (
    <div className="border-sidebar-border mt-auto shrink-0 border-t px-1.5 py-1.5">
      <SidebarEntry
        label="Trash"
        icon={<UiIcon icon="ui.navigation.trash" active={current} />}
        active={current}
        aria-current={current ? "page" : undefined}
        onClick={open}
        onAuxClick={(event) => {
          if (event.button === 1) open(event);
        }}
      />
    </div>
  );
}
