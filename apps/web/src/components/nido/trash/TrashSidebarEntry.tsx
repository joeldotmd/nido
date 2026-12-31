import type { TrashShow } from "@nido/core/trash-shows";
import { useRouter, useRouterState, type NavigateOptions } from "@tanstack/react-router";
import { useState, type MouseEvent } from "react";
import { UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { useTrashDrop } from "../drag/item-drags";
import { useOpenInWorkspace } from "../open-item";
import { SidebarEntry } from "../SidebarEntry";
import { useCloseSidebarOverlay } from "../sidebar-overlay";
import { FIXED_TAB_KEYS, useWorkspace } from "../workspace-context";

/**
 * Pin Trash below the scrolling list. Open or reuse the Nest’s Trash tab and set its filter to
 * match the list (All for Explorer). The row has no menu and can’t be dragged. Drop items from
 * Explorer, Pages, Projects, or Contents here to move them to trash. Files from the computer can’t
 * be dropped here.
 */
export function TrashSidebarEntry({ show }: { show: TrashShow }) {
  const { nestParam, tabAddress } = useWorkspace();
  const router = useRouter();
  const openInWorkspace = useOpenInWorkspace();
  const closeOverlay = useCloseSidebarOverlay();
  const [element, setElement] = useState<HTMLElement | null>(null);
  const lit = useTrashDrop(show, element);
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
    <div ref={setElement} className="border-sidebar-border mt-auto shrink-0 border-t px-1.5 py-1.5">
      <div className={cn("rounded-navigation", lit && "nido-drop-target")}>
        <SidebarEntry
          label="Trash"
          icon={<UiIcon icon="ui.navigation.trash" active={current} />}
          // Hide the active background while the pointer is over Trash so the drop highlight stays
          // visible.
          active={current && !lit}
          aria-current={current ? "page" : undefined}
          onClick={open}
          onAuxClick={(event) => {
            if (event.button === 1) open(event);
          }}
        />
      </div>
    </div>
  );
}
