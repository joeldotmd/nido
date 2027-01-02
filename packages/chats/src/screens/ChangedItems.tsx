import { Button } from "@nido/ui";
import { memo, use, useId, useLayoutEffect, useRef, useState } from "react";
import { changedItems, lineWords, type ChangedItem } from "../client";
import type { TurnRecord } from "../contract";
import { ItemCard, ItemChip, ItemLinks } from "./ItemParts";
import { SummaryRow } from "./SummaryRow";
import { useInText } from "./TextCards";

/** More cards than this fold into one row. */
const MOST_CARDS = 3;
/** Chips shown at first. */
const MOST_CHIPS = 12;
/** A reply can change thousands of files, and drawing them all at once would freeze the page. */
const STEP = 50;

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
  const [mostPages, setMostPages] = useState(STEP);
  const [mostChips, setMostChips] = useState(MOST_CHIPS);
  if (!actions || files.length === 0) return null;
  const { pages: changed, others } = changedItems(files, actions.places);
  const pages = changed.filter(({ path }) => !inText(path));
  if (pages.length === 0 && others.length === 0) return null;
  const paths = new Set(changed.map(({ path }) => path));
  const folds = pages.length > MOST_CARDS;
  const words = lineWords(total(pages));
  const count = `${pages.length.toLocaleString()} pages`;
  const showsPages = pages.length > 0 && (!folds || open);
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
      {showsPages ? (
        <ul id={cardsId} className="flex min-w-0 flex-col empty:hidden">
          {pages.slice(0, mostPages).map((page) => (
            <actions.Item
              key={page.written}
              path={page.path ?? page.written}
              read={page.path !== null}
            >
              {({ path: now }) =>
                // An old path of a Page that has a card already, so the Page isn't shown twice.
                page.path !== null &&
                now !== page.path &&
                (inText(now) || paths.has(now)) ? null : (
                  <li>
                    <ItemCard path={page.path} name={page.written} lines={page} />
                  </li>
                )
              }
            </actions.Item>
          ))}
        </ul>
      ) : null}
      {showsPages ? (
        <ShowMore left={pages.length - mostPages} onMore={() => setMostPages(mostPages + STEP)} />
      ) : null}
      {others.length > 0 ? (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {others.slice(0, mostChips).map((file) => (
            <li key={file.written} className="max-w-full min-w-0">
              <ItemChip path={file.path} name={file.written} lines={file} />
            </li>
          ))}
        </ul>
      ) : null}
      <ShowMore left={others.length - mostChips} onMore={() => setMostChips(mostChips + STEP)} />
    </div>
  );
});

/** Comes right after its list. Focus goes to the first new item, as this button can go away. */
function ShowMore({ left, onMore }: { left: number; onMore: () => void }) {
  const from = useRef<{ list: Element; shown: number } | null>(null);
  useLayoutEffect(() => {
    const first = from.current?.list.children[from.current.shown];
    from.current = null;
    first?.querySelector<HTMLElement>("a, button")?.focus();
  }, [left]);
  if (left <= 0) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      onClick={({ currentTarget }) => {
        const list = currentTarget.previousElementSibling;
        from.current = list && { list, shown: list.children.length };
        onMore();
      }}
    >
      Show {Math.min(left, STEP)} more
    </Button>
  );
}

function total(items: readonly ChangedItem[]) {
  return items.reduce(
    (sum, { added, removed }) => ({ added: sum.added + added, removed: sum.removed + removed }),
    { added: 0, removed: 0 },
  );
}
