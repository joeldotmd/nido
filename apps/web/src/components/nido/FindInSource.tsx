import { UiIcon } from "@nido/ui";
import type { ComponentType, ReactNode } from "react";
import { PHONE } from "./new-item/NewItemButton";
import { canSearch } from "./source-search";
import { useMediaQuery } from "./use-media-query";

/** Show Find on phones so people can search file text without a keyboard shortcut. */
export function FindInSourceItem({
  Item,
  from,
  onSelect,
}: {
  Item: ComponentType<{ onSelect(): void; children: ReactNode }>;
  /** Use the menu button to identify the panel to search. */
  from: Element | null;
  onSelect(): void;
}) {
  if (!useMediaQuery(PHONE) || !canSearch(from)) return null;
  return (
    <Item onSelect={onSelect}>
      <UiIcon icon="ui.search" />
      Find
    </Item>
  );
}
