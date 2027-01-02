import type { NidoSettings, SettingKey } from "@nido/core/settings-contract";
import { useRef, useState } from "react";
import { saveErrorMessage, saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useChosenValue } from "@/settings/use-chosen-value";

/**
 * Saves one setting's new value at once; the stream brings it back. `current` is undefined before
 * the first snapshot. `unexplained` replaces the shared fallback when a save fails with no reason.
 * `choose` resolves to whether the save went through.
 */
export function useSettingChoice<K extends SettingKey>(
  key: K,
  current: NidoSettings[K] | undefined,
  unexplained?: string,
) {
  const settings = useSettings();
  const block = settingsSaveBlock(settings);
  const chosen = useChosenValue(current);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  async function choose(value: NidoSettings[K]): Promise<boolean> {
    const request = ++latestRequest.current;
    chosen.choose(value, { saving: true });
    setError(null);
    try {
      const set: Partial<NidoSettings> = {};
      set[key] = value;
      await saveSettings(set);
      if (request === latestRequest.current) chosen.saved();
      return true;
    } catch (saveError) {
      if (request !== latestRequest.current) return false;
      chosen.forget();
      setError(saveErrorMessage(saveError, unexplained));
      return false;
    }
  }

  return { shown: chosen.shown, choose, block, error };
}
