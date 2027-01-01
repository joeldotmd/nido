import type { ActionFacts } from "./action.js";

const MOVES = {
  feature: "move",
  rights: ["move"],
  runsIn: "both",
  reach: "folder",
  changes: true,
} as const;

export const MOVE_ACTIONS = [
  // For both `move` and `recover`, the move right covers updating links in other pages.
  { name: "move", ...MOVES, turn: "alone" },
  { name: "move preview", ...MOVES, changes: false },
  { name: "move edits", ...MOVES, changes: false },
  { name: "move status", ...MOVES, changes: false },
  { name: "copy", ...MOVES, feature: "copy", rights: ["read", "create"], turn: "alone" },
  { name: "copy preview", ...MOVES, feature: "copy", rights: ["read", "create"], changes: false },
  { name: "copy edits", ...MOVES, feature: "copy", rights: ["read", "create"], changes: false },
  { name: "copy status", ...MOVES, feature: "copy", rights: ["read", "create"], changes: false },
  // Recovery can finish an interrupted copy as well as a move.
  { name: "recover", ...MOVES, rights: ["read", "create", "move"], turn: "alone" },
  { name: "recover list", ...MOVES, runsIn: "main", changes: false },
  // Undo needs only the rights required to reverse the original change.
  {
    name: "undo",
    ...MOVES,
    feature: "undo",
    rights: ["create", "edit", "move", "delete"],
    turn: "alone",
  },
  // `recover` covers moves and copies. Finishing a stopped undo requires the same rights as `undo`.
  {
    name: "undo recover",
    ...MOVES,
    feature: "undo",
    rights: ["create", "edit", "move", "delete"],
    turn: "alone",
  },
  // Undo status lists the paths of items the undo moved, trashed, or restored.
  {
    name: "undo status",
    ...MOVES,
    feature: "undo",
    rights: ["read"],
    runsIn: "main",
    changes: false,
  },
] as const satisfies readonly ActionFacts[];
