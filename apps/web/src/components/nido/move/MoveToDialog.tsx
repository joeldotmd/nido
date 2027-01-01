import { Dialog } from "@nido/ui";
import { useId, useState } from "react";
import { localDay, useCollectionView } from "@/api/collection-queries";
import type { PickedPlace } from "@/api/readings";
import { addedToPage, becomesPage, placeName } from "../page/move-block-sentences";
import { useWorkspace } from "../workspace-context";
import { MoveDialogFrame } from "./MoveDialogFrame";
import { PlacePicker } from "./PlacePicker";
import { usePlaceSearch } from "./use-place-search";

/** Where the block goes: to the end of a page, or into a folder as a new page. */
export type BlockTarget = { place: PickedPlace; asNewPage: boolean; name: string };

/**
 * A folder, Collection, or the Nest root gets a new page. Return null until a destination is
 * selected and any Collection lookup finishes. If the lookup fails, append to the page.
 */
function useMakesNewPage(place: PickedPlace | null): boolean | null {
  const { nest } = useWorkspace();
  const item = place?.item;
  const mayBeCollection = item?.kind === "page" && item.pageRepresentation === "page-container";
  const [today] = useState(() => localDay(new Date()));
  const collection = useCollectionView(
    nest.id,
    item?.path ?? "",
    { view: null, today },
    { enabled: mayBeCollection },
  );
  if (place === null) return null;
  if (!mayBeCollection) return item?.kind !== "page";
  if (collection.isError) return false;
  return collection.data === undefined ? null : collection.data.collection !== null;
}

/**
 * Reuse the Move tree and search, including single-file pages. Start at the source page with
 * nothing selected. Disable Move until the preview explains what will happen.
 */
export function MoveToDialog({
  path,
  title,
  open,
  returnFocus,
  onOpenChange,
  onMove,
  onClosed,
}: {
  /** Path of the page the block is on. */
  path: string;
  /** Proposed page title. Null means Untitled. Undefined means the title is still loading. */
  title: string | null | undefined;
  open: boolean;
  returnFocus: HTMLElement | null;
  onOpenChange(open: boolean): void;
  /** Called when the user presses Move. */
  onMove(target: BlockTarget): void;
  /** Called once the dialog has finished closing. */
  onClosed(): void;
}) {
  const { nest } = useWorkspace();
  const titleId = useId();
  const [chosen, setChosen] = useState<PickedPlace | null>(null);
  const { search, picked } = usePlaceSearch({ blocksOf: path, chosen, onChoose: setChosen });
  const asNewPage = useMakesNewPage(picked);
  const name = placeName(picked?.item, nest.displayName);
  let sentence: string | null = null;
  if (asNewPage === false) sentence = addedToPage(name);
  else if (asNewPage && title !== undefined) sentence = becomesPage(title, name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <MoveDialogFrame
        title="Move to"
        titleId={titleId}
        canMove={open && sentence !== null}
        onMove={() => {
          if (picked === null || asNewPage === null) return;
          onMove({ place: picked, asNewPage, name });
          onOpenChange(false);
        }}
        returnFocus={returnFocus}
        onClosed={onClosed}
      >
        <PlacePicker
          search={search}
          selected={chosen?.path ?? null}
          onSelect={setChosen}
          canPick={(place) => place !== path}
          blocksOf={path}
          labelledBy={titleId}
        />
        {/* Reserve two lines so the list stays in place when the preview appears. */}
        <p role="status" className="text-dialog text-muted-foreground min-h-[2lh] wrap-anywhere">
          {sentence}
        </p>
      </MoveDialogFrame>
    </Dialog>
  );
}
