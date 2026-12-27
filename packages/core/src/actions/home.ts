import type { ActionFacts } from "./action.js";

const SHOWS = {
  feature: "browse",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

const READS_STATUS = {
  feature: "setup",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

const RUNS_NIDO = {
  feature: "setup",
  rights: [],
  runsIn: "main",
  reach: "computer",
  changes: true,
} as const;

export const HOME_ACTIONS = [
  { name: "home", ...SHOWS },
  { name: "nests", ...SHOWS },
  // Refreshing a whole Nest can update its ID records.
  { name: "catalog refresh", ...SHOWS, reach: "home", changes: true },
  { name: "nest adopt", ...RUNS_NIDO, feature: "nests" },
  { name: "nest unregister", ...RUNS_NIDO, feature: "nests" },
  { name: "setup", ...RUNS_NIDO },
  { name: "home use", ...RUNS_NIDO },
  { name: "web", ...RUNS_NIDO },
  { name: "web install", ...RUNS_NIDO },
  { name: "web status", ...READS_STATUS },
  { name: "web stop", ...RUNS_NIDO },
  { name: "web restart", ...RUNS_NIDO },
  { name: "web uninstall", ...RUNS_NIDO },
  {
    name: "web pair",
    ...RUNS_NIDO,
    feature: "own-devices",
    personOnly: "The link signs a browser in as the owner, with access to everything.",
  },
  { name: "daemon", ...RUNS_NIDO },
  { name: "daemon install", ...RUNS_NIDO },
  { name: "daemon status", ...READS_STATUS },
  { name: "daemon stop", ...RUNS_NIDO },
  { name: "daemon restart", ...RUNS_NIDO },
  { name: "daemon uninstall", ...RUNS_NIDO },
] as const satisfies readonly ActionFacts[];
