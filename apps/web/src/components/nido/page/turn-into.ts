import { closeHistory } from "@tiptap/pm/history";
import type { Attrs, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ChainedCommands, Editor } from "@tiptap/react";
import { inPair, WHOLE_BLOCKS, type Blocks } from "./block-actions";
import { turnIntoBlocks, turnIntoCallout } from "./callout-kinds";
import { itemsWithId } from "./list-joins";
import { hasId, keepKeys, setBlocks } from "./page-keys";
import { HEADING_ROWS, SLASH_ROWS, type SlashBlockRow } from "./slash-menu-items";
import { isList, isListItem, itemRowId } from "./tiptap-to-page-blocks";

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
    default:
      return null;
  }
}

/** Types that need no text in a quote's first block: each keeps every block in the quote as is. */
const KEEPS_BLOCKS = new Set(["text", "quote", "callout", "divider"]);

/**
 * Check whether `block` can become the type in `row`. A quote's first block takes the new type, so
 * it must be text or a heading. A quote that holds only a list can become another kind of list.
 */
export function canTurnInto(block: ProseMirrorNode, row: SlashBlockRow): boolean {
  const first = block.firstChild;
  if (block.type.name !== "blockquote" || first === null) return true;
  if (isWords(first) || KEEPS_BLOCKS.has(row.id)) return true;
  return row.look === "list" && isList(first) && block.childCount === 1;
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
 * Change the text, heading, code, or quote at `from` to a list of type `id`, in its place. A quote's
 * first block becomes the item, with the others nested under it. If the quote holds only a list, use
 * that list's items. The list takes the key and ID of the block, or of a quote's first block if that
 * has an ID, since a list's first item can't.
 */
function blockToList(state: EditorState, from: number, id: string): Transaction {
  const { nodes } = state.schema;
  const block = state.doc.nodeAt(from);
  const listName = LIST_NODES[id];
  const [first, ...rest] = block?.isTextblock ? [block] : (block?.children ?? []);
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
 * Select the same text in `transaction` as in `state`, or put the cursor in the first of `blocks`
 * if the selection was elsewhere. Changing a block's type keeps every text block, in order.
 */
function selectSame(transaction: Transaction, state: EditorState, { from, to }: Blocks): void {
  const { selection } = state;
  const inside = selection instanceof TextSelection && selection.from >= from && selection.to <= to;
  const [old, now] = [textStarts(state.doc), textStarts(transaction.doc)];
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
  const [anchor, head] = inside ? [selection.anchor, selection.head] : [first, first];
  transaction.setSelection(TextSelection.create(transaction.doc, place(anchor), place(head)));
}

/** Add a divider under the block, or in place of an empty paragraph. */
function addDivider(editor: Editor, { from, to }: Blocks): void {
  const block = editor.state.doc.nodeAt(from);
  if (block === null) return;
  const chain = editor.chain().command(({ tr }) => {
    closeHistory(tr);
    return true;
  });
  if (block.type.name === "paragraph" && block.content.size === 0) {
    chain
      .setTextSelection(from + 1)
      .setHorizontalRule()
      .run();
    return;
  }
  // A list holds only items, so an item's divider goes inside it, at its end.
  const place = isListItem(block) ? to - 1 : to;
  chain.insertContentAt(place, { type: "horizontalRule" }, { updateSelection: false }).run();
}

/**
 * Change the block to the type selected in `row` in one undo step. Keep the selection in the same
 * text when possible. Only a quote's first block changes type. Callout wraps the entire list.
 * Divider inserts a rule or replaces an empty paragraph. Return false if the type is unchanged or
 * unavailable.
 */
export function turnInto(editor: Editor, blocks: Blocks, row: SlashBlockRow): boolean {
  const { state, view } = editor;
  const { from, to } = blocks;
  const block = state.doc.nodeAt(from);
  const current = blockTypeOf(state, blocks);
  if (block === null || current === null || current.id === row.id) return false;
  if (inPair(state, blocks) || !canTurnInto(block, row)) return false;
  const quote = current.id === "quote";
  const item = isListItem(block);

  if (row.id === "divider") addDivider(editor, blocks);
  else if (row.id === "callout") {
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
    // Some types are complete once the block is rebuilt: `turnItem` makes lists and quotes, and
    // text needs no change in a quote that starts with a table, a list, or code.
    const toList = !item && row.look === "list";
    const words = !quote || (block.firstChild !== null && isWords(block.firstChild));
    const made = toList || !words || (item && (row.look === "list" || row.look === "quote"));
    const chain = editor.chain().command(({ tr, state: now }) => {
      closeHistory(tr).setMeta(WHOLE_BLOCKS, true);
      if (item) turnItem(now, from, row.id);
      else if (toList) blockToList(now, from, row.id);
      else if (quote) turnIntoBlocks(now, from);
      if (made) return true;
      // Select the text that changes: the block's own, or a quote's first line.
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
