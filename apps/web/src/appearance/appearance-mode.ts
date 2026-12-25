import { createContext, useContext, useSyncExternalStore } from "react";
import type { NidoColorTheme } from "@nido/ui";

export type AppearanceMode = NidoColorTheme["mode"];

/**
 * The mode of the theme in use, for artwork with light and dark variants. It follows the system's
 * mode only when Color theme is System. The default matches the default `nido-light` theme.
 */
export const AppearanceModeContext = createContext<AppearanceMode>("light");

export function useAppearanceMode(): AppearanceMode {
  return useContext(AppearanceModeContext);
}

const SYSTEM_DARK = "(prefers-color-scheme: dark)";

function subscribeToSystemMode(listener: () => void) {
  const query = window.matchMedia(SYSTEM_DARK);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

const systemMode = (): AppearanceMode =>
  window.matchMedia(SYSTEM_DARK).matches ? "dark" : "light";

/** The system's light or dark mode, updated when it changes. */
export const useSystemMode = () => useSyncExternalStore(subscribeToSystemMode, systemMode);
