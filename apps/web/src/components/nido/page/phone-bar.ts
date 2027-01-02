import type { IconRoleId } from "@nido/core/icon-roles";
import { redoDepth, undoDepth } from "@tiptap/pm/history";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { blocksAtCursor } from "./block-actions";
import { linkBoxAt } from "./link-box-edit";
import { allowed } from "./page-link-popup";
import { selectionToolbarAt, type ToolbarMark } from "./selection-toolbar";
import { blocksToAddBelow } from "./slash-menu";
import { phoneTableAt } from "./table-phone";
import { blockTypeOf, typeAtCursor } from "./turn-into";

/** The bar's height, from the top of its border to the keyboard. */
export const PHONE_BAR_HEIGHT = 44;

/** Leave the same gap above the toolbar or menu as above the chat box. */
export const PHONE_BAR_TOAST_GAP = 8;

/** What the bar above a phone's keyboard shows for the selection. */
export type PhoneBarState = {
  /** The icon of the block its menu is for, or null where there's none. */
  icon: IconRoleId | null;
  /** Whether + can add a block here. */
  add: boolean;
  /** Which styles and the link are on, or null where no style can go. */
  on: Record<ToolbarMark, boolean> | null;
  /** Whether "Link" opens the Link box there, as Ctrl/⌘+K does. */
  link: boolean;
  /** Whether the selection is in a cell of a table Core can save, where "Table" shows. */
  table: boolean;
  undo: boolean;
  redo: boolean;
};

/** Icons of blocks that have a menu but no type to turn into. */
const ICONS: Record<string, IconRoleId> = {
  callout: "nido.block.callout",
  horizontalRule: "nido.block.divider",
  table: "nido.block.table",
};

/** The icon of the block, or the first of several, that the bar's menu is for. */
function iconAt(state: EditorState): IconRoleId | null {
  const blocks = blocksAtCursor(state);
  if (blocks === null) return null;
  const type = blockTypeOf(state, blocks);
  if (type !== null) return type.icon;
  const name = state.doc.nodeAt(blocks.from)?.type.name ?? "";
  return ICONS[name] ?? typeAtCursor(state)?.icon ?? "nido.block.text";
}

/** Whether a divider is selected. A tap on one selects it, and no keyboard opens. */
export const dividerSelected = ({ selection }: EditorState) =>
  selection instanceof NodeSelection && selection.node.type.name === "horizontalRule";

function markOn(state: EditorState, name: string): boolean {
  const type = state.schema.marks[name];
  if (type === undefined) return false;
  return type.isInSet(state.storedMarks ?? state.selection.$from.marks()) !== undefined;
}

/**
 * With text selected, the styles are the selection toolbar's. At a bare cursor they're those of its
 * text, or the ones waiting to be typed. Where the Page can't be typed, as in a table Core can't
 * save, no style can change.
 */
export function phoneBarAt(state: EditorState): PhoneBarState {
  const { selection, schema } = state;
  const typeable =
    !(selection instanceof NodeSelection) &&
    selection.$from.parent.isTextblock &&
    allowed(state, state.tr.insertText("x"));
  let on: PhoneBarState["on"] = null;
  if (!selection.empty) on = selectionToolbarAt(state)?.on ?? null;
  else if (
    typeable &&
    schema.marks.bold &&
    selection.$from.parent.type.allowsMarkType(schema.marks.bold)
  ) {
    on = {
      bold: markOn(state, "bold"),
      italic: markOn(state, "italic"),
      underline: markOn(state, "underline"),
      strike: markOn(state, "strike"),
      code: markOn(state, "code"),
      link: markOn(state, "nidoLink"),
    };
  }
  return {
    icon: iconAt(state),
    add: blocksToAddBelow(state) !== null,
    on,
    link: on !== null && linkBoxAt(state) !== null,
    table: phoneTableAt(state) !== null,
    undo: Number(undoDepth(state)) > 0,
    redo: Number(redoDepth(state)) > 0,
  };
}

/** The space at each side of a button while the bar fits, and where it scrolls before it grows. */
export const PHONE_BAR_BASE_GAP = 2.75;
/** The + button and its divider stay fixed as the other buttons scroll. */
const PLUS_WIDTH = 50;
/** Padding at both ends of the scrollable area. */
const PADDING = 4;
/** Width and side margins of the button for the current block's menu. */
const TYPE_WIDTH = 46;
const TYPE_GAP = 4;
const BUTTON = 32;
/** The space at each side of a divider: while every button fits, and closer while it scrolls. */
const DIVIDER_GAP = 4;
const TIGHT_DIVIDER_GAP = 2.5;
/** Scrollable groups after the two menu buttons. */
const GROUPS = [5, 1, 2];

/** The bar's width with `gap` at each side of a button and `divider` at each side of a divider. */
function barWidth(gap: number, divider: number): number {
  const buttons = GROUPS.reduce((sum, count) => sum + count, 0);
  return (
    PLUS_WIDTH +
    2 * PADDING +
    TYPE_WIDTH +
    2 * TYPE_GAP +
    GROUPS.length * (1 + 2 * divider) +
    buttons * (BUTTON + 2 * gap)
  );
}

/**
 * Horizontal distance from the toolbar's left edge to each button center after +, using `gap`
 * between buttons.
 */
export function barCenters(gap: number): number[] {
  let x = PLUS_WIDTH + PADDING + TYPE_GAP;
  const centers = [x + TYPE_WIDTH / 2];
  x += TYPE_WIDTH + TYPE_GAP;
  for (const count of GROUPS) {
    x += 1 + 2 * TIGHT_DIVIDER_GAP;
    for (let index = 0; index < count; index += 1) {
      centers.push(x + gap + BUTTON / 2);
      x += BUTTON + 2 * gap;
    }
  }
  return centers;
}

/**
 * Where the bar doesn't fit `width` it scrolls, and the space beside each button grows from
 * `PHONE_BAR_BASE_GAP` just enough that the screen's edge runs through the middle of a button. The
 * cut button shows there's more.
 */
export function phoneBarLayout(width: number): { scrolls: false } | { scrolls: true; gap: number } {
  if (barWidth(PHONE_BAR_BASE_GAP, DIVIDER_GAP) <= width) return { scrolls: false };
  const centers = barCenters(PHONE_BAR_BASE_GAP);
  let grow = Number.POSITIVE_INFINITY;
  // The n-th button after the first moves by 2n - 1 gaps as they grow.
  centers.slice(1).forEach((center, index) => {
    if (center <= width) grow = Math.min(grow, (width - center) / (2 * index + 1));
  });
  return { scrolls: true, gap: PHONE_BAR_BASE_GAP + (Number.isFinite(grow) ? grow : 0) };
}
