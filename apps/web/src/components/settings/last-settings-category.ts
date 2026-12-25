import { readStored, writeStored } from "@/lib/browser-storage";
import { isSettingsCategoryId, type SettingsCategoryId } from "./settings-categories";

const STORAGE_KEY = "nido.settings.lastCategory";

/**
 * The category the Settings window showed last in this browser; General the first time, or once
 * that category is gone.
 */
export const readLastSettingsCategory = (): SettingsCategoryId =>
  readStored(STORAGE_KEY, isSettingsCategoryId) ?? "general";
export const rememberSettingsCategory = (id: SettingsCategoryId) => writeStored(STORAGE_KEY, id);
