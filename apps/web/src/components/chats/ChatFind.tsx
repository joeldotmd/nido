import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useRef } from "react";
import { SearchRow } from "../nido/SearchRow";
import type { useFindInChat } from "./use-find-in-chat";

/** Show the code file search row in the upper right corner of the chat. */
export function ChatFindBar({ find }: { find: ReturnType<typeof useFindInChat> }) {
  if (!find.open) return null;
  return (
    <div className="relative z-10 h-0">
      <div
        ref={find.barRef}
        className="absolute end-4 top-4 max-w-[calc(100%-2rem)]"
        onKeyDown={(event) => {
          // The field handles Escape itself. Handle it here when a button has focus.
          if (event.key === "Escape" && !event.defaultPrevented) find.close();
        }}
      >
        <SearchRow
          fieldRef={find.fieldRef}
          query={find.query}
          count={find.count}
          canFind={find.canFind}
          tooltipSide="bottom"
          className="relative"
          onQuery={find.onQuery}
          onFind={find.step}
          onClose={find.close}
        />
        <div aria-live="polite" className="sr-only">
          {find.count === "" || find.count === "No matches" ? find.count : `Match ${find.count}`}
        </div>
      </div>
    </div>
  );
}

/** On phones, the chat bar offers Find in a menu, as code files do, without a shortcut key. */
export function ChatMenu({ onFind }: { onFind(): void }) {
  const finding = useRef(false);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="More actions">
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
          onFind();
        }}
      >
        <DropdownMenuItem onSelect={() => (finding.current = true)}>
          <UiIcon icon="ui.search" />
          Find
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
