import { closeHistory } from "@tiptap/pm/history";
import type { Attrs, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ChainedCommands, Editor } from "@tiptap/react";
import { inPair, WHOLE_BLOCKS, type Blocks } from "./block-actions";
import {
  calloutLines,
  linesOutside,
  turnIntoBlocks,
  turnIntoCallout,
  turnIntoQuote,
} from "./callout-kinds";
import { itemsWithId } from "./list-joins";
import type { WrittenAs } from "./page-edits";
import { hasId, keepKeys, runPageKey, setBlocks } from "./page-keys";
import { HEADING_ROWS, SLASH_ROWS, type SlashBlockRow } from "./slash-menu-items";
import { isList, isListItem, itemRowId, rowAround } from "./tiptap-to-page-blocks";

const ROWS = new Map(
  [...SLASH_ROWS.flat(), ...HEADING_ROWS].flatMap((row): [string, SlashBlockRow][] =>
    "command" in row ? [[row.id, row]] : [],
  ),
);

/** The type of a single block, or null for several blocks or a block that can't change type here. */
export function blockTypeOf({ doc }: EditorState, { from, to }: Blocks): SlashBlockRow | null {
  const node = doc.nodeAt(from);
  if (node === null || from + node.nodeSize !== to) return null;
  if (isListItem(node)) return ROWS.get(itemRowId(doc.resolve(from).parent, node)) ?? null;
  switch (node.type.name) {
    case "paragraph":
      return ROWS.get("text") ?? null;
    case "heading":
      return ROWS.get(`heading${Number(node.attrs.level)}`) ?? null;
    case "blockquote":
      return ROWS.get("quote") ?? null;
    case "nidoCode":
      return ROWS.get("codeBlock") ?? null;
    case "callout":
      return ROWS.get("callout") ?? null;
    default:
      return null;
  }
}

/** The block type the cursor is in: its own type, or the nearest list or quote around it. */
export function typeAtCursor(state: EditorState): SlashBlockRow | null {
  const { $from } = state.selection;
  const block = $from.parent;
  if (!block.isTextblock) return null;
  if (block.type.name === "heading") return HEADING_ROWS[Number(block.attrs.level) - 1] ?? null;
  if (block.type.spec.code === true) return ROWS.get("codeBlock") ?? null;
  const around = rowAround($from);
  if (around !== null) return ROWS.get(around) ?? null;
  return block.type.name === "paragraph" ? (ROWS.get("text") ?? null) : null;
}

/**
 * Return the first block's type when several blocks are selected.
 * Return null for a single block or a selection starting in a table or callout title.
 * A table cell or callout title can't change type on its own.
 */
export function selectedType(state: EditorState, { from, to }: Blocks): SlashBlockRow | null {
  const { $from } = state.selection;
  const first = state.doc.nodeAt(from);
  if (first === null || from + first.nodeSize === to) return null;
  if ($from.parent.type.name === "calloutTitle") return null;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === "table") return null;
  }
  return typeAtCursor(state);
}

/** The callout that `blocks` are in, or null. */
export function calloutAround({ doc }: EditorState, { from }: Blocks): Blocks | null {
  const $from = doc.resolve(from);
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name !== "callout") continue;
    return { from: $from.before(depth), to: $from.after(depth) };
  }
  return null;
}

const isCallout = ({ type }: ProseMirrorNode) => type.name === "callout";

/**
 * Return the blocks inside a quote or callout, including any callout title as the first paragraph.
 * Return null for other blocks.
 */
function linesIn(block: ProseMirrorNode): readonly ProseMirrorNode[] | null {
  if (isCallout(block)) return linesOutside(block);
  return block.type.name === "blockquote" ? block.children : null;
}

/** These types preserve the contents of a quote or callout even when the first block isn't text. */
const KEEPS_BLOCKS = new Set(["text", "quote", "callout"]);

/**
 * Most conversions change the first paragraph or heading. Text, Quote and Callout keep the blocks
 * intact. A quote or callout containing only a list can change list types. Code block accepts the
 * entire callout regardless of its first block.
 */
export function canTurnInto(block: ProseMirrorNode, row: SlashBlockRow): boolean {
  const lines = linesIn(block);
  const first = lines?.[0];
  if (!lines || !first || isWords(first) || KEEPS_BLOCKS.has(row.id)) return true;
  if (row.id === "codeBlock") return isCallout(block);
  return row.look === "list" && isList(first) && lines.length === 1;
}

const isWords = ({ type }: ProseMirrorNode) => type.name === "paragraph" || type.name === "heading";

/** Change the type of the selected blocks, as the block keys do. Lists are built in place instead. */
const CHANGES: Record<string, (chain: ChainedCommands) => ChainedCommands> = {
  quote: (chain) => chain.toggleBlockquote(),
  text: (chain) => chain.command(setBlocks("paragraph")),
  codeBlock: (chain) => chain.command(setBlocks("nidoCode")),
};

/** The list for each menu choice. One bulleted list holds both bullets and to-dos. */
const LIST_NODES: Record<string, string> = {
  bulletedList: "bulletList",
  numberedList: "orderedList",
  toDo: "bulletList",
};

/**
 * Change the item at `from` to type `id`. The first remaining part of the list keeps its key and
 * ID. Nested blocks stay inside a list item or quote. Otherwise they follow the converted text.
 * Adding or removing a checkbox keeps the item in its bulleted or numbered list.
 */
function turnItem(state: EditorState, from: number, id: string): Transaction {
  const { nodes } = state.schema;
  const $item = state.doc.resolve(from);
  const list = $item.parent;
  const item = list.child($item.index());
  const listName = LIST_NODES[id];
  const checked = id === "toDo" ? (item.attrs.checked ?? false) : null;
  if (id === "toDo" || list.type.name === listName)
    return state.tr.setNodeAttribute(from, "checked", checked);
  const before = list.children.slice(0, $item.index());
  const after = list.children.slice($item.index() + 1);
  // A list can't keep its ID above an item with one, so the item taken from its start has it.
  const gives = before.length === 0 && hasId(list.attrs.blockId) && hasId(after[0]?.attrs.blockId);
  const takes = gives || before.length + after.length === 0;
  const { key, blockId } = takes ? list.attrs : item.attrs;
  const [first, ...rest] = item.children;

  let start = $item.before();
  let end = $item.after();
  let made: ProseMirrorNode[];
  if (listName !== undefined) {
    const turned = item.type.create({ ...item.attrs, checked }, item.children);
    const turnedList = nodes[listName]!.create(takes ? { key, blockId } : null, turned);
    const above = before.length === 0 ? state.doc.resolve(start).nodeBefore : null;
    const below = after.length === 0 ? state.doc.resolve(end).nodeAfter : null;
    const joined = joinedWith(turnedList, above, below);
    start -= joined.above;
    end += joined.below;
    made = [joined.list];
  } else if (id === "quote") {
    const line = nodes.paragraph!.create(null, first?.content);
    made = [nodes.blockquote!.create({ key, blockId }, [line, ...rest])];
  } else {
    made = [nodes.paragraph!.create({ key, blockId }, first?.content), ...rest];
  }

  if (before.length > 0) made.unshift(list.type.create(list.attrs, before));
  if (after.length > 0) {
    const own = before.length > 0 ? { ...list.attrs, start: 1 } : list.attrs;
    const cut = before.length > 0 || gives;
    made.push(list.type.create(cut ? { ...own, key: null, blockId: null } : own, after));
  }
  return state.tr.replaceWith(start, end, made);
}

/**
 * Merge `list` with adjacent lists of the same type. Return the merged list and the size of each
 * neighbor it replaces.
 *
 * The upper list keeps its ID. If there's no upper list, use the incoming list's ID if available,
 * then the lower list's. Each unused ID goes to the first item of its original list unless that item
 * already has an ID.
 */
function joinedWith(
  list: ProseMirrorNode,
  above: ProseMirrorNode | null,
  below: ProseMirrorNode | null,
) {
  const upper = above?.type === list.type ? above : null;
  const lower = below?.type === list.type ? below : null;
  const { key, blockId } = list.attrs;
  const [first, ...rest] = list.children;
  const takes = first?.attrs.key === null || (hasId(blockId) && !hasId(first?.attrs.blockId));
  const own =
    upper !== null && first !== undefined && takes
      ? [first.type.create({ ...first.attrs, key, blockId }, first.children), ...rest]
      : list.children;
  let attrs = (upper ?? lower ?? list).attrs;
  if (upper === null && lower !== null && hasId(blockId)) {
    attrs = { ...attrs, key, blockId };
  }
  const keepsId = lower === null || attrs.blockId === lower.attrs.blockId;
  const lowerItems = keepsId ? (lower?.children ?? []) : itemsWithId(lower);
  return {
    list: list.type.create(attrs, [...(upper?.children ?? []), ...own, ...lowerItems]),
    above: upper?.nodeSize ?? 0,
    below: lower?.nodeSize ?? 0,
  };
}

/**
 * Replace the block at `from` with a list of type `id`. For a quote or callout, nest the remaining
 * blocks under the first item. If the only block is a list, reuse its items. The new list takes the
 * outer block's key and ID unless the first line has its own ID. In that case, use the first line's
 * key and ID because the first item can't have a separate ID.
 */
function blockToList(state: EditorState, from: number, id: string): Transaction {
  const { nodes } = state.schema;
  const block = state.doc.nodeAt(from);
  const listName = LIST_NODES[id];
  const [first, ...rest] = block === null ? [] : (linesIn(block) ?? [block]);
  if (block === null || listName === undefined || first === undefined) return state.tr;
  const { key, blockId } = hasId(first.attrs.blockId) ? first.attrs : block.attrs;
  const attrs = { key, blockId };
  let list: ProseMirrorNode;
  if (isList(first)) {
    const same = first.type.name === listName ? first.attrs : null;
    const items = first.children.map((item) => {
      const checked = id === "toDo" ? (item.attrs.checked ?? false) : null;
      return item.type.create({ ...item.attrs, checked }, item.children);
    });
    list = nodes[listName]!.create({ ...same, ...attrs }, items);
  } else {
    const text = nodes.paragraph!.create(null, first.content);
    const own = first.attrs.key === key ? null : first.attrs.key;
    const checked = id === "toDo" ? false : null;
    const item = nodes.listItem!.create({ key: own, checked }, [text, ...rest]);
    list = nodes[listName]!.create(attrs, [item]);
  }
  const end = from + block.nodeSize;
  const { nodeBefore } = state.doc.resolve(from);
  const joined = joinedWith(list, nodeBefore, state.doc.resolve(end).nodeAfter);
  return state.tr.replaceWith(from - joined.above, end + joined.below, joined.list);
}

/** The start of each text block, in document order. */
function textStarts(doc: ProseMirrorNode): number[] {
  const starts: number[] = [];
  doc.descendants((node, position) => {
    if (node.isTextblock) starts.push(position + 1);
    return !node.isTextblock;
  });
  return starts;
}

/**
 * Keep the same text selected after conversion. Skip an empty callout title when matching text
 * blocks. If the selection was elsewhere, place the cursor in the first converted block.
 */
function selectSame(transaction: Transaction, state: EditorState, { from, to }: Blocks): void {
  const { selection } = state;
  const inside = selection instanceof TextSelection && selection.from >= from && selection.to <= to;
  const block = state.doc.nodeAt(from);
  const untitled = block !== null && isCallout(block) && block.firstChild?.content.size === 0;
  const title = untitled && block.childCount > 1 ? from + 2 : null;
  const old = textStarts(state.doc).filter((start) => start !== title);
  const now = textStarts(transaction.doc);
  // A quote with only a divider has no text.
  if (!old.some((start) => start > from && start < to)) {
    transaction.setSelection(Selection.near(transaction.doc.resolve(from)));
    return;
  }
  const place = (position: number) => {
    const index = old.findLastIndex((start) => start <= position);
    const start = now[index] ?? 0;
    const size = transaction.doc.resolve(start).parent.content.size;
    return start + Math.min(position - (old[index] ?? 0), size);
  };
  const first = old.find((start) => start > from) ?? from;
  const ends = inside ? [selection.anchor, selection.head] : [first, first];
  const [anchor, head] = ends.map((end) => Math.max(end, first));
  transaction.setSelection(TextSelection.create(transaction.doc, place(anchor!), place(head!)));
}

/**
 * Write the callout title and body as Markdown in one code block. If the callout moves or changes
 * while the Markdown writer loads, leave it alone.
 */
async function calloutToCode(editor: Editor, from: number, writtenAs: WrittenAs): Promise<void> {
  const callout = editor.state.doc.nodeAt(from);
  if (callout === null) return;
  const { blockCopies } = await import("./page-copy");
  if (editor.isDestroyed || editor.state.doc.nodeAt(from)?.eq(callout) !== true) return;
  const { doc, schema } = editor.state;
  const page = doc.type.create(null, calloutLines(callout));
  const { markdown } = blockCopies(page, { from: 0, to: page.content.size }, writtenAs);
  const { key, blockId } = callout.attrs;
  const words = markdown === "" ? null : schema.text(markdown);
  const code = schema.nodes.nidoCode!.create({ key, blockId }, words);
  const tr = closeHistory(editor.state.tr).setMeta(WHOLE_BLOCKS, true);
  tr.replaceWith(from, from + callout.nodeSize, code);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView());
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/**
 * Convert the block in one undo step and preserve the selection when possible. Code block takes the
 * whole callout as Markdown. Callout wraps the entire list. Return false if the type is unchanged or
 * unavailable. `writtenAs` supplies the original Markdown for unchanged blocks.
 */
export function turnInto(
  editor: Editor,
  blocks: Blocks,
  row: SlashBlockRow,
  writtenAs: WrittenAs = () => undefined,
): boolean {
  const { state, view } = editor;
  const { from, to } = blocks;
  const block = state.doc.nodeAt(from);
  const current = blockTypeOf(state, blocks);
  if (block === null || current === null || current.id === row.id) return false;
  if (inPair(state, blocks) || !canTurnInto(block, row)) return false;
  const quote = current.id === "quote";
  const item = isListItem(block);
  const lines = linesIn(block);

  if (isCallout(block) && row.id === "codeBlock") {
    void calloutToCode(editor, from, writtenAs);
    return true;
  }
  if (row.id === "callout") {
    const { selection } = state;
    const inside = selection.from >= from && selection.to <= to;
    const start = Selection.near(state.doc.resolve(from + 1), 1);
    const chosen = state.apply(state.tr.setSelection(inside ? selection : start));
    const $from = state.doc.resolve(from);
    // The quote itself, or the outermost list around the item, wherever the cursor is in them.
    let depth = quote ? $from.depth + 1 : item ? $from.depth : undefined;
    while (item && depth !== undefined && depth > 2 && isList($from.node(depth - 2))) depth -= 2;
    view.dispatch(turnIntoCallout(chosen, depth));
  } else {
    const change =
      CHANGES[row.id] ??
      ((chain: ChainedCommands) => chain.command(setBlocks("heading", { level: row.level })));
    // Skip the text command if rebuilding the block completes the conversion or the first block has
    // no text to convert.
    const toList = !item && row.look === "list";
    const toQuote = isCallout(block) && row.look === "quote";
    const words = lines?.[0] === undefined || isWords(lines[0]);
    const whole = toList || toQuote || !words;
    const made = whole || (item && (row.look === "list" || row.look === "quote"));
    const chain = editor.chain().command(({ tr, state: now }) => {
      closeHistory(tr).setMeta(WHOLE_BLOCKS, true);
      if (item) turnItem(now, from, row.id);
      else if (toList) blockToList(now, from, row.id);
      else if (toQuote) turnIntoQuote(now, from);
      else if (lines) turnIntoBlocks(now, from);
      if (made) return true;
      // Select the text that changes: the block's own, or the first line of a quote or a callout.
      const index = textStarts(state.doc).findIndex((start) => start > from);
      const start = textStarts(tr.doc)[index]!;
      tr.setSelection(TextSelection.create(tr.doc, start, tr.doc.resolve(start).end()));
      return true;
    });
    (made ? chain : change(chain))
      .command((props) => item || made || keepKeys(from, to)(props))
      .command(({ tr }) => {
        selectSame(tr, state, blocks);
        tr.scrollIntoView();
        return true;
      })
      .run();
  }
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/**
 * Turn the selected blocks into the type of `row`, as its key does. Only the first block becomes a
 * callout.
 */
export function turnSelectionInto(editor: Editor, row: SlashBlockRow): void {
  const { state, view } = editor;
  const { $from } = state.selection;
  if (row.id === "callout") view.dispatch(turnIntoCallout(state));
  else if (row.command !== null && rowAround($from) !== row.id) runPageKey(editor, row.command);
  view.dispatch(closeHistory(view.state.tr));
}
