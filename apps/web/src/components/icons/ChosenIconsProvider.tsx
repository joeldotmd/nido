import { UiIconProvider } from "@nido/ui";
import { useMemo, type ReactNode } from "react";
import { ICON_DATA_BASE } from "virtual:nido-icon-data";
import { useSettings } from "@/settings/settings-context";
import { currentIconOverrides } from "./chosen-icons";

/**
 * Gives every `UiIcon` below it the icons chosen in settings and this build's icon data folder.
 * Render it inside the settings it should follow.
 */
export function ChosenIconsProvider({ children }: { children: ReactNode }) {
  const { snapshot } = useSettings();
  // A new layer only with a new snapshot, so icons don't redraw each time the parent does.
  const overrides = useMemo(() => currentIconOverrides(snapshot), [snapshot]);
  return (
    <UiIconProvider overrides={overrides} dataBase={ICON_DATA_BASE}>
      {children}
    </UiIconProvider>
  );
}
