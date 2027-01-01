import { createContext, useContext } from "react";
import type { SettingsCategoryId, SettingsSectionId } from "./settings-categories";

export type SettingsPlace = { category: SettingsCategoryId; section: SettingsSectionId };

// Without a provider (isolated stories and tests) the Settings entry does nothing.
export const OpenSettingsWindowContext = createContext<(place?: SettingsPlace) => void>(() => {});

/**
 * Returns the function that opens the Settings window at `place` or, if omitted,
 * on the last page this browser showed.
 */
export function useOpenSettingsWindow(): (place?: SettingsPlace) => void {
  return useContext(OpenSettingsWindowContext);
}
