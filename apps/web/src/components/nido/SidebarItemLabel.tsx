import type { ItemSummary } from "@nido/core/content-contract";
import { InfoTooltip } from "./InfoTooltip";
import { hiddenReason, itemTitle } from "./item-labels";

/**
 * A sidebar row's name. A hidden item's says why it's hidden, in a tooltip. With `title`, as in the
 * Pages and Projects lists, a Nido Page shows its title in place of its name.
 */
export function SidebarItemLabel({ item, title = false }: { item: ItemSummary; title?: boolean }) {
  const reason = hiddenReason(item);
  const text = title ? itemTitle(item) : item.name;
  if (reason === null) return text;
  return (
    <InfoTooltip label={reason}>
      <span>{text}</span>
    </InfoTooltip>
  );
}
