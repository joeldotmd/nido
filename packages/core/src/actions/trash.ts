import type { ActionFacts } from "./action.js";

const TRASHES = {
  feature: "trash",
  rights: ["delete"],
  runsIn: "both",
  reach: "folder",
  changes: true,
} as const;

const DELETES = {
  ...TRASHES,
  feature: "delete",
  asksPerson: "Once you delete an item for good, you can't restore it.",
} as const;

export const TRASH_ACTIONS = [
  // Replace also needs `trash add` because it sends the existing item to the trash.
  // The list gives the most an action may need. A permission check must determine
  // whether the request actually replaces an item.
  { name: "trash add", ...TRASHES, turn: "alone" },
  // The Nest stores trashed items in `.nido`.
  { name: "trash list", ...TRASHES, rights: ["read", "delete"], runsIn: "main", changes: false },
  { name: "trash show", ...TRASHES, rights: ["read", "delete"], runsIn: "main", changes: false },
  { name: "trash restore", ...TRASHES, rights: ["create"], turn: "alone" },
  { name: "delete preview", ...TRASHES, feature: "delete", changes: false },
  { name: "delete", ...DELETES, turn: "alone" },
  { name: "trash delete", ...DELETES, runsIn: "main", turn: "alone" },
  { name: "trash empty", ...DELETES, runsIn: "main", turn: "steps" },
] as const satisfies readonly ActionFacts[];
