import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { useState } from "react";
import { useSettings } from "./settings-context";

type Chosen<T> = {
  value: T;
  /** The snapshot when the user chose; the choice shows until a newer snapshot arrives. */
  since: SettingsSnapshot | null;
};

/**
 * A value the user just chose, shown in place of `current` until the next settings snapshot brings
 * back what was saved. `forget` drops it at once, as after a failed save.
 */
export function useChosenValue<T>(current: T) {
  const { snapshot } = useSettings();
  const [chosen, setChosen] = useState<Chosen<T> | null>(null);
  const shown = chosen && chosen.since === snapshot ? chosen.value : current;
  return {
    shown,
    choose: (value: T) => setChosen({ value, since: snapshot }),
    forget: () => setChosen(null),
  };
}
