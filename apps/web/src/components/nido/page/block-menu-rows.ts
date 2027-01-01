import type { IconRoleId } from "@nido/core/icon-roles";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import {
  changeBlocks,
  deleteBlocks,
  duplicateBlocks,
  inPair,
  isOneBlock,
  moveBlocks,
  type Blocks,
} from "./block-actions";
import { isNotSaved } from "./block-handle";
import type { WrittenAs } from "./page-edits";
import { inCallout } from "./slash-menu";
import {
  blockTypeGroups,
  HEADING_ROWS,
  type SlashBlockRow,
  type SlashRow,
} from "./slash-menu-items";
import { blockTypeOf, canTurnInto } from "./turn-into";
import { canCopyPages, copyBlocks } from "./use-page-copy";

/** Block actions shared by the desktop handle menu and the phone toolbar. */

export type BlockAction = {
  label: string;
  icon: IconRoleId;
  variant?: "destructive";
} & (
  | { run: (state: EditorState, blocks: Blocks) => Transaction | null }
  /** Copy to the clipboard without editing the page. */
  | { copies: true }
  /** Opens the window that moves the block to another place (`MoveBlockDialog`). */
  | { movesTo: true }
);

/** Menu groups in display order. */
const GROUPS: BlockAction[][] = [
  [
    {
      label: "Move up",
      icon: "ui.block.move-up",
      run: (state, blocks) => moveBlocks(state, blocks, "up"),
    },
    {
      label: "Move down",
      icon: "ui.block.move-down",
      run: (state, blocks) => moveBlocks(state, blocks, "down"),
    },
    { label: "Move to…", icon: "ui.action.move", movesTo: true },
  ],
  [
    { label: "Copy", icon: "ui.action.copy", copies: true },
    { label: "Duplicate", icon: "ui.block.duplicate", run: duplicateBlocks },
  ],
  [{ label: "Delete", icon: "ui.block.delete", variant: "destructive", run: deleteBlocks }],
];

export type BlockRow = { action: BlockAction; offered: boolean };

/** Whether `blocks` is one saved block outside an unresolved edit pair, so Move to… can move it. */
export const canMoveAway = (state: EditorState, blocks: Blocks) =>
  isOneBlock(state, blocks) && !inPair(state, blocks) && !isNotSaved(state, blocks);

/** Whether `action` can run on `blocks` now. */
function isOffered(state: EditorState, blocks: Blocks, action: BlockAction): boolean {
  if ("copies" in action) return canCopyPages();
  if ("movesTo" in action) return canMoveAway(state, blocks);
  return action.run(state, blocks) !== null;
}

/**
 * Group the menu actions and mark which ones the selection allows.
 * Show "Move to…" only if the page can open the Move to window.
 */
export const blockRows = (
  state: EditorState,
  blocks: Blocks,
  { canMoveTo = false }: { canMoveTo?: boolean } = {},
): BlockRow[][] =>
  GROUPS.map((group) =>
    group
      .filter((action) => canMoveTo || !("movesTo" in action))
      .map((action) => ({ action, offered: isOffered(state, blocks, action) })),
  );

/** The current block type and the types available in Turn into. */
export type BlockTypes = { current: SlashBlockRow; groups: SlashRow[][]; offered: boolean };

export function blockTypes(state: EditorState, blocks: Blocks): BlockTypes | null {
  const current = blockTypeOf(state, blocks);
  const block = state.doc.nodeAt(blocks.from);
  if (current === null || block === null) return null;
  const groups = blockTypeGroups(current, inCallout(state, blocks.from))
    .map((group) =>
      group.filter((row) => canTurnInto(block, "command" in row ? row : HEADING_ROWS[0]!)),
    )
    .filter((group) => group.length > 0);
  return { current, groups, offered: !inPair(state, blocks) };
}

/** Copy uses the original Markdown for unchanged blocks. Move to… calls `onMoveTo`. */
export function runBlockAction(
  editor: Editor,
  action: BlockAction,
  blocks: Blocks,
  writtenAs: WrittenAs,
  onMoveTo?: (blocks: Blocks) => void,
): void {
  if ("copies" in action) copyBlocks(editor.state.doc, blocks, writtenAs);
  else if ("movesTo" in action) onMoveTo?.(blocks);
  else changeBlocks(editor, action.run, blocks);
}
