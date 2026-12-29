import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import { Dialog } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
import { NAME_HAS_SLASH } from "./move-sentences";
import { MoveDialogContent } from "./MoveDialogContent";
import { usePlaceSearch } from "./use-place-search";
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
  // A folder can't move into itself or any of its subfolders.
  const canPick = (path: string) => path !== item.path && !path.startsWith(`${item.path}/`);
  const { search, picked } = usePlaceSearch({
    moving: item.path,
    chosen: folder,
    onChoose: setFolder,
  });
  const to = picked === null || picked.path === "." ? name : `${picked.path}/${name}`;
  // A `/` would put it in another folder than the one picked, so the name can't have one.
  const hasSlash = name.includes("/");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MoveDialogContent
        name={name}
        onNameChange={setName}
        folder={folder.path}
        onFolderChange={setFolder}
        search={search}
        canPick={canPick}
        fieldError={hasSlash ? NAME_HAS_SLASH : null}
        canMove={open && picked !== null && name !== "" && to !== item.path && !hasSlash}
        onMove={() => {
          if (picked === null) return;
          onMove({ folder: picked, name });
          onOpenChange(false);
        }}
        returnFocus={returnFocus}
        onClosed={onClosed}
      />
    </Dialog>
  );
}
