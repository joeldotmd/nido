import type { CollectionItem } from "@nido/core/fields-contract";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { itemLink } from "@/routes/item-address";
import { ItemIcon } from "../ItemIcon";
import { useNewTabLink } from "../open-item";
import { titleNotSaved } from "../title-sentences";
import { useWorkspace } from "../workspace-context";
import { EditableCell } from "./EditableCell";
import { useItemSaves } from "./use-item-saves";
import { placeOf } from "./use-page-turns";

/**
 * An item's title. A click edits it, and Open, shown with the pointer or focus in the row, goes to
 * its page. On a phone or a touch screen (`opens`), the title itself opens the page.
 */
export function TitleCell({ item, opens }: { item: CollectionItem; opens: boolean }) {
  const { nestParam } = useWorkspace();
  const { saveTitle } = useItemSaves(placeOf(item), { title: item.title });
  const [undone, setUndone] = useState(0);
  const destination = itemLink(nestParam, { ...item, kind: "page" });
  const { handlers } = useNewTabLink({ id: item.id, path: item.path }, destination);
  return (
    <div className="flex h-full items-center">
      <span className="flex shrink-0 pl-2.5">
        <ItemIcon kind="page" name={item.name} layout={item.collectionLayout} />
      </span>
      {opens ? (
        <Link
          {...destination}
          {...handlers}
          className="focus-visible:ring-ring flex h-full min-w-0 flex-1 items-center px-1.5 font-medium outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
        >
          <span className="truncate">{item.title}</span>
        </Link>
      ) : (
        <>
          <EditableCell
            label="Title"
            failed={titleNotSaved(item.title)}
            text={item.title}
            show={(text) => text}
            undone={undone}
            className="min-w-0 flex-1 px-1.5 font-medium"
            onSave={(typed) => {
              const title = typed.trim();
              return title === ""
                ? null
                : saveTitle(title, item.title, () => setUndone((times) => times + 1));
            }}
          />
          <Link
            {...destination}
            {...handlers}
            aria-label={`Open ${item.title}`}
            className="bg-canvas ring-border focus-visible:ring-ring text-ui-sm rounded-small mr-1.5 shrink-0 px-2 py-0.5 font-medium opacity-0 ring-(length:--control-border-width) outline-none ring-inset group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:ring-(length:--focus-ring-width)"
          >
            Open
          </Link>
        </>
      )}
    </div>
  );
}
