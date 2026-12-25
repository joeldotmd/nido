import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import { Dialog } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
import { nameHasSlash } from "./move-sentences";
import { MoveDialogContent } from "./MoveDialogContent";

/**
 * Pressing Move hands the new path to `onMove` and closes the dialog for good. The move's toast
 * says how it goes from then on.
 */
export function MoveDialog({
  item,
  open,
  returnFocus,
  onOpenChange,
  onMove,
  onClosed,
}: {
  item: ItemSummary;
  open: boolean;
  returnFocus: HTMLElement | null;
  onOpenChange(open: boolean): void;
  /** Called as Move is pressed, with the path it goes to, from the Nest's top. */
  onMove(to: string): void;
  /** Called once the dialog has finished closing. */
  onClosed(): void;
}) {
  const [name, setName] = useState(item.name);
  const [folder, setFolder] = useState(() => parentPath(item.path));
  const to = folder === "." ? name : `${folder}/${name}`;
  // A `/` would put it in another folder than the one picked, so the name can't have one.
  const hasSlash = name.includes("/");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MoveDialogContent
        name={name}
        onNameChange={setName}
        folder={folder}
        onFolderChange={setFolder}
        fieldError={hasSlash ? nameHasSlash(false) : null}
        canMove={open && name !== "" && to !== item.path && !hasSlash}
        onMove={() => {
          onMove(to);
          onOpenChange(false);
        }}
        returnFocus={returnFocus}
        onClosed={onClosed}
      />
    </Dialog>
  );
}
