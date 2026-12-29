import type { ActionFacts } from "./action.js";

const PREFERENCES = {
  feature: "own-preferences",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

export const SETTINGS_ACTIONS = [
  { name: "settings list", ...PREFERENCES },
  { name: "settings get", ...PREFERENCES },
  { name: "settings watch", ...PREFERENCES },
  { name: "settings validate", ...PREFERENCES },
  { name: "settings path", ...PREFERENCES },
  { name: "settings schema", ...PREFERENCES },
  // The setting determines who the change affects.
  { name: "settings set own", ...PREFERENCES, changes: true },
  {
    name: "settings set home",
    ...PREFERENCES,
    feature: "home-settings",
    reach: "home",
    changes: true,
  },
  {
    name: "settings set computer",
    ...PREFERENCES,
    feature: "home-settings",
    reach: "computer",
    changes: true,
  },
] as const satisfies readonly ActionFacts[];
