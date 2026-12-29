/** Keep these keys stable so permissions can refer to them. */
export const FEATURES = [
  "browse",
  "search",
  "broken-links",
  "create",
  "edit",
  "copy",
  "move",
  "trash",
  "delete",
  "undo",
  "history",
  "chats",
  "agents",
  "agents-online",
  "commands",
  "own-preferences",
  "home-settings",
  "nests",
  "connections",
  "access",
  "own-devices",
  "record",
  // Setup and service control are for the owner and anyone granted full computer access.
  "setup",
] as const;

export type Feature = (typeof FEATURES)[number];
