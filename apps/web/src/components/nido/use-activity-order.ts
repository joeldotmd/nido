import type { ActivityBarContext } from "@nido/ui";
import { saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useChosenValue } from "@/settings/use-chosen-value";
import { ACTIVITY_CONTEXTS, contextsInOrder } from "./activity-contexts";
import type { ActivityContext } from "./workspace-types";

/**
 * A new order shows at once and is saved. When it can't be saved, it still shows until the settings
 * change.
 */
export function useActivityOrder(): [
  contexts: readonly ActivityBarContext<ActivityContext>[],
  reorder: (order: ActivityContext[]) => void,
] {
  const settings = useSettings();
  const saved = settings.snapshot?.values["activityBar.order"];
  const { shown, choose: show } = useChosenValue<readonly ActivityContext[]>(
    saved ?? ACTIVITY_CONTEXTS.map((context) => context.id),
  );

  function reorder(order: ActivityContext[]) {
    show(order);
    if (settingsSaveBlock(settings)) return;
    saveSettings({ "activityBar.order": order }).catch(() => {});
  }

  return [contextsInOrder(shown), reorder];
}
