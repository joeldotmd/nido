import { Button } from "@nido/ui";
import { memo, use, useId, useState } from "react";
import { changedItems, lineWords, type ChangedItem } from "../client";
import type { TurnRecord } from "../contract";
import { ItemCard, ItemChip, ItemLinks } from "./ItemParts";
import { SummaryRow } from "./SummaryRow";
import { useInText } from "./TextCards";

/** More cards than this fold into one row. */
const MOST_CARDS = 3;
/** A reply can change thousands of files, so the rest show on request. */
const MOST_CHIPS = 12;

/**
 * What an ended reply made or changed: a card for each Page and Collection, and a chip for each
 * other file, with the lines added and removed. A card in the reply's own text isn't repeated.
 */
export const ChangedItems = memo(function ChangedItems({
  turn: { id, files },
}: {
  turn: Pick<TurnRecord, "id" | "files">;
}) {
  const actions = use(ItemLinks);
  const inText = useInText(id);
  const cardsId = useId();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  if (!actions || files.length === 0) return null;
  const { pages: changed, others } = changedItems(files, actions.places);
  const pages = changed.filter(({ path }) => !inText(path));
  if (pages.length === 0 && others.length === 0) return null;
  const folds = pages.length > MOST_CARDS;
  const words = lineWords(total(pages));
  const count = `${pages.length.toLocaleString()} pages`;
  const chips = all ? others : others.slice(0, MOST_CHIPS);
  return (
    <div data-changed-items="" className="flex min-w-0 flex-col gap-2">
      {folds ? (
        <SummaryRow
          lead={count}
          rest={words.shown}
          spoken={`${count}, ${words.spoken}`}
          open={open}
          onOpen={() => setOpen(!open)}
          controls={cardsId}
        />
      ) : null}
      {pages.length > 0 && (!folds || open) ? (
        <ul id={cardsId} className="flex min-w-0 flex-col">
          {pages.map((page) => (
            <li key={page.written}>
              <ItemCard path={page.path} name={page.written} lines={page} />
            </li>
          ))}
        </ul>
      ) : null}
      {chips.length > 0 ? (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {chips.map((file) => (
            <li key={file.written} className="max-w-full min-w-0">
              <ItemChip path={file.path} name={file.written} lines={file} />
            </li>
          ))}
        </ul>
      ) : null}
      {chips.length < others.length ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
          Show all {others.length.toLocaleString()} files
        </Button>
      ) : null}
    </div>
  );
});

function total(items: readonly ChangedItem[]) {
  return items.reduce(
    (sum, { added, removed }) => ({ added: sum.added + added, removed: sum.removed + removed }),
    { added: 0, removed: 0 },
  );
}
