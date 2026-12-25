import { readStored, writeStored } from "@/lib/browser-storage";
import type { ColorThemeChoice } from "@nido/core/settings-contract";
import type { AppearanceMode } from "./appearance-mode";
import { bundledThemes, isBundledThemeId } from "@nido/ui";

// The inline script in `index.html` reads this key before the first paint; keep the two in step.
const STORAGE_KEY = "nido.themeMode";

type RememberedMode = AppearanceMode | "system";

const isRememberedMode = (value: unknown): value is RememberedMode =>
  value === "light" || value === "dark" || value === "system";

/**
 * Remembers whether Color theme from settings is light, dark, or System, for this browser's next
 * first paint.
 */
export function rememberTheme(choice: ColorThemeChoice) {
  const mode: RememberedMode = choice === "system" ? "system" : bundledThemes[choice].mode;
  writeStored(STORAGE_KEY, mode);
}

/** The Color theme this browser showed last, for when settings haven't arrived. */
export function rememberedTheme(): ColorThemeChoice | undefined {
  const mode = readStored(STORAGE_KEY, isRememberedMode);
  if (mode === undefined || mode === "system") return mode;
  return Object.keys(bundledThemes)
    .filter(isBundledThemeId)
    .find((id) => bundledThemes[id].mode === mode);
}
