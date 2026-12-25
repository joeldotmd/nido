// What the app tells every UiIcon below it: which icons were chosen, and where this build keeps the
// drawings of icons Nido doesn't bundle. The package reads no settings of its own.
import type { IconRoleLayer } from "@nido/core/icon-roles";
import { createContext, useContext, useMemo, type ReactNode } from "react";

type UiIconChoices = {
  /** The user's pick for each role they changed; roles left out draw their default. */
  overrides: IconRoleLayer;
  /** The folder of the generated icon data files, ending in "/"; without it, picks Nido doesn't bundle draw the default. */
  dataBase?: string;
};

// Without a provider (isolated stories and tests) every role draws its default.
const UiIconChoicesContext = createContext<UiIconChoices>({ overrides: {} });

export function UiIconProvider({
  overrides,
  dataBase,
  children,
}: UiIconChoices & { children: ReactNode }) {
  const value = useMemo(() => ({ overrides, dataBase }), [overrides, dataBase]);
  return <UiIconChoicesContext.Provider value={value}>{children}</UiIconChoicesContext.Provider>;
}

export function useUiIconChoices(): UiIconChoices {
  return useContext(UiIconChoicesContext);
}
