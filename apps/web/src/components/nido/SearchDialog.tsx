import { useState } from "react";
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger, Input, UiIcon } from "@nido/ui";
import { InfoTooltip } from "./InfoTooltip";
import { SidebarSearchResults } from "./SidebarSearchResults";

/**
 * The left panel's Search button and the dialog it opens, which finds items in the whole Nest by
 * name. Choosing one opens it and closes the dialog. Escape closes it and focus goes back to the
 * button. On a phone the dialog fills the screen.
 */
export function SearchDialog() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  // Each search starts empty. The dialog reports only its own closes (Escape, the close button, a
  // click outside), so choosing a result closes through here too.
  const showDialog = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  return (
    <Dialog open={open} onOpenChange={showDialog}>
      <InfoTooltip label="Search" description="Find items in this Nest by name.">
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Search">
            <UiIcon icon="ui.search" size="top-row" />
          </Button>
        </DialogTrigger>
      </InfoTooltip>
      <DialogContent
        aria-describedby={undefined}
        className="nido-ui-navigation max-sm:h-app top-[12%] flex max-h-[76%] translate-y-0 flex-col gap-2 p-3 max-sm:top-0 max-sm:max-h-none max-sm:max-w-full max-sm:rounded-none max-sm:border-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="relative mr-10">
          <UiIcon
            icon="ui.search"
            size={14}
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find by name"
            aria-label="Find by name"
            className="pl-8"
          />
        </div>
        {searching ? (
          <SidebarSearchResults query={query} onChoose={() => showDialog(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
