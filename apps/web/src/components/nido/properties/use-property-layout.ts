import type { ItemSummary } from "@nido/core/content-contract";
import type { NidoSettings } from "@nido/core/settings-contract";
import { useRef } from "react";
import { savePropertyLayout } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useChosenValue } from "@/settings/use-chosen-value";
import { tabPart, useTabPart } from "../tab-places";

export type PropertyLayout = NidoSettings["pages.propertyLayout"];
type ClosedLayout = Extract<PropertyLayout, "compact" | "minimized">;

/** Remember whether the arrow should collapse this page to Compact or Minimized in each tab. */
const closedLayouts = tabPart<ClosedLayout>();

const isClosed = (layout: PropertyLayout | undefined): layout is ClosedLayout =>
  layout === "compact" || layout === "minimized";

/**
 * How `page` shows its properties: its own choice (`pages.ownPropertyLayouts`), else the Property
 * layout setting. A choice shows at once and is saved for this page only, by its ID. Choosing the
 * setting's layout removes the page's own, so it follows the setting again. When a choice can't be
 * saved, as on a page without an ID, it still shows until the settings change.
 */
export function usePropertyLayout(page: Pick<ItemSummary, "id" | "path"> | null) {
  const settings = useSettings();
  const values = settings.snapshot?.values;
  const id = page?.id ?? null;
  const key = page && (id ?? page.path);
  const setting = values?.["pages.propertyLayout"];
  const own = id ? values?.["pages.ownPropertyLayouts"][id] : undefined;
  const saved = own ?? setting ?? "full";
  const { shown, choose: show } = useChosenValue({ key, layout: saved });
  // A choice is for the page it was made on.
  const layout = shown.key === key ? shown.layout : saved;
  const closed = useTabPart(closedLayouts, key);
  /** On once a choice took its own button away: the button that shows next takes the focus. */
  const movesFocus = useRef(false);

  const choose = (next: PropertyLayout) => {
    const follows = next === setting;
    if (next === layout && !(follows && own)) return;
    const last = [next, layout].find(isClosed);
    if (last) closed.keep(last);
    movesFocus.current = next !== layout && (next === "hidden" || layout === "hidden");
    show({ key, layout: next });
    if (id === null || settingsSaveBlock(settings)) return;
    // The page still shows the choice, so a failure has nothing to undo.
    savePropertyLayout(id, follows ? null : next).catch(() => {});
  };
  return {
    layout,
    choose,
    /** Between Full and the closed layout picked last. */
    toggle: () =>
      choose(
        layout === "full" ? (closed.kept() ?? (isClosed(setting) ? setting : "compact")) : "full",
      ),
    movesFocus,
  };
}
