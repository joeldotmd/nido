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
  { name: "move", ...MOVES },
  { name: "move preview", ...MOVES, changes: false },
  { name: "move edits", ...MOVES, changes: false },
  { name: "move status", ...MOVES, changes: false },
  { name: "copy", ...MOVES, feature: "copy", rights: ["read", "create"] },
  // Recovery can finish an interrupted copy as well as a move.
  { name: "recover", ...MOVES, rights: ["read", "create", "move"] },
  { name: "recover list", ...MOVES, runsIn: "main", changes: false },
  // Undo needs only the rights required to reverse the original change.
  { name: "undo", ...MOVES, feature: "undo", rights: ["create", "edit", "move", "delete"] },
] as const satisfies readonly ActionFacts[];
