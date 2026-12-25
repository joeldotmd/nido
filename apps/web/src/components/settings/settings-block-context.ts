import { createContext, useContext } from "react";

// Without a banner above them (isolated stories and tests) controls have nothing to point to.
export const SettingsBlockIdContext = createContext<string | undefined>(undefined);

/** The id of the banner text saying why saving is blocked, while it's shown. */
export function useSettingsBlockId(): string | undefined {
  return useContext(SettingsBlockIdContext);
}
