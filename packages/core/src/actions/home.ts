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

const OWN_DEVICES = {
  feature: "own-devices",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

const CONNECTED_APPS = {
  feature: "connections",
  rights: [],
  runsIn: "main",
  reach: "folder",
  changes: false,
} as const;

export const HOME_ACTIONS = [
  { name: "home", ...SHOWS },
  { name: "nests", ...SHOWS },
  { name: "roots", ...SHOWS },
  { name: "mcp", ...RUNS_NIDO },
  { name: "mcp list", ...CONNECTED_APPS },
  // Removing an app grants no access; a local app can reconnect on its next call.
  { name: "mcp remove", ...CONNECTED_APPS, changes: true },
  {
    name: "mcp set",
    ...CONNECTED_APPS,
    changes: true,
    asksPerson: "It can let an app create and edit files in every Nest and repository.",
  },
  { name: "mcp request", ...CONNECTED_APPS },
  {
    name: "mcp request answer",
    ...CONNECTED_APPS,
    changes: true,
    personOnly: "An app must not answer its own request to make changes.",
  },
  // Refreshing a whole Nest can update its ID records.
  { name: "catalog refresh", ...SHOWS, reach: "home", changes: true },
  { name: "nest adopt", ...RUNS_NIDO, feature: "nests" },
  { name: "nest unregister", ...RUNS_NIDO, feature: "nests" },
  { name: "versions on", ...RUNS_NIDO, feature: "nests", reach: "home" },
  { name: "versions off", ...RUNS_NIDO, feature: "nests", reach: "home" },
  { name: "versions status", ...SHOWS, feature: "history" },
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
  { name: "devices", ...OWN_DEVICES },
  { name: "device sign out", ...OWN_DEVICES, changes: true },
  {
    name: "device add",
    ...OWN_DEVICES,
    changes: true,
    personOnly:
      "The one-time code signs a browser in as the owner. Replacing a leaked API key doesn't sign that browser out.",
  },
  { name: "device add status", ...OWN_DEVICES },
  // Agents may cancel a code. That only blocks sign-in with that code.
  { name: "device add cancel", ...OWN_DEVICES, changes: true },
  { name: "daemon", ...RUNS_NIDO },
  { name: "daemon install", ...RUNS_NIDO },
  { name: "daemon status", ...READS_STATUS },
  { name: "daemon stop", ...RUNS_NIDO },
  { name: "daemon restart", ...RUNS_NIDO },
  { name: "daemon uninstall", ...RUNS_NIDO },
] as const satisfies readonly ActionFacts[];
