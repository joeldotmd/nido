import { nestSegment } from "@nido/core/addresses";
import { Link, useMatch } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { useNests } from "@/api/content-queries";
import {
  Button,
  UiIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { NO_TABS_ROUTE } from "@/routes/no-tabs-address";
import { FolderPathMenu } from "./FolderLink";
import { ItemIcon } from "./ItemIcon";
import { useCloseSidebarOverlay } from "./sidebar-overlay";
import { useWorkspace } from "./workspace-context";

/**
 * The open Nest's name and icon, choosing another of the Home's Nests. It fills the room it's given
 * unless `fill` is off: then it keeps its own width, as in a maximized panel's wide top row.
 * A click lists the Nests. A right-click opens the menu for the current Nest.
 */
export function NestPicker({ fill = true }: { fill?: boolean }) {
  const { nest } = useWorkspace();
  return (
    <FolderPathMenu path="." name={nest.displayName}>
      <NestList
        className={cn(
          "hover:bg-sidebar-accent dark:hover:bg-sidebar-accent rounded-navigation h-auto min-w-0 shrink justify-start gap-2 px-1.5 py-1 text-left hover:text-current has-[>svg]:px-1.5",
          fill ? "flex-1" : "mr-auto",
        )}
      />
    </FolderPathMenu>
  );
}

/**
 * The button and its list of Nests, inside the right-click menu. A menu's button opens the nearest
 * menu around it, so nothing may come between this list and its button. The right-click menu's
 * props go to the button.
 */
function NestList(props: ComponentProps<typeof Button>) {
  const { nest } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          {...props}
          variant="ghost"
          size="sm"
          aria-label={`Choose Nest, ${nest.displayName} open`}
        >
          <ItemIcon kind="container" path="." ownIcon={nest.icon} />
          <span className="min-w-0 flex-1 truncate font-semibold">{nest.displayName}</span>
          <UiIcon icon="ui.dropdown.indicator" size={12} className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <NestMenuContent align="start" />
    </DropdownMenu>
  );
}

/**
 * The Nest menus' list: the Home's Nests, with the open one marked. Choosing the open Nest from the
 * empty panel replaces the panel's step in history. Choosing one from the sidebar's overlay closes
 * the overlay.
 */
export function NestMenuContent({ align }: { align: "start" | "center" }) {
  const { nest } = useWorkspace();
  const nests = useNests();
  const fromEmptyPanel = useMatch({ from: NO_TABS_ROUTE, shouldThrow: false }) !== undefined;
  const closeOverlay = useCloseSidebarOverlay();
  return (
    <DropdownMenuContent align={align} className="w-56">
      <DropdownMenuLabel>Nests</DropdownMenuLabel>
      {(nests.data?.nests ?? [nest]).map((choice) => (
        <DropdownMenuItem key={choice.id} asChild>
          <Link
            to="/n/$nest"
            params={{ nest: nestSegment(choice.displayName, choice.id) }}
            replace={fromEmptyPanel && choice.id === nest.id}
            aria-current={choice.id === nest.id ? "page" : undefined}
            onClick={closeOverlay}
          >
            <UiIcon icon="nido.nest" ownIcon={choice.icon} size="text" />
            <span className="min-w-0 flex-1 truncate">{choice.displayName}</span>
          </Link>
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  );
}
