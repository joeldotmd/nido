import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useRef } from "react";

/** On phones, More actions includes Search. */
export function ChatMenu({ onFind }: { onFind(): void }) {
  const finding = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={button} variant="ghost" size="icon-sm" aria-label="More actions">
          <UiIcon icon="ui.action.more" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          // Focus the search field as the menu closes so the menu won't take focus back.
          // The tap can still open the phone keyboard at this point.
          if (!finding.current) return;
          finding.current = false;
          event.preventDefault();
          // Give search a button to return focus to when it closes.
          button.current?.focus({ preventScroll: true });
          onFind();
        }}
      >
        <DropdownMenuItem onSelect={() => (finding.current = true)}>
          <UiIcon icon="ui.search" />
          Search
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
