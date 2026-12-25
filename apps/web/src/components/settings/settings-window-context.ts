import { createContext, useContext } from "react";

// Without a provider (isolated stories and tests) the Settings entry does nothing.
export const OpenSettingsWindowContext = createContext<() => void>(() => {});

/** Returns the function that opens the Settings window. */
export function useOpenSettingsWindow(): () => void {
  return useContext(OpenSettingsWindowContext);
}
