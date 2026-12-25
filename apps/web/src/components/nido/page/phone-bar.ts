import { redoDepth, undoDepth } from "@tiptap/pm/history";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { linkBoxAt } from "./link-box-edit";
import { allowed } from "./page-link-popup";
import { inOneLine } from "./page-typing";
import { selectionToolbarAt, type ToolbarMark } from "./selection-toolbar";
import { HEADING_ROWS, SLASH_ROWS, type SlashBlockRow } from "./slash-menu-items";
import { phoneTableAt } from "./table-phone";

/** The bar's height, from the top of its border to the keyboard. */
export const PHONE_BAR_HEIGHT = 44;

/** What the bar above a phone's keyboard shows for the selection. */
export type PhoneBarState = {
  /** The type of the block with the cursor, or null where the block can't be changed. */
  type: SlashBlockRow | null;
  /** Which styles and the link are on, or null where no style can go. */
  on: Record<ToolbarMark, boolean> | null;
  /** Whether "Link" opens the Link box there, as Ctrl/⌘+K does. */
  link: boolean;
  /** Whether the selection is in a cell of a table Core can save, where "Table" shows. */
  table: boolean;
  undo: boolean;
  redo: boolean;
};

const BLOCK_ROWS = new Map(
  [...SLASH_ROWS.flat(), ...HEADING_ROWS].flatMap((row): [string, SlashBlockRow][] =>
    "command" in row ? [[row.id, row]] : [],
  ),
);

/** The row of each list and quote, for a block inside one. */
const AROUND: Record<string, string> = {
  bulletList: "bulletedList",
  orderedList: "numberedList",
  taskList: "toDo",
  blockquote: "quote",
};

/** The block type the cursor is in: its own type, or the nearest list or quote around it. */
function typeAt(state: EditorState): SlashBlockRow | null {
  const { $from } = state.selection;
  const block = $from.parent;
  if (!block.isTextblock) return null;
  if (block.type.name === "heading") return HEADING_ROWS[Number(block.attrs.level) - 1] ?? null;
  if (block.type.spec.code === true) return BLOCK_ROWS.get("codeBlock") ?? null;
  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    const around = AROUND[$from.node(depth).type.name];
    if (around !== undefined) return BLOCK_ROWS.get(around) ?? null;
  }
  return block.type.name === "paragraph" ? (BLOCK_ROWS.get("text") ?? null) : null;
}

function markOn(state: EditorState, name: string): boolean {
  const type = state.schema.marks[name];
  if (type === undefined) return false;
  return type.isInSet(state.storedMarks ?? state.selection.$from.marks()) !== undefined;
}

/**
 * With text selected, the styles are the selection toolbar's. At a bare cursor they're those of its
 * text, or the ones waiting to be typed. Where the Page can't be typed, as in a table Core can't
 * save, neither the type nor a style can change. In a table's cell or a callout's title, only the
 * styles can.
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
    // A table's cell and a callout's title hold one line of text, so no other block type fits.
    type: typeable && !inOneLine(state) ? typeAt(state) : null,
    on,
    link: on !== null && linkBoxAt(state) !== null,
    table: phoneTableAt(state) !== null,
    undo: Number(undoDepth(state)) > 0,
    redo: Number(redoDepth(state)) > 0,
  };
}

/** The space at each side of a button while the bar fits, and where it scrolls before it grows. */
export const PHONE_BAR_BASE_GAP = 2.75;
/** The bar's padding at each end while it scrolls. */
const PADDING = 4;
/** The block-type button: its width, and the space at each side of it. */
const TYPE_WIDTH = 46;
const TYPE_GAP = 4;
const BUTTON = 32;
/** The space at each side of a divider: while every button fits, and closer while it scrolls. */
const DIVIDER_GAP = 4;
const TIGHT_DIVIDER_GAP = 2.5;
/** The buttons after the block type, by group: the styles, "Link", Undo and Redo. */
const GROUPS = [5, 1, 2];

/** The bar's width with `gap` at each side of a button and `divider` at each side of a divider. */
function barWidth(gap: number, divider: number): number {
  const buttons = GROUPS.reduce((sum, count) => sum + count, 0);
  return (
    2 * PADDING +
    TYPE_WIDTH +
    2 * TYPE_GAP +
    GROUPS.length * (1 + 2 * divider) +
    buttons * (BUTTON + 2 * gap)
  );
}

/** The centers of the bar's buttons, from its left edge, while it scrolls with `gap`. */
export function barCenters(gap: number): number[] {
  let x = PADDING + TYPE_GAP;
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
  // The n-th button after the block type moves by 2n - 1 gaps as they grow.
  centers.slice(1).forEach((center, index) => {
    if (center <= width) grow = Math.min(grow, (width - center) / (2 * index + 1));
  });
  return { scrolls: true, gap: PHONE_BAR_BASE_GAP + (Number.isFinite(grow) ? grow : 0) };
}
