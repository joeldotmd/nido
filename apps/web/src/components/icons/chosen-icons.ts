// The icons the user chose in `appearance.iconOverrides`, and the startup wait for their drawings.
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { useEffect, useState } from "react";
import { ICON_DATA_BASE } from "virtual:nido-icon-data";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { bundledArtwork, loadIconDrawings, useIconDrawingsSettled } from "@nido/ui";
import type { IconRoleLayer, IconRoleSource } from "@nido/core/icon-roles";

// Long enough that chosen icons don't flash the default first, short enough that a slow or missing
// data file doesn't hold the page back.
export const CHOSEN_ICONS_TIMEOUT_MS = 1_000;

/** The overrides for the current interface icon theme; role IDs were checked by Core. */
export function currentIconOverrides(snapshot: SettingsSnapshot | null): IconRoleLayer {
  if (!snapshot) return {};
  const { values } = snapshot;
  const overrides: IconRoleLayer | undefined =
    values["appearance.iconOverrides"][values["appearance.interfaceIconTheme"]];
  return overrides ?? {};
}

/** Chosen icons Nido doesn't bundle, whose drawings come from the icon data files. */
export function chosenIconSources(snapshot: SettingsSnapshot | null): IconRoleSource[] {
  return Object.values(currentIconOverrides(snapshot)).filter(
    (source): source is IconRoleSource =>
      source !== undefined && bundledArtwork(source) === undefined,
  );
}

/**
 * False until settings are ready and the chosen icons have loaded, failed or timed out. Once true
 * it stays true, so later changes never blank the page.
 */
export function useChosenIconsReady(settings: SettingsStreamState): boolean {
  const [latched, setLatched] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const sources = settings.ready ? chosenIconSources(settings.snapshot) : [];
  const settled = useIconDrawingsSettled(ICON_DATA_BASE, sources);
  const ready = latched || (settings.ready && (settled || timedOut));
  if (ready && !latched) setLatched(true);

  const waiting = settings.ready && !ready;
  const sourceKey = sources.map((source) => `${source.library}/${source.name}`).join(",");
  useEffect(() => {
    if (!waiting) return;
    void loadIconDrawings(ICON_DATA_BASE, sources);
    const timeout = setTimeout(() => setTimedOut(true), CHOSEN_ICONS_TIMEOUT_MS);
    return () => clearTimeout(timeout);
    // `sourceKey` names the sources; the array itself is rebuilt on every render.
  }, [waiting, sourceKey]);

  return ready;
}
