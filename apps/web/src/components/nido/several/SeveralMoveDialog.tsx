import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import { Dialog } from "@nido/ui";
import { NEST_TOP, seenWith, type SeenPath } from "@/api/readings";
import { isAtOrInside, parentPath } from "@/lib/nest-path";
import { MoveDialogContent } from "../move/MoveDialogContent";
import { usePlaceSearch } from "../move/use-place-search";

/**
 * The Move dialog for several items: only the folder, since each item keeps its name. It opens at
 * the folder they share, or at the Nest’s top if they’re in different folders.
 */
export function SeveralMoveDialog({
  items,
  open,
  returnFocus,
  onOpenChange,
  onMove,
  onClosed,
}: {
  items: readonly ItemSummary[];
  open: boolean;
  returnFocus: HTMLElement | null;
  onOpenChange(open: boolean): void;
  onMove(folder: SeenPath): void;
  /** Called once the dialog has finished closing. */
  onClosed(): void;
}) {
  const [folder, setFolder] = useState<SeenPath>(() => {
    const first = items[0]!;
    const parent = parentPath(first.path);
    return items.every((item) => parentPath(item.path) === parent)
      ? seenWith(first, parent)
      : NEST_TOP;
  });
  // No item can move into itself or a folder inside it.
  const canPick = (path: string) => !items.some((item) => isAtOrInside(path, item.path));
  const { search, picked } = usePlaceSearch({
    moving: items[0]!.path,
    chosen: folder,
    onChoose: setFolder,
    canPick,
  });
  const canMove =
    open &&
    picked !== null &&
    canPick(picked.path) &&
    items.some((item) => parentPath(item.path) !== picked.path);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MoveDialogContent
        folder={folder.path}
        onFolderChange={setFolder}
        search={search}
        canPick={canPick}
        canMove={canMove}
        onMove={() => {
          if (picked === null) return;
          onMove(picked);
          onOpenChange(false);
        }}
        returnFocus={returnFocus}
        onClosed={onClosed}
      />
    </Dialog>
  );
}
