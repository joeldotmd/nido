import { saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";

/**
 * Source shares one wrapping setting across all files. `toggle` saves the change and is null
 * when settings cannot be saved.
 */
export function useWrapLines(): { wrap: boolean; toggle: (() => void) | null } {
  const settings = useSettings();
  const wrap = settings.snapshot?.values["source.wrapLongLines"] ?? true;
  const toggle = settingsSaveBlock(settings)
    ? null
    : // Keep the current setting if saving fails so the user can retry.
      () => void saveSettings({ "source.wrapLongLines": !wrap }).catch(() => {});
  return { wrap, toggle };
}
