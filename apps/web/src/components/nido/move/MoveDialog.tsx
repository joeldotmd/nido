import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import { Dialog } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
import { NAME_HAS_SLASH } from "./move-sentences";
import { MoveDialogContent } from "./MoveDialogContent";
import { seenWith } from "@/api/readings";
import type { MoveTo } from "@/api/move-queries";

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
  /**
   * When the user presses Move, pass the selected folder with its reading and the name the user
   * entered.
   */
  onMove(to: MoveTo): void;
  /** Called once the dialog has finished closing. */
  onClosed(): void;
}) {
  const [name, setName] = useState(item.name);
  const [folder, setFolder] = useState(() => seenWith(item, parentPath(item.path)));
  const to = folder.path === "." ? name : `${folder.path}/${name}`;
  // A `/` would put it in another folder than the one picked, so the name can't have one.
  const hasSlash = name.includes("/");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MoveDialogContent
        name={name}
        onNameChange={setName}
        folder={folder.path}
        onFolderChange={setFolder}
        fieldError={hasSlash ? NAME_HAS_SLASH : null}
        canMove={open && name !== "" && to !== item.path && !hasSlash}
        onMove={() => {
          onMove({ folder, name });
          onOpenChange(false);
        }}
        returnFocus={returnFocus}
        onClosed={onClosed}
      />
    </Dialog>
  );
}
