import {
  completePanelLayout,
  defaultPanelLayout,
  type PanelLayout,
} from "@nido/core/setting-choices";
import { useMemo } from "react";
import { saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useChosenValue } from "@/settings/use-chosen-value";

/**
 * Show changes to `layout.views` immediately. If saving fails or is blocked, keep the local
 * layout until the saved value changes.
 */
export function usePanelLayout(): [PanelLayout, (layout: PanelLayout) => void] {
  const settings = useSettings();
  const saved = settings.snapshot?.values["layout.views"];
  const { shown, choose: show } = useChosenValue<PanelLayout | undefined>(saved);
  const layout = useMemo(
    () => (shown ? completePanelLayout(shown) : defaultPanelLayout()),
    [shown],
  );

  function change(next: PanelLayout) {
    show(next);
    if (settingsSaveBlock(settings)) return;
    saveSettings({ "layout.views": next }).catch(() => {});
  }

  return [layout, change];
}
