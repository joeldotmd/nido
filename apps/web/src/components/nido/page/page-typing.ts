import { Fragment, type Node as ProseMirrorNode, type ResolvedPos, Slice } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { newlineInCode } from "@tiptap/pm/commands";
import { liftListItem, sinkListItem } from "@tiptap/pm/schema-list";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { ReplaceAroundStep, ReplaceStep, type Step } from "@tiptap/pm/transform";
import { addRowAfter, CellSelection, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { WHOLE_BLOCKS } from "./block-actions";
import { turnIntoBlocks } from "./callout-kinds";
import { boxedListsAsTasks, joinTouchingLists } from "./list-joins";
import { LIST_TYPES, LOCKED_TYPES } from "./page-schema";
import { markdownSlice, pastable, pastedCells, pasteParser } from "./paste-blocks";
import { around, cursorIn, tabInLastCell } from "./table-rows";
import { isSentAsRead } from "./tiptap-to-page-blocks";

/**
 * What typing may change in a Page while some blocks can't be edited yet:
 * paragraphs, headings, lists, quotes, code blocks, the cells of a table Core can save, callouts'
 * titles, and callouts' and named blocks' bodies can be typed in; locked blocks (a table Core can't
 * save, a block shown as source) can't, nor anything inside them. A callout's title is one line, as
 * a cell is: nothing joins it to the body, and its line stays unless the whole callout goes. A
 * selection that covers one whole
 * removes it with the rest, and undo brings it back. A selection that goes
 * into a locked block takes the whole block. A block selected as a whole goes only with Backspace
 * or Delete; a letter does nothing.
 * Backspace at the start of a block right below a locked block or a divider, or Delete at the end
 * of one right above it, selects that block first, also in a list. In code, Enter starts a new
 * line, Tab indents and Shift+Tab outdents the selected lines, and text never moves between code
 * and the block beside it; the arrow keys always leave it. In a list, Tab and Shift+Tab indent and
 * outdent the item, and Backspace in an empty paragraph right below a list inside an item removes
 * it, as at the top level. Two lists with the same marker that end up touching are joined in the
 * same step, and a mixed list that loses its last plain item is a to-do list again
 * (`list-joins.ts`).
 *
 * The editor kit's Markdown typing is off on the editor, for the Page's own
 * (`markdown-typing.ts`); its formatting and block keys are off here. A paste keeps what a Page
 * edits and brings the rest in as text (`paste-blocks.ts`); a drop from outside is plain text.
 */

/** A transaction that carries Core's own text, such as the keys after a save: never dropped. */
export const FROM_CORE = "nidoFromCore";

const TYPABLE = new Set(["paragraph", "heading", "nidoCode", "opaque"]);
/** Whether nothing inside `node` can be typed in yet: a locked block. */
const closed = (node: ProseMirrorNode) => isSentAsRead(node);
/** Blocks the first Backspace below, or Delete above, selects as a whole. */
const SELECTED_FIRST = new Set([...LOCKED_TYPES, "horizontalRule"]);

/** Blocks a change goes into only whole or wholly inside: a table, and a block shown as source. */
const isLockedNode = (node: ProseMirrorNode) => LOCKED_TYPES.includes(node.type.name);
/** Blocks with a body under a first line that stays: a callout and a named block. */
const FENCED = new Set(["callout", "colonFence"]);

/** The outermost table or locked block `$position` is inside, with where it starts; null outside any. */
function lockedAround($position: ResolvedPos): { start: number; end: number } | null {
  for (let depth = 1; depth <= $position.depth; depth++) {
    const node = $position.node(depth);
    if (isLockedNode(node)) {
      const start = $position.before(depth);
      return { start, end: start + node.nodeSize };
    }
  }
  return null;
}

/**
 * The range `from` to `to` widened to take the whole of each locked block it only partly covers.
 * The same range when it covers none partly, or lies inside one.
 */
export function widenedOverLocked(
  doc: ProseMirrorNode,
  from: number,
  to: number,
): { from: number; to: number } {
  const start = lockedAround(doc.resolve(from));
  const end = lockedAround(doc.resolve(to));
  if (start !== null && end !== null && start.start === end.start) return { from, to };
  return { from: start?.start ?? from, to: end?.end ?? to };
}

/**
 * Whether a change from `from` to `to` of `doc` goes across a callout's title's edge without taking
 * the whole callout, as Backspace at the start of its body would, joining the body's first line to
 * it. A change inside the title is typing in it.
 */
function reachesTitle(doc: ProseMirrorNode, from: number, to: number): boolean {
  let reaches = false;
  doc.nodesBetween(from, to, (node, position) => {
    if (reaches || node.type.name !== "callout") return !reaches;
    if (from <= position && position + node.nodeSize <= to) return false;
    const title = node.firstChild;
    const start = position + 1;
    if (title?.type.name !== "calloutTitle") return true;
    const end = start + title.nodeSize;
    const inside = from > start && to < end;
    if (from < end && to > start && !inside) reaches = true;
    return !reaches;
  });
  return reaches;
}

/**
 * Whether `step` takes the start of a callout or a named block without its end: its first line
 * would go, as a deletion from above into its body would, Backspace at the start of a body with no
 * title, or a key that joins it to one above. The step's own ranges count, not where the documents
 * differ: a callout whose only body paragraph joins the block above differs over all of it.
 */
function cutsCalloutStart(doc: ProseMirrorNode, step: Step): boolean {
  const ranges =
    step instanceof ReplaceAroundStep
      ? [
          [step.from, step.gapFrom],
          [step.gapTo, step.to],
        ]
      : step instanceof ReplaceStep
        ? [[step.from, step.to]]
        : [];
  const cutsStart = ranges.some(([from, to]) => {
    let cuts = false;
    if (from! < to!) {
      doc.nodesBetween(from!, to!, (node, position) => {
        const end = position + node.nodeSize;
        if (FENCED.has(node.type.name) && from! <= position && to! > position && to! < end) {
          cuts = true;
        }
        return !cuts;
      });
    }
    return cuts;
  });
  return cutsStart || movesFenced(doc, step, ranges);
}

/**
 * Whether `step` moves a whole callout or named block across another one's edge, as Delete at the
 * end of a callout's body would with a callout right below, putting that one inside it.
 */
function movesFenced(doc: ProseMirrorNode, step: Step, ranges: number[][]): boolean {
  if (!(step instanceof ReplaceAroundStep)) return false;
  let moved = false;
  doc.nodesBetween(step.gapFrom, step.gapTo, (node, position) => {
    if (FENCED.has(node.type.name) && position >= step.gapFrom) {
      moved ||= position + node.nodeSize <= step.gapTo;
    }
    return !moved;
  });
  return (
    moved &&
    ranges.some(([from, to]) => {
      let edge = false;
      if (from! < to!) {
        doc.nodesBetween(from!, to!, (node, position) => {
          const end = position + node.nodeSize;
          const start = from! <= position && position < to!;
          if (FENCED.has(node.type.name) && (start || (from! < end && end <= to!))) edge = true;
          return !edge;
        });
      }
      return edge;
    })
  );
}

/** Whether a change from `from` to `to` of `doc` is one typing may make. */
function allowed(doc: ProseMirrorNode, from: number, to: number): boolean {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  // Wholly inside a block that can't be typed in yet, such as a table: no.
  for (let depth = 1; depth <= $from.sharedDepth(to); depth++) {
    if (closed($from.node(depth))) return false;
  }
  // Across blocks: never through part of a table or a locked block, nor across a callout's title.
  // Inside one table Core can save, its cells are typed in.
  const start = lockedAround($from);
  const end = lockedAround($to);
  const inOne = start !== null && end !== null && start.start === end.start;
  return (inOne || (start === null && end === null)) && !reachesTitle(doc, from, to);
}

/**
 * Whether every step of `transaction` is a change typing may make. Each step's change is where the
 * documents before and after it differ, so marks and attributes count too; unchanged parts are
 * shared, so the comparison skips them.
 */
function allowedSteps(transaction: Transaction): boolean {
  return transaction.steps.every((step, index) => {
    const before = transaction.docs[index]!;
    if (cutsCalloutStart(before, step)) return false;
    const after = transaction.docs[index + 1] ?? transaction.doc;
    const from = before.content.findDiffStart(after.content);
    if (from === null) return true;
    const end = before.content.findDiffEnd(after.content);
    return allowed(before, from, Math.max(from, end?.a ?? from));
  });
}

/** Whether the selection is a block selected as a whole. */
const blockSelected = (state: EditorState) =>
  state.selection instanceof NodeSelection && state.selection.node.isBlock;

type Dispatch = ((transaction: Transaction) => void) | undefined;

/** Deletes the selection, widened over the locked blocks it partly covers; false if it needn't be. */
export function deleteWidened(state: EditorState, dispatch: Dispatch): boolean {
  const { from, to, empty } = state.selection;
  if (empty) return false;
  const widened = widenedOverLocked(state.doc, from, to);
  if (widened.from === from && widened.to === to) return false;
  dispatch?.(state.tr.delete(widened.from, widened.to).scrollIntoView());
  return true;
}

/** Blocks whose first or last block is the one right below or above them on screen. */
const OPEN = new Set([...LIST_TYPES, "listItem", "taskItem"]);

/**
 * The block a Backspace at the start of the block right below it, or a Delete at the end of the
 * one right above it, selects first: a locked block or a divider, beside the block in the Page or
 * in a list item, or the last block of the list right above it.
 */
function besideSelectable(state: EditorState, direction: "before" | "after"): number | null {
  const { $from, empty } = state.selection;
  if (!empty || !TYPABLE.has($from.parent.type.name)) return null;
  const depth = $from.depth;
  for (let above = 1; above < depth; above++) {
    if (closed($from.node(above))) return null;
  }
  const atEdge =
    direction === "before"
      ? $from.parentOffset === 0
      : $from.parentOffset === $from.parent.content.size;
  if (!atEdge) return null;
  const holder = $from.node(depth - 1);
  const index = $from.index(depth - 1) + (direction === "before" ? -1 : 1);
  if (index < 0 || index >= holder.childCount) return null;
  let neighbor = holder.child(index);
  let position = direction === "before" ? $from.before(depth) : $from.after(depth);
  // Into a list, to the block that ends it, or starts it: each level steps over one token.
  while (OPEN.has(neighbor.type.name)) {
    const inner = direction === "before" ? neighbor.lastChild : neighbor.firstChild;
    if (inner === null) break;
    neighbor = inner;
    position += direction === "before" ? -1 : 1;
  }
  if (!SELECTED_FIRST.has(neighbor.type.name)) return null;
  return direction === "before" ? position - neighbor.nodeSize : position;
}

/** Selects the block beside, as the first Backspace or Delete does; false where there's none. */
export function selectBeside(
  state: EditorState,
  dispatch: Dispatch,
  direction: "before" | "after",
): boolean {
  const position = besideSelectable(state, direction);
  if (position === null) return false;
  dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, position)));
  return true;
}

/** Code, and a block shown as its source, typed in as code. */
const isCode = (node: ProseMirrorNode) => node.type.spec.code === true;

const isListItemNode = (node: ProseMirrorNode) =>
  node.type.name === "listItem" || node.type.name === "taskItem";

/**
 * Backspace at the start of a block, or Delete at its end, with code on one side: text never moves
 * between code and the block beside it, also when that's the last or first block of a list or a
 * quote beside it. An empty block goes, otherwise the cursor moves into the other block. The editor
 * kit would join the two, putting line breaks in a paragraph, or dropping links and pictures in
 * code.
 */
export function besideCode(
  state: EditorState,
  dispatch: Dispatch,
  direction: "before" | "after",
): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return false;
  const atEdge =
    direction === "before"
      ? $from.parentOffset === 0
      : $from.parentOffset === $from.parent.content.size;
  if (!atEdge) return false;
  const isContainer = (node: ProseMirrorNode) =>
    OPEN.has(node.type.name) || node.type.name === "blockquote";
  // Delete at the end of a list's or a quote's last block reaches the block after the list or
  // quote. Backspace at the start of their first block is left to the editor kit, which takes the
  // block out of them.
  let depth = $from.depth;
  while (
    direction === "after" &&
    depth > 1 &&
    isContainer($from.node(depth - 1)) &&
    $from.index(depth - 1) === $from.node(depth - 1).childCount - 1
  ) {
    depth--;
  }
  const holder = $from.node(depth - 1);
  const index = $from.index(depth - 1);
  const besideIndex = index + (direction === "before" ? -1 : 1);
  if (besideIndex < 0 || besideIndex >= holder.childCount) return false;
  let beside = holder.child(besideIndex);
  let position = direction === "before" ? $from.before(depth) : $from.after(depth);
  // Into a list or a quote, to the block that ends it, or starts it: each level steps over one token.
  while (!beside.isTextblock) {
    if (!isContainer(beside)) return false;
    const inner = direction === "before" ? beside.lastChild : beside.firstChild;
    if (inner === null) return false;
    beside = inner;
    position += direction === "before" ? -1 : 1;
  }
  if (!isCode($from.parent) && !isCode(beside)) return false;
  // Just inside the block beside, at its end or start.
  const into = position + (direction === "before" ? -1 : 1);
  const transaction = state.tr;
  // A list item's first block is its own text, which stays, and so does a list's or quote's last.
  const parent = $from.node($from.depth - 1);
  const goes =
    $from.parent.content.size === 0 &&
    depth === $from.depth &&
    !(isListItemNode(parent) && $from.index($from.depth - 1) === 0);
  if (goes) transaction.delete($from.before(), $from.after());
  transaction.setSelection(TextSelection.create(transaction.doc, transaction.mapping.map(into)));
  dispatch?.(transaction.scrollIntoView());
  return true;
}

/**
 * ArrowDown on the last row of code with nothing after it in the Page, or ArrowUp on its first row
 * with nothing before it: a new paragraph there takes the cursor, so the arrow keys always leave
 * the code. The paragraph isn't saved until it has text. A long line wraps, so with `view` the
 * rows are the ones on screen; without it, each line is a row.
 */
export function leaveCode(
  state: EditorState,
  dispatch: Dispatch,
  way: "up" | "down",
  view?: EditorView,
): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !isCode($from.parent)) return false;
  const code = $from.parent.textContent;
  const lastLine = !code.slice($from.parentOffset).includes("\n");
  const firstLine = !code.slice(0, $from.parentOffset).includes("\n");
  if (way === "down" ? !lastLine : !firstLine) return false;
  if (view !== undefined && !view.endOfTextblock(way, state)) return false;
  const edge = way === "down" ? $from.after() : $from.before();
  if (Selection.findFrom(state.doc.resolve(edge), way === "down" ? 1 : -1, true) !== null) {
    return false;
  }
  const transaction = state.tr.insert(edge, state.schema.nodes.paragraph!.create());
  transaction.setSelection(TextSelection.create(transaction.doc, edge + 1));
  dispatch?.(transaction.scrollIntoView());
  return true;
}

/** What Tab puts in code, and Shift+Tab takes from the start of a line. */
const CODE_INDENT = "  ";

/**
 * Where each line of `code` that the offsets `from` to `to` touch starts. A line that the range
 * only reaches the start of isn't touched, unless the range is empty.
 */
function linesTouched(code: string, from: number, to: number): number[] {
  // At offset 0, a search from -1 would still look at the first character.
  const starts = [from === 0 ? 0 : code.lastIndexOf("\n", from - 1) + 1];
  for (let end = code.indexOf("\n", from); end !== -1 && end + 1 < to;) {
    starts.push(end + 1);
    end = code.indexOf("\n", end + 1);
  }
  return starts;
}

/**
 * Tab and Shift+Tab in code. With a selection that holds a line ending, Tab indents each line it
 * touches and Shift+Tab takes up to one indent from the start of each, and the same text stays
 * selected. Otherwise Tab puts an indent in place of the selection, and Shift+Tab takes up to one
 * from the start of the cursor's line. True in code, so the focus stays in the Page; false elsewhere.
 */
export function indentCode(state: EditorState, dispatch: Dispatch, way: "in" | "out"): boolean {
  const { $from, $to } = state.selection;
  if (!isCode($from.parent) || !$from.sameParent($to)) return false;
  const code = $from.parent.textContent;
  const lines = linesTouched(code, $from.parentOffset, $to.parentOffset);
  const transaction = state.tr;
  // Within one line, Tab types its indent over the selection; a selection with a line ending in it
  // indents its lines, also when it ends at the start of the next one.
  const oneLine = !code.slice($from.parentOffset, $to.parentOffset).includes("\n");
  if (way === "in" && oneLine) {
    transaction.insertText(CODE_INDENT);
  } else {
    // From the last line up, so each line's offset still holds; the selection moves with the text.
    for (const lineStart of lines.reverse()) {
      const at = $from.start() + lineStart;
      if (way === "in") {
        transaction.insertText(CODE_INDENT, at);
      } else {
        const indent = /^(\t| {1,2})/u.exec(code.slice(lineStart))?.[0] ?? "";
        if (indent !== "") transaction.delete(at, at + indent.length);
      }
    }
  }
  if (transaction.docChanged) dispatch?.(transaction.scrollIntoView());
  return true;
}

/**
 * Backspace in an empty paragraph right below a list, inside a list item: the paragraph goes and
 * the cursor ends the list, as at the top level, where the list below then joins it. The editor
 * kit would make the paragraph an empty item of the list above instead.
 */
export function removeEmptyBelowList(state: EditorState, dispatch: Dispatch): boolean {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size > 0) {
    return false;
  }
  const depth = $from.depth;
  const holder = $from.node(depth - 1);
  if (!isListItemNode(holder)) return false;
  for (let above = 1; above < depth; above++) {
    if (closed($from.node(above))) return false;
  }
  const index = $from.index(depth - 1);
  const before = index > 0 ? holder.child(index - 1) : null;
  if (before === null || !LIST_TYPES.includes(before.type.name)) return false;
  const start = $from.before(depth);
  const transaction = state.tr.delete(start, $from.after(depth));
  transaction.setSelection(Selection.near(transaction.doc.resolve(start), -1));
  dispatch?.(transaction.scrollIntoView());
  return true;
}

/**
 * Typing `text` over `from` to `to`: nothing over a block selected as a whole, and the whole of
 * each locked block the range partly covers. False when typing goes as the editor kit types.
 */
export function typeText(
  state: EditorState,
  dispatch: Dispatch,
  from: number,
  to: number,
  text: string,
): boolean {
  if (blockSelected(state)) return true;
  const widened = widenedOverLocked(state.doc, from, to);
  if (widened.from === from && widened.to === to) return false;
  dispatch?.(state.tr.insertText(text, widened.from, widened.to));
  return true;
}

/**
 * `typed`, the change the editor read from the page after the browser typed `text` over `from` to
 * `to`, with the cursor after the letters when they went in at the editor's own cursor. A letter
 * typed a few milliseconds after Enter moved the cursor into a new block can be read while the
 * browser's selection still says the cursor is before it, and the next letters would go in front
 * of it. Null when `typed` needs no change.
 */
export function typedAtCursor(
  state: EditorState,
  from: number,
  to: number,
  text: string,
  typed: Transaction,
): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.from !== from || selection.to !== to) {
    return null;
  }
  if (!typed.selection.empty || typed.selection.from !== from) return null;
  return typed.setSelection(TextSelection.create(typed.doc, from + text.length));
}

/**
 * Backspace in the empty line of a callout's or a named block's body, with nothing else in the body,
 * takes the line away, and the cursor goes to the end of the text above: the callout's title, or the
 * block above. It shows its first line alone again, as before the line was there; the save sends
 * nothing for an empty line no one typed in.
 */
export function removeEmptyCalloutLine(state: EditorState, dispatch: Dispatch): boolean {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || $from.depth < 1 || $from.parent.type.name !== "paragraph") return false;
  if ($from.parent.content.size > 0) return false;
  const callout = $from.node($from.depth - 1);
  const titled = callout.firstChild?.type.name === "calloutTitle";
  if (!FENCED.has(callout.type.name) || callout.childCount !== (titled ? 2 : 1)) return false;
  // With no text above to take the cursor, the line stays: the whole Page would be selected, and
  // the next letter would replace the callout.
  const lineStart = $from.before();
  if (!Selection.findFrom(state.doc.resolve(lineStart), -1, true)) return false;
  if (dispatch) {
    const tr = state.tr.delete(lineStart, $from.after());
    tr.setSelection(Selection.findFrom(tr.doc.resolve(lineStart), -1, true)!);
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Backspace at the start of a callout's first line, its title or the first block of a body with
 * none, turns the callout into its blocks (`turnIntoBlocks`), as one undo step.
 */
export function calloutToBlocks(view: EditorView): boolean {
  const { state } = view;
  if (!atCalloutStart(state)) return false;
  const { $from } = state.selection;
  if ($from.node(-1).type.name !== "callout") return false;
  view.dispatch(turnIntoBlocks(state, $from.before(-1)));
  // Typing straight after is a step of its own.
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/**
 * Backspace at the start of a named block's body does nothing: the editor kit would select the
 * block above, and a second Backspace would remove it. A callout's first line turns it into its
 * blocks first (`calloutToBlocks`).
 */
export function atCalloutStart(state: EditorState): boolean {
  const { selection } = state;
  if (!selection.empty || selection.$from.parentOffset > 0) return false;
  const { $from } = selection;
  const depth = $from.depth - 1;
  return depth >= 0 && FENCED.has($from.node(depth).type.name) && $from.index(depth) === 0;
}

/** The list item the cursor is in, the innermost; null outside a list, or in a table inside one. */
function itemAround(state: EditorState): ProseMirrorNode | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "listItem" || node.type.name === "taskItem") return node;
    if (node.type.name === "table" || closed(node)) return null;
  }
  return null;
}

/**
 * Tab and Shift+Tab in a list: indent the item under the one above, or outdent it a level, out of
 * the list at the top. True in a list even where the item can't move, so the focus stays in the
 * Page; false outside one, where Tab moves the focus.
 */
export function indentItem(state: EditorState, dispatch: Dispatch, way: "in" | "out"): boolean {
  const item = itemAround(state);
  if (item === null) return false;
  (way === "in" ? sinkListItem : liftListItem)(item.type)(state, dispatch);
  return true;
}

/**
 * Enter in a table's cell: the cursor goes to the end of the cell below, and in the last row to a
 * new row added below, in the same column, each new cell aligned as the one above it. A cell is
 * never split, and the text stays as it is, also when some of it is selected. In cells selected as
 * cells, or a table Core can't save, Enter does nothing. False outside a table.
 */
export function enterInCell(state: EditorState, dispatch: Dispatch): boolean {
  const { $from } = state.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.name !== "table") depth--;
  if (depth === 0) return false;
  const table = $from.node(depth);
  if (isSentAsRead(table) || state.selection instanceof CellSelection) return true;
  if ($from.depth < depth + 2) return true;
  const tableStart = $from.start(depth);
  const map = TableMap.get(table);
  const cell = map.findCell($from.before(depth + 2) - tableStart);
  if (cell.bottom < map.height) {
    const below = tableStart + map.map[cell.bottom * map.width + cell.left]!;
    const end = below + state.doc.nodeAt(below)!.nodeSize - 2;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, end)).scrollIntoView());
    return true;
  }
  const rowEnd = $from.after(depth + 1);
  const above = $from.node(depth + 1);
  if (dispatch === undefined) return true;
  return addRowAfter(state, (transaction) => {
    // The new row starts where the cursor's row ended.
    const row = transaction.doc.nodeAt(rowEnd);
    if (row === null) return;
    let target = rowEnd + 1;
    row.forEach((added, offset, index) => {
      const align: unknown = index < above.childCount ? above.child(index).attrs.align : null;
      if (align !== added.attrs.align) {
        transaction.setNodeAttribute(rowEnd + 1 + offset, "align", align);
      }
      if (index === cell.left) target = rowEnd + 1 + offset;
    });
    transaction.setSelection(TextSelection.create(transaction.doc, target + 2));
    dispatch(transaction.scrollIntoView());
  });
}

/** The editor kit's formatting and block keys, always off: the Page's own are `page-keys.ts`. */
const KIT_KEYS = [
  "Mod-b",
  "Mod-B",
  "Mod-i",
  "Mod-I",
  "Mod-u",
  "Mod-U",
  "Mod-e",
  "Mod-E",
  "Mod-Shift-s",
  "Mod-Shift-S",
  "Mod-Shift-x",
  "Mod-Shift-X",
  "Mod-Shift-b",
  "Mod-Shift-B",
  "Mod-Shift-7",
  "Mod-Shift-8",
  "Mod-Shift-9",
  "Mod-Alt-0",
  "Mod-Alt-1",
  "Mod-Alt-2",
  "Mod-Alt-3",
  "Mod-Alt-4",
  "Mod-Alt-5",
  "Mod-Alt-6",
  "Mod-Alt-c",
  "Mod-Alt-C",
];

/** A cursor: which of the document's texts it's in, and how far it is from that text's end. */
type CursorInText = { index: number; fromEnd: number };

/** Text as one line: each run of line breaks, with the spaces around it, becomes one space. */
const oneLine = (text: string) => text.replace(/[^\S\r\n]*[\r\n]+\s*/gu, " ");

/** Whether the selection is in a callout's title. */
export function inTitle(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  return $from.sameParent($to) && $from.parent.type.name === "calloutTitle";
}

/** Whether the selection is where text is one line: a table's cell, or a callout's title. */
export const inOneLine = (state: EditorState) => inCell(state) || inTitle(state);

/** Whether the selection is in a table's cell, or is cells selected by a drag. */
export function inCell(state: EditorState): boolean {
  if (state.selection instanceof CellSelection) return true;
  const { $from, $to } = state.selection;
  const role = (depth: number) => $from.node(depth).type.spec.tableRole;
  return (
    $from.depth > 1 &&
    $from.sameParent($to) &&
    (role($from.depth - 1) === "cell" || role($from.depth - 1) === "header_cell")
  );
}

/**
 * Pasted cells, as a spreadsheet's range, put in the cells from the cursor's on, replacing what
 * they held, as one undo step. Cells past the table's edge make it grow: new columns, with an
 * empty header, and new rows, their other cells empty. The cursor goes to the end of the last
 * pasted cell. False outside a table Core can save.
 */
function fillCells(state: EditorState, dispatch: Dispatch, cells: Fragment[][]): boolean {
  const found = around(state, state.selection.from);
  if (found === null) return false;
  const { schema } = state;
  const table = state.doc.nodeAt(found.table)!;
  const columns = table.child(0).childCount;
  const width = Math.max(columns, found.column + Math.max(...cells.map((row) => row.length)));
  const height = Math.max(table.childCount, found.row + cells.length);
  const rows: ProseMirrorNode[] = [];
  for (let row = 0; row < height; row++) {
    const shown = row < table.childCount ? table.child(row) : null;
    const type = row === 0 ? schema.nodes.tableHeader! : schema.nodes.tableCell!;
    const filled: ProseMirrorNode[] = [];
    for (let column = 0; column < width; column++) {
      const had = shown !== null && column < shown.childCount ? shown.child(column) : null;
      // A new row's cell is aligned as its column; a new column's cells have no alignment.
      const above = column < columns ? table.child(table.childCount - 1).maybeChild(column) : null;
      const attrs = had?.attrs ?? { align: above?.attrs.align ?? null };
      const pasted = cells[row - found.row]?.[column - found.column];
      filled.push(
        pasted === undefined
          ? (had ?? type.createAndFill(attrs)!)
          : (had?.type ?? type).create(attrs, schema.nodes.paragraph!.create(null, pasted)),
      );
    }
    rows.push(schema.nodes.tableRow!.create(shown?.attrs ?? null, filled));
  }
  if (dispatch === undefined) return true;
  const transaction = closeHistory(state.tr).replaceWith(
    found.table,
    found.table + table.nodeSize,
    table.type.create(table.attrs, rows),
  );
  const last = cells.at(-1)!;
  cursorIn(transaction, found.table, found.row + cells.length - 1, found.column + last.length - 1);
  dispatch(transaction.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
  return true;
}

/**
 * A paste into a cell or a callout's title. Cells, as a spreadsheet's range, fill the table from
 * the cursor's cell; anything else is one line of text, as each is one line in the file, each
 * block's text kept, a space between them. False elsewhere.
 */
export function pasteInLine(state: EditorState, dispatch: Dispatch, slice: Slice): boolean {
  if (!inOneLine(state)) return false;
  const cells = inCell(state) ? pastedCells(slice, state.schema) : null;
  if (cells !== null && fillCells(state, dispatch, cells)) return true;
  const text = oneLine(slice.content.textBetween(0, slice.content.size, "\n", "\n"));
  if (text === "") return true;
  const line = new Slice(Fragment.from(state.schema.text(text)), 0, 0);
  const pasting = state.tr.replaceSelection(line).scrollIntoView();
  dispatch?.(pasting.setMeta("paste", true).setMeta("uiEvent", "paste"));
  return true;
}

/** A place in the text of the cell `$place` is in, at the nearer end between its blocks; else null. */
function cellTextAt($place: ResolvedPos): number | null {
  const isCell = (depth: number) => {
    const role = $place.node(depth).type.spec.tableRole;
    return role === "cell" || role === "header_cell";
  };
  if ($place.depth > 1 && $place.parent.isTextblock && isCell($place.depth - 1)) return $place.pos;
  if ($place.depth < 1 || !isCell($place.depth)) return null;
  return $place.index() === 0 ? $place.start() + 1 : $place.end() - 1;
}

/** Whether `$place` is in a table outside its cells: between its rows, or a row's cells. */
function betweenCells($place: ResolvedPos): boolean {
  const role = $place.parent.type.spec.tableRole;
  return role === "table" || role === "row";
}

/**
 * The inline nodes of `slice` when it's text within one block, its line breaks each a space;
 * null when it holds blocks.
 */
function inlineOf(slice: Slice): Fragment | null {
  let { content, openStart, openEnd } = slice;
  for (let only = content.firstChild; ; only = content.firstChild) {
    if (content.childCount !== 1 || !only || only.isInline || openStart < 1 || openEnd < 1) break;
    content = only.content;
    openStart--;
    openEnd--;
  }
  let inline = content.size > 0;
  content.forEach((node) => (inline &&= node.isInline));
  if (!inline) return null;
  // Lines of code are one text with line breaks in it: they become one line, as for a paste.
  const nodes: ProseMirrorNode[] = [];
  content.forEach((node) =>
    nodes.push(
      node.isText && /[\r\n]/u.test(node.text ?? "")
        ? node.type.schema.text(oneLine(node.text ?? ""), node.marks)
        : node,
    ),
  );
  return Fragment.fromArray(nodes);
}

/**
 * Text dragged within the Page, dropped at `at` in a cell's text, as one line: text from within
 * one block keeps its marks; blocks or cells arrive as their text, a space between them, as for
 * a paste. With `moved`, what's dragged leaves its place; dropped onto itself, nothing changes.
 */
function dropInCell(view: EditorView, slice: Slice, moved: boolean, at: number): void {
  const { state } = view;
  // A block dragged by itself is the kit's own selection of it, kept with the drag.
  const node: unknown = view.dragging ? Reflect.get(view.dragging, "node") : undefined;
  const source = node instanceof NodeSelection ? node : state.selection;
  if (moved && at >= source.from && at <= source.to) return;
  const $at = state.doc.resolve(at);
  const inline = inlineOf(slice);
  let content = inline;
  if (content === null || !$at.parent.canReplace($at.index(), $at.index(), content)) {
    const text = oneLine(slice.content.textBetween(0, slice.content.size, "\n", "\n")).trim();
    if (text === "") return;
    content = Fragment.from(state.schema.text(text));
  }
  const transaction = state.tr;
  if (moved) source.replace(transaction);
  const pos = transaction.mapping.map(at);
  transaction.insert(pos, content);
  transaction.setSelection(TextSelection.create(transaction.doc, pos, pos + content.size));
  view.focus();
  view.dispatch(transaction.setMeta("uiEvent", "drop"));
}

/**
 * Where the cursor is in `state`, kept as the place of its text among the document's and its
 * distance from that text's end. Joining two lists, or showing a to-do's box as text, keeps every
 * text and changes only its start, so the cursor stays after the same letters. Null for a
 * selection that isn't a cursor in text.
 */
function cursorInText(state: EditorState): CursorInText | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const head = selection.head;
  let index = 0;
  let found: CursorInText | null = null;
  state.doc.descendants((node, position) => {
    if (found !== null) return false;
    if (!node.isTextblock) return true;
    const end = position + node.nodeSize - 1;
    if (head > position && head <= end) found = { index, fromEnd: end - head };
    index++;
    return false;
  });
  return found;
}

/** Puts the cursor back in `transaction`'s document at `cursor`. */
function putCursor(transaction: Transaction, cursor: CursorInText) {
  let index = 0;
  let head: number | null = null;
  transaction.doc.descendants((node, position) => {
    if (head !== null) return false;
    if (!node.isTextblock) return true;
    if (index === cursor.index) {
      head = Math.max(position + 1, position + node.nodeSize - 1 - cursor.fromEnd);
    }
    index++;
    return false;
  });
  if (head !== null) transaction.setSelection(TextSelection.create(transaction.doc, head));
}

export const PageTyping = Extension.create({
  name: "nidoPageTyping",
  // Before the kit's own keys, so its formatting keys never run.
  priority: 1000,

  addKeyboardShortcuts() {
    const doNothing = () => true;
    return {
      ...Object.fromEntries(KIT_KEYS.map((key) => [key, doNothing])),
      Backspace: ({ editor }) => {
        const { state, dispatch } = editor.view;
        return (
          deleteWidened(state, dispatch) ||
          removeEmptyCalloutLine(state, dispatch) ||
          calloutToBlocks(editor.view) ||
          atCalloutStart(state) ||
          selectBeside(state, dispatch, "before") ||
          besideCode(state, dispatch, "before") ||
          removeEmptyBelowList(state, dispatch)
        );
      },
      Delete: ({ editor }) => {
        const { state, dispatch } = editor.view;
        return (
          deleteWidened(state, dispatch) ||
          selectBeside(state, dispatch, "after") ||
          besideCode(state, dispatch, "after")
        );
      },
      ArrowDown: ({ editor }) =>
        leaveCode(editor.view.state, editor.view.dispatch, "down", editor.view),
      ArrowUp: ({ editor }) =>
        leaveCode(editor.view.state, editor.view.dispatch, "up", editor.view),
      // In code, Enter and Shift+Enter start a new line of the code; in a table, Enter goes down.
      Enter: ({ editor }) =>
        newlineInCode(editor.view.state, editor.view.dispatch) ||
        enterInCell(editor.view.state, editor.view.dispatch),
      // A callout's title is one line: no line break goes in it.
      "Shift-Enter": ({ editor }) =>
        newlineInCode(editor.view.state, editor.view.dispatch) || inTitle(editor.view.state),
      "Mod-Enter": ({ editor }) => inTitle(editor.view.state),
      Tab: ({ editor }) => {
        const { state, dispatch } = editor.view;
        return (
          tabInLastCell(state, dispatch) ||
          indentCode(state, dispatch, "in") ||
          indentItem(state, dispatch, "in")
        );
      },
      "Shift-Tab": ({ editor }) => {
        const { state, dispatch } = editor.view;
        return indentCode(state, dispatch, "out") || indentItem(state, dispatch, "out");
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("nidoPageTyping"),
        filterTransaction: (transaction) =>
          !transaction.docChanged ||
          transaction.getMeta(FROM_CORE) === true ||
          transaction.getMeta(WHOLE_BLOCKS) === true ||
          allowedSteps(transaction),
        // In the same undo step as the change that made them touch.
        appendTransaction: (transactions, before, after) => {
          const typed = transactions.some(
            (transaction) => transaction.docChanged && transaction.getMeta(FROM_CORE) !== true,
          );
          const from = typed ? before.doc.content.findDiffStart(after.doc.content) : null;
          if (from === null) return null;
          const end = before.doc.content.findDiffEnd(after.doc.content);
          const joining = after.tr;
          const to = Math.max(from, end?.b ?? from);
          joinTouchingLists(joining, from, to);
          boxedListsAsTasks(joining, joining.mapping.map(from, -1), joining.mapping.map(to));
          if (!joining.docChanged) return null;
          // Read from `after`, which the joins leave as it was: only when something joined.
          const cursor = cursorInText(after);
          if (cursor !== null) putCursor(joining, cursor);
          return joining;
        },
        props: {
          handleTextInput: (view, from, to, text, typed) => {
            if (typeText(view.state, view.dispatch, from, to, text)) return true;
            // While a character is composed, the input method owns the selection.
            if (view.composing) return false;
            const fixed = typedAtCursor(view.state, from, to, text, typed());
            if (fixed === null) return false;
            view.dispatch(fixed);
            return true;
          },
          clipboardParser: pasteParser(this.editor.schema),
          clipboardTextParser: (text, $context, plain) => markdownSlice(text, $context, plain),
          handlePaste: (view, _event, slice) => {
            if (blockSelected(view.state)) return true;
            if (pasteInLine(view.state, view.dispatch, slice)) return true;
            deleteWidened(view.state, view.dispatch);
            const into = view.state.selection.$from.parent.type.name;
            const kept = pastable(slice, view.state.schema, into === "heading");
            if (kept.size === 0) return true;
            const pasting = view.state.tr.replaceSelection(kept);
            if (kept.content.lastChild?.type.name === "table") {
              // The cursor goes to the end of the table's last cell, not the block after it.
              let end: number | null = null;
              pasting.steps
                .at(-1)
                ?.getMap()
                .forEach((_from, _to, start, to) =>
                  pasting.doc.nodesBetween(start, to, (node, pos) => {
                    if (node.type.name === "table") end = pos + node.nodeSize;
                    return node.type.name !== "table";
                  }),
                );
              const last =
                end === null ? null : Selection.findFrom(pasting.doc.resolve(end), -1, true);
              if (last !== null) pasting.setSelection(last);
            }
            view.dispatch(
              pasting.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"),
            );
            return true;
          },
          handleDrop: (view, event, slice, moved) => {
            const place = view.posAtCoords({ left: event.clientX, top: event.clientY });
            const $place = place ? view.state.doc.resolve(place.pos) : null;
            const inText = $place ? cellTextAt($place) : null;
            // Between a table's rows or cells, anything dropped would add a cell or a row.
            if ($place && inText === null && betweenCells($place)) return true;
            // Text dragged within the Page moves as the kit moves it, but into a cell only as one
            // line: the kit would put a block or a cell there, which splits the table.
            if (view.dragging) {
              if (inText === null) return false;
              dropInCell(view, slice, moved, inText);
              return true;
            }
            // From outside, it's plain text; a cell is one line in the file, as for a paste.
            const text = event.dataTransfer?.getData("text/plain") ?? "";
            if (text === "" || !place) return true;
            const line = inText === null ? text : oneLine(text);
            view.dispatch(view.state.tr.insertText(line, inText ?? place.pos));
            return true;
          },
        },
      }),
    ];
  },
});
