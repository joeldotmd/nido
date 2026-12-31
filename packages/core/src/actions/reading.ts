import type { ActionFacts } from "./action.js";

const READS = {
  feature: "browse",
  rights: ["read"],
  runsIn: "folder",
  reach: "folder",
  changes: false,
} as const;

export const READING_ACTIONS = [
  { name: "list", ...READS },
  { name: "tree", ...READS },
  { name: "read", ...READS },
  { name: "inspect", ...READS },
  { name: "projects", ...READS },
  { name: "pages", ...READS },
  { name: "items", ...READS },
  { name: "fields", ...READS },
  { name: "assess", ...READS },
  { name: "preview", ...READS },
  { name: "download", ...READS },
  { name: "archive", ...READS },
  // ID lookups can span Nests. For files other than pages, the IDs live in `.nido`.
  { name: "item", ...READS, runsIn: "both" },
  // Watch also reads move, deletion, and trash events from `.nido`.
  { name: "watch", ...READS, runsIn: "both" },
  { name: "find", ...READS, feature: "search" },
  { name: "search", ...READS, feature: "search" },
  { name: "find files", ...READS, feature: "search" },
  { name: "search text", ...READS, feature: "search" },
  { name: "links", ...READS, feature: "broken-links" },
  { name: "history", ...READS, feature: "history", runsIn: "main" },
  { name: "versions list", ...READS, feature: "history", runsIn: "main" },
  { name: "versions show", ...READS, feature: "history", runsIn: "main" },
  { name: "versions diff", ...READS, feature: "history", runsIn: "main" },
] as const satisfies readonly ActionFacts[];
