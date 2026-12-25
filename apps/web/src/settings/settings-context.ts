import { createContext, useContext } from "react";
import type { SettingsStreamState } from "./settings-stream";

// Without a provider (isolated stories and tests) components see "no settings", already ready.
export const SettingsContext = createContext<SettingsStreamState>({
  connection: "offline",
  snapshot: null,
  ready: true,
});

export function useSettings(): SettingsStreamState {
  return useContext(SettingsContext);
}
