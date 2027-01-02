import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { useState } from "react";
import { useSettings } from "./settings-context";

type Chosen<T> = {
  value: T;
  /** The newest snapshot the choice hides. The next one shows again. */
  since: SettingsSnapshot | null;
  /** While its save runs, the choice also hides new snapshots: they can be from earlier saves. */
  saving: boolean;
  /** Whether a snapshot has brought the choice back while its save ran. */
  seen: boolean;
};

/**
 * A value the user just chose, shown in place of `current` until the next settings snapshot brings
 * back what was saved. `forget` drops it at once, as after a failed save.
 *
 * With `saving`, the choice stays through every snapshot until `saved` is called, so an earlier
 * save can't replace a newer choice.
 */
export function useChosenValue<T>(current: T) {
  const { snapshot } = useSettings();
  const [chosen, setChosen] = useState<Chosen<T> | null>(null);
  if (chosen?.saving && chosen.since !== snapshot) {
    setChosen({ ...chosen, since: snapshot, seen: chosen.seen || chosen.value === current });
  }
  const shown = chosen && (chosen.saving || chosen.since === snapshot) ? chosen.value : current;
  return {
    shown,
    choose: (value: T, { saving = false } = {}) =>
      setChosen({ value, since: snapshot, saving, seen: false }),
    /** The newest choice is saved. If its snapshot hasn't arrived yet, the choice waits for it. */
    saved: () =>
      setChosen((last) => (last === null || last.seen ? null : { ...last, saving: false })),
    forget: () => setChosen(null),
  };
}
