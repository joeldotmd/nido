import { Button, UiIcon, DropdownMenu, DropdownMenuTrigger } from "@nido/ui";
import { NestMenuContent } from "./NestPicker";

/**
 * The empty panel's "Open Nest": the same list of Nests as the sidebar's Nest picker, in a menu of
 * its own, so it works while the sidebar is hidden. Choosing the open Nest shows its top folder in
 * a tab.
 */
export function OpenNestButton() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>
          Open Nest
          <UiIcon icon="ui.dropdown.indicator" size={12} />
        </Button>
      </DropdownMenuTrigger>
      <NestMenuContent align="center" />
    </DropdownMenu>
  );
}
