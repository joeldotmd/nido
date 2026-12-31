import type { Attrs, NodeType, Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  AllSelection,
  Plugin,
  PluginKey,
  type Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { Extension, type ChainedCommands, type CommandProps, type Editor } from "@tiptap/react";
import { isCommandShortcut, type ShortcutCommand } from "../keyboard-shortcuts";
import { isMacPlatform } from "../use-show-hidden";
import { changeBlocks, duplicateBlocks, moveBlocks } from "./block-actions";
import { keepAsMarkdown } from "./inline-markdown";
import { itemsWithId } from "./list-joins";
import { isList, isListItem, keyOf } from "./tiptap-to-page-blocks";

/** Whether `node` can carry a block's key: the nodes a Page's blocks become. */
const holdsKey = (node: ProseMirrorNode) => "key" in node.attrs;

/** Whether `blockId` is a block's ID, so its ID line is in the file. */
export const hasId = (blockId: unknown) => typeof blockId === "string" && blockId !== "";

function setKey(tr: Transaction, position: number, key: string | null, blockId: unknown) {
  tr.setNodeAttribute(position, "key", key).setNodeAttribute(position, "blockId", blockId);
}

/**
 * Gives the blocks a block key made the keys and IDs of the blocks they were made from, so a save
 * sends each as the same block and its ID line stays in the file. `from` and `to` are the
 * selection before the key. A key no block holds any more, as when a list goes, goes to the block
 * that has its text now, innermost first: the key changes no block's text, so the selection's
 * text blocks after it are the ones before it, in the same order. Where two lost keys reach the
 * same block, one with an ID wins over one given there without, so the ID line stays. A list made of
 * paragraphs takes the first one's, its items each their own, and an item's text gives its up, as a
 * save reads an item's text as the item.
 */
export function keepKeys(from: number, to: number) {
  return ({ tr }: CommandProps) => {
    // Each key the document still holds, and whether a block holding it has its ID. A list whose
    // type a key switched loses its key and ID while its first item keeps the key without the ID:
    // that key is still lost, as it was the list's ID.
    const held = new Map<string, boolean>();
    tr.doc.descendants((node) => {
      const key = keyOf(node);
      if (key !== null) held.set(key, held.get(key) === true || hasId(node.attrs.blockId));
      return true;
    });
    const isHeld = (key: string, blockId: unknown) =>
      held.has(key) && (held.get(key) === true || !hasId(blockId));
    const before = textblocks(tr.before, from, to);
    const after = textblocks(tr.doc, tr.selection.from, tr.selection.to);
    const lost: { key: string; blockId: unknown; depth: number; text: number }[] = [];
    tr.before.nodesBetween(from, to, (node, position) => {
      const key = keyOf(node);
      if (key === null || isHeld(key, node.attrs.blockId)) return true;
      const text = before.findIndex((at) => at >= position && at < position + node.nodeSize);
      const depth = tr.before.resolve(position).depth;
      const blockId: unknown = node.attrs.blockId;
      // A list and its first item made by a key share a key, and only the list has the ID.
      const same = lost.find((entry) => entry.key === key);
      if (same !== undefined) {
        if (!hasId(same.blockId)) same.blockId = blockId;
        same.depth = Math.max(same.depth, depth);
      } else if (text >= 0) lost.push({ key, blockId, depth, text });
      return true;
    });
    lost.sort((a, b) => b.depth - a.depth);
    // The blocks given a lost key here, and whether it came with an ID.
    const given = new Map<number, boolean>();
    for (const { key, blockId, text } of lost) {
      if (isHeld(key, blockId)) continue;
      const now = before.length === after.length ? after[text] : undefined;
      if (now === undefined) continue;
      const $text = tr.doc.resolve(now + 1);
      for (let depth = $text.depth; depth > 0; depth--) {
        const node = $text.node(depth);
        if (!holdsKey(node)) break;
        const itemText = depth > 1 && isListItem($text.node(depth - 1));
        if (itemText && $text.index(depth - 1) === 0) continue;
        const at = $text.before(depth);
        const outranks = given.get(at) === false && hasId(blockId);
        if (keyOf(node) === null || (outranks && !isListItem(node))) {
          setKey(tr, at, key, blockId);
          given.set(at, hasId(blockId));
          held.set(key, held.get(key) === true || hasId(blockId));
          // A new list's first item, from a heading or code made a paragraph on the way: the list
          // takes an ID it brings, as its first item's ID line is the list's. A key without one
          // stays the item's, and a lost list's own key goes to the list.
          const list = $text.node(depth - 1);
          const firstItem = isListItem(node) && $text.index(depth - 1) === 0;
          if (firstItem && hasId(blockId) && holdsKey(list) && keyOf(list) === null) {
            setKey(tr, $text.before(depth - 1), key, blockId);
            setKey(tr, at, key, null);
          }
          break;
        }
        if (!isListItem(node)) break;
      }
    }
    const { from: start, to: end } = tr.selection;
    tr.doc.nodesBetween(start, end, (node, position, parent, index) => {
      const key = keyOf(node);
      if (key === null || index !== 0 || parent === null || !isListItem(parent)) {
        return true;
      }
      const $item = tr.doc.resolve(position);
      const itemAt = $item.before($item.depth);
      if (keyOf(parent) !== null) return true;
      setKey(tr, position, null, null);
      const list = $item.node($item.depth - 1);
      // The first item of a new list leaves the ID to the list, so once a save has counted the
      // two apart, only the list's key carries it, as in a list read from the file.
      const toList = $item.index($item.depth - 1) === 0 && holdsKey(list) && keyOf(list) === null;
      setKey(tr, itemAt, key, toList ? null : node.attrs.blockId);
      if (toList) setKey(tr, $item.before($item.depth - 1), key, node.attrs.blockId);
      return true;
    });
    keepJoinedIds(tr);
    return true;
  };
}

/**
 * When a shortcut joins two lists, preserve the lower list's ID. Give it to the merged list if the
 * shortcut created that list from text without an ID. Otherwise, give it to the lower list's first
 * item if that item has no ID.
 */
function keepJoinedIds(tr: Transaction) {
  const ids = new Set<unknown>();
  tr.doc.descendants((node) => void ids.add(node.attrs.blockId));
  const listKeys = new Set<string | null>();
  const lost: { node: ProseMirrorNode; position: number }[] = [];
  tr.before.descendants((node, position) => {
    if (!isList(node)) return;
    listKeys.add(keyOf(node));
    if (hasId(node.attrs.blockId) && !ids.has(node.attrs.blockId)) lost.push({ node, position });
  });
  for (const { node, position } of lost) {
    // In the first item's text, past where the list, the item and the text start.
    const $text = tr.doc.resolve(tr.mapping.map(position + 3));
    const depth = $text.depth - 1;
    const words = node.firstChild?.firstChild?.textContent;
    if (depth < 1 || !isListItem($text.node(depth)) || $text.parent.textContent !== words) continue;
    if ($text.index(depth - 1) === 0) continue;
    const list = $text.node(depth - 1);
    const listAt = $text.before(depth - 1);
    const { key, blockId } = node.attrs;
    if (!hasId(list.attrs.blockId) && !listKeys.has(keyOf(list))) {
      const first = list.firstChild;
      if (first !== null && keyOf(first) === null) setKey(tr, listAt + 1, keyOf(list), null);
      setKey(tr, listAt, key, blockId);
    } else if (!hasId($text.node(depth).attrs.blockId)) {
      setKey(tr, $text.before(depth), key, blockId);
    }
  }
}

/** Where each text block from `from` to `to` in `doc` starts, in order. */
function textblocks(doc: ProseMirrorNode, from: number, to: number): number[] {
  const found: number[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (node.isTextblock) found.push(position);
    return !node.isTextblock;
  });
  return found;
}

/**
 * Writes each text block the selection touches, but for those of `type` already, as the Markdown
 * text it shows (`keepAsMarkdown`), so a block that holds only text keeps its links, pictures
 * and styles as text.
 */
function asText(tr: Transaction, type: NodeType) {
  for (const at of textblocks(tr.doc, tr.selection.from, tr.selection.to).reverse()) {
    const node = tr.doc.nodeAt(at);
    const $at = tr.doc.resolve(at);
    // Only where `setBlockType` makes it one: not a list item's text, which leaves its list first.
    const becomes = $at.parent.canReplaceWith($at.index(), $at.index() + 1, type);
    if (node === null || node.type === type || !becomes) continue;
    keepAsMarkdown(tr, at + 1, at + node.nodeSize - 1);
  }
}

/**
 * Makes each block the selection touches a `name` block with `attrs`, keeping the rest of its own,
 * its key and ID among them. False where none could be.
 */
export function setBlocks(name: string, attrs: Attrs = {}) {
  return ({ tr }: CommandProps) => {
    const type = tr.doc.type.schema.nodes[name];
    if (type === undefined) return false;
    const steps = tr.steps.length;
    if (type.spec.code === true) asText(tr, type);
    tr.setBlockType(tr.selection.from, tr.selection.to, type, (old) => ({
      ...old.attrs,
      ...attrs,
    }));
    return tr.steps.length > steps;
  };
}

/**
 * Find the list that holds the whole selection. A list that fills the page counts when the whole
 * page is selected.
 */
function listSelected(tr: Transaction): ProseMirrorNode | null {
  const { $from, $to, from, to } = tr.selection;
  const only = tr.doc.childCount === 1 ? tr.doc.child(0) : null;
  if (from === 0 && to === tr.doc.content.size && only !== null && isList(only)) {
    return only;
  }
  const range = $from.blockRange($to);
  let depth = range?.depth ?? 0;
  while (depth > 0 && !isList($from.node(depth))) depth--;
  // A quote in an item is a place of its own, where a new list goes.
  if (range === null || depth === 0 || range.depth - depth > 1) return null;
  return $from.node(depth);
}

/** Where each text block the selection touches starts. A list key keeps them all, in order. */
const textsSelected = (tr: Transaction) => textblocks(tr.doc, tr.selection.from, tr.selection.to);

/**
 * Where the selected items start, in page order: the closest item around each selected text, which
 * can be a later paragraph or in a quote.
 */
function itemsSelected(tr: Transaction): number[] {
  const items = textsSelected(tr).flatMap((text) => {
    const $text = tr.doc.resolve(text);
    let depth = $text.depth;
    while (depth > 0 && !isListItem($text.node(depth))) depth--;
    return depth > 0 ? [$text.before(depth)] : [];
  });
  // An item's later text comes after the items nested in it.
  return [...new Set(items)].sort((a, b) => a - b);
}

/** Add an empty box to each item at `items`, or remove its box. Items with a box keep their tick. */
function setBoxes(tr: Transaction, items: number[], boxes: boolean) {
  for (const at of items) {
    const checked: unknown = tr.doc.nodeAt(at)?.attrs.checked ?? null;
    if ((checked !== null) !== boxes) tr.setNodeAttribute(at, "checked", boxes ? false : null);
  }
}

/** Group children by position relative to the selection. Include partial matches in the selected group. */
function partsOf(node: ProseMirrorNode, at: number, { from, to }: Selection) {
  const above: ProseMirrorNode[] = [];
  const inside: { child: ProseMirrorNode; at: number }[] = [];
  const below: ProseMirrorNode[] = [];
  node.forEach((child, offset) => {
    const start = at + 1 + offset;
    if (start + child.nodeSize <= from) above.push(child);
    else if (start >= to) below.push(child);
    else inside.push({ child, at: start });
  });
  return { above, inside, below };
}

/** A selection can take blocks out of a quote or callout unless it includes the callout title. */
const comesApart = ({ type }: ProseMirrorNode, { inside }: ReturnType<typeof partsOf>) =>
  type.name === "blockquote" ||
  (type.name === "callout" && inside[0]?.child.type.name !== "calloutTitle");

/**
 * Check whether the selection includes a list directly or inside a quote or callout that can be
 * split.
 */
function givesList(block: ProseMirrorNode, at: number, selection: Selection): boolean {
  if (isList(block) || block.isTextblock) return isList(block);
  const parts = partsOf(block, at, selection);
  return comesApart(block, parts) && parts.inside.some((e) => givesList(e.child, e.at, selection));
}

/**
 * Combine selected lists and nearby selected text into lists of the requested type.
 * Converting to bullets includes each list in full. When numbering a bulleted list, include only the
 * selected items. Tables and other blocks that can't become items separate the lists.
 *
 * Take selected blocks out of quotes and out of callouts whose titles aren't selected.
 * Return false if the selection contains no list.
 */
function joinIntoLists(tr: Transaction, name: "bulletList" | "orderedList"): boolean {
  const { selection, doc } = tr;
  const { nodes } = doc.type.schema;
  const range = selection.$from.blockRange(selection.$to);
  if (range === null) return false;
  const blocks = range.parent.children.slice(range.startIndex, range.endIndex);
  const starts = blocks.map((_block, index) =>
    selection.$from.posAtIndex(range.startIndex + index, range.depth),
  );
  if (!blocks.some((block, index) => givesList(block, starts[index]!, selection))) return false;

  const made: ProseMirrorNode[] = [];
  /** The list being made, until a block that can't be in it. */
  let open: { attrs: Attrs | null; items: ProseMirrorNode[] } | null = null;
  const keep = (...others: ProseMirrorNode[]) => {
    if (open !== null) made.push(nodes[name]!.create(open.attrs, open.items));
    open = null;
    made.push(...others);
  };
  /** Adds `block`, which starts at `at`. `ids` are the key and ID it takes from a quote that goes. */
  const add = (block: ProseMirrorNode, at: number, ids: Attrs = block.attrs) => {
    const { key, blockId } = ids;
    if (block.isTextblock && block.type.name !== "calloutTitle") {
      const words = nodes.paragraph!.create(null, block.content);
      // A list's first item leaves the ID to the list, as in `keepKeys`.
      const own = { key, blockId: open === null ? null : blockId };
      open ??= { attrs: { key, blockId }, items: [] };
      open.items.push(nodes.listItem!.create(own, words));
      return;
    }
    const parts = partsOf(block, at, selection);
    const { above, inside, below } = parts;
    // A list can't keep its ID above an item with one, so the items taken from its start have it.
    const gives = isList(block) && hasId(blockId) && hasId(below[0]?.attrs.blockId);
    const rest = () => {
      const without = above.length > 0 || gives;
      const own = without ? { ...block.attrs, key: null, blockId: null } : block.attrs;
      if (below.length > 0) keep(block.type.create(own, below));
    };
    if (isList(block)) {
      const same = block.type.name === name;
      const whole = same || name === "bulletList" || above.length + below.length === 0;
      if (!whole && above.length > 0) keep(block.type.create(block.attrs, above));
      const takes = whole || (gives && above.length === 0);
      const attrs = same ? { ...block.attrs, key, blockId } : takes ? { key, blockId } : null;
      const items = whole ? block.children : inside.map(({ child }) => child);
      if (open === null) open = { attrs, items: [...items] };
      else open.items.push(...itemsWithId(block.type.create(attrs, items)));
      if (!whole) rest();
    } else if (comesApart(block, parts)) {
      if (above.length > 0) keep(block.type.create(block.attrs, above));
      const goes = above.length + below.length === 0 && hasId(blockId);
      inside.forEach(({ child, at: start }, index) => {
        const takes = goes && index === 0 && !hasId(child.attrs.blockId);
        add(child, start, takes ? { key, blockId } : child.attrs);
      });
      rest();
    } else keep(block);
  };
  blocks.forEach((block, index) => add(block, starts[index]!));
  keep();

  // A list of this kind beside text or another kind of list now touches the new one: they're one.
  let { start, end } = range;
  const beside = (index: number, next: ProseMirrorNode | undefined) => {
    const list = range.parent.maybeChild(index);
    return list?.type.name === name && next?.type.name !== name ? list : null;
  };
  const above = beside(range.startIndex - 1, blocks[0]);
  const first = made[0];
  if (above !== null && first?.type === above.type) {
    made[0] = above.type.create(above.attrs, [...above.children, ...itemsWithId(first)]);
    start -= above.nodeSize;
  }
  const below = beside(range.endIndex, blocks.at(-1));
  const last = made.at(-1);
  if (below !== null && last?.type === below.type) {
    made[made.length - 1] = last.type.create(last.attrs, [...last.children, ...itemsWithId(below)]);
    end += below.nodeSize;
  }

  // The same text stays selected: a text block keeps its place in the order.
  const old = textblocks(doc, start, end);
  const place = (from: number) => {
    const index = old.findLastIndex((text) => text < from);
    return { index, offset: from - (old[index] ?? from) };
  };
  const ends = [place(selection.anchor), place(selection.head)];
  tr.replaceWith(start, end, made);
  const size = made.reduce((sum, block) => sum + block.nodeSize, 0);
  const now = textblocks(tr.doc, start, start + size);
  const [anchor, head] = ends.map(({ index, offset }) => (now[index] ?? 0) + offset);
  tr.setSelection(
    selection instanceof TextSelection
      ? TextSelection.create(tr.doc, anchor!, head!)
      : new AllSelection(tr.doc),
  );
  return true;
}

/** The innermost list around the start of the selection. */
function listAtStart({ selection: { $from } }: Transaction): ProseMirrorNode | null {
  let depth = $from.depth;
  while (depth > 0 && !isList($from.node(depth))) depth--;
  return depth > 0 ? $from.node(depth) : null;
}

/** Run `change`, then select the same text again. */
function keepSelection(tr: Transaction, change: () => boolean): boolean {
  const { anchor, head } = tr.selection;
  const steps = tr.mapping.maps.length;
  const changed = change();
  const [from, to] = [anchor, head].map((end) => tr.mapping.slice(steps).map(end));
  tr.setSelection(TextSelection.create(tr.doc, from!, to!));
  return changed;
}

/**
 * Select `from` to `to` for the kit's next command. Its `state` keeps the selection and document
 * from the last time `state.tr` was read, so read that again.
 */
function selectFor({ tr, state }: CommandProps, from: number, to = from) {
  tr.setSelection(TextSelection.create(tr.doc, from, to));
  void state.tr;
}

/**
 * Switch the list that holds the whole selection to the type `name`, or take the selected items out
 * if it has that type. The kit's command changes the list around the start of the selection, so
 * select from the start of the outer item while it runs.
 */
function toggleSelectedList(props: CommandProps, name: string): boolean {
  const { tr, commands } = props;
  const toggle = () =>
    name === "bulletList" ? commands.toggleBulletList() : commands.toggleOrderedList();
  const list = listSelected(tr);
  const nested = listAtStart(tr);
  if (list === null || nested === null || nested === list) return toggle();
  // A nested list of another type switches first, before anything leaves the list.
  if (list.type.name === name) return nested.type.name === name ? takeOut(props) : toggle();
  return keepSelection(tr, () => {
    const { $from, to } = tr.selection;
    let depth = $from.depth;
    while (depth > 0 && $from.node(depth) !== list) depth--;
    const start = $from.start(depth + 1) + 1;
    selectFor(props, start, to);
    // The key's own `keepKeys` starts at the nested list, below where this list's ID is found.
    return toggle() && keepKeys(start, to)(props);
  });
}

/**
 * Take each selected item out of its own list. A nested item moves to the list around it. An item
 * inside another selected item moves with that one.
 */
function takeOut(props: CommandProps): boolean {
  const { tr, commands } = props;
  const { to } = tr.selection;
  let end = 0;
  const items = itemsSelected(tr).filter((item) => {
    if (item < end) return false;
    end = item + tr.doc.nodeAt(item)!.nodeSize;
    return true;
  });
  const [first] = items;
  if (first === undefined) return false;
  const start = first + 2;
  const steps = tr.mapping.maps.length;
  return keepSelection(tr, () => {
    // From the last, so the places of the others stay as they were.
    for (const item of items.reverse()) {
      selectFor(props, item + 2);
      if (!commands.liftListItem("listItem")) return false;
    }
    // The key's own `keepKeys` starts below the outer item, whose text takes the list's ID.
    selectFor(props, tr.mapping.slice(steps).map(start), tr.mapping.slice(steps).map(to));
    return keepKeys(start, to)(props);
  });
}

/**
 * Within one list, To-do adds checkboxes to the selected items without changing their numbers. If
 * all selected items already have the requested type, take them out of the list. Bulleted list
 * converts the whole numbered list because a bullet would split it. Only the selected items lose
 * their checkboxes.
 */
export function toggleItems(boxes: boolean) {
  return (props: CommandProps) => {
    const { tr } = props;
    const list = listSelected(tr);
    if (list !== null && (boxes || list.type.name === "bulletList")) {
      const items = itemsSelected(tr);
      const others = items.filter((item) => (tr.doc.nodeAt(item)?.attrs.checked != null) !== boxes);
      if (others.length === 0) {
        const { name } = list.type;
        const nested = listAtStart(tr);
        if (boxes && nested !== null && nested !== list) return takeOut(props);
        return toggleSelectedList(props, name);
      }
      setBoxes(tr, others, boxes);
      return true;
    }
    if (list !== null) setBoxes(tr, itemsSelected(tr), false);
    if (list === null && joinIntoLists(tr, "bulletList")) {
      setBoxes(tr, itemsSelected(tr), boxes);
      return true;
    }
    // The kit makes new items of a selection that isn't in one list, so note the ticks first.
    const ticked = textsSelected(tr).map(
      (text) => tr.doc.resolve(text).parent.attrs.checked === true,
    );
    if (!toggleSelectedList(props, "bulletList")) return false;
    if (list !== null) return true;
    setBoxes(tr, itemsSelected(tr), boxes);
    textsSelected(tr).forEach((text, index) => {
      const item = tr.doc.resolve(text);
      if (boxes && ticked[index] && isListItem(item.parent)) {
        tr.setNodeAttribute(item.before(), "checked", true);
      }
    });
    return true;
  };
}

/**
 * In a numbered list, remove checkboxes from selected to-dos and keep the numbers. If no numbered
 * to-dos are selected, take the selected items out of the list. A bulleted list is converted in
 * full, but only the selected items lose their checkboxes.
 */
export function toggleNumbers(props: CommandProps) {
  const { tr } = props;
  const list = listSelected(tr);
  // A nested bullet gets no number, so it can stay a to-do.
  const numbered = () =>
    itemsSelected(tr).filter((item) => tr.doc.resolve(item).parent.type.name === "orderedList");
  if (list?.type.name === "orderedList") {
    const todos = numbered().filter((item) => tr.doc.nodeAt(item)?.attrs.checked !== null);
    if (todos.length === 0) return toggleSelectedList(props, "orderedList");
    setBoxes(tr, todos, false);
    return true;
  }
  const joined = list === null && joinIntoLists(tr, "orderedList");
  if (!joined && !toggleSelectedList(props, "orderedList")) return false;
  setBoxes(tr, numbered(), false);
  return true;
}

/** Runs a block key's `change`, keeping the blocks' keys and IDs (`keepKeys`). */
function blockKey(editor: Editor, change: (chain: ChainedCommands) => ChainedCommands) {
  const { from, to } = editor.state.selection;
  return change(editor.chain().focus()).command(keepKeys(from, to)).run();
}

/**
 * Makes the selected blocks `name` blocks. A list item's text, which can't be one, is taken out of
 * its list first, as the editor kit does.
 */
const setType =
  (name: string, attrs: Attrs = {}) =>
  (editor: Editor) =>
    blockKey(editor, (chain) => chain.command(setBlocks(name, attrs))) ||
    (editor.isActive("listItem") &&
      blockKey(editor, (chain) => chain.clearNodes().command(setBlocks(name, attrs))));

const heading = (level: number) => setType("heading", { level });

/**
 * Formatting shortcuts toggle marks and lists or change the block type. Formatting and moving
 * preserve block keys and IDs. Duplicating creates independent copies.
 */
const PAGE_KEYS = {
  "page.bold": (editor) => editor.chain().focus().toggleBold().run(),
  "page.italic": (editor) => editor.chain().focus().toggleItalic().run(),
  "page.underline": (editor) => editor.chain().focus().toggleUnderline().run(),
  "page.strike": (editor) => editor.chain().focus().toggleStrike().run(),
  "page.code": (editor) => editor.chain().focus().toggleCode().run(),
  "page.text": setType("paragraph"),
  "page.heading1": heading(1),
  "page.heading2": heading(2),
  "page.heading3": heading(3),
  "page.heading4": heading(4),
  "page.heading5": heading(5),
  "page.heading6": heading(6),
  "page.numberedList": (editor) => blockKey(editor, (chain) => chain.command(toggleNumbers)),
  "page.bulletedList": (editor) => blockKey(editor, (chain) => chain.command(toggleItems(false))),
  "page.toDo": (editor) => blockKey(editor, (chain) => chain.command(toggleItems(true))),
  "page.quote": (editor) => blockKey(editor, (chain) => chain.toggleBlockquote()),
  "page.codeBlock": (editor) =>
    setType(editor.isActive("nidoCode") ? "paragraph" : "nidoCode")(editor),
  "page.link": (editor) => editor.view.dom.dispatchEvent(new CustomEvent(LINK_BOX_EVENT)),
  "page.moveUp": (editor) =>
    changeBlocks(editor, (state, blocks) => moveBlocks(state, blocks, "up")),
  "page.moveDown": (editor) =>
    changeBlocks(editor, (state, blocks) => moveBlocks(state, blocks, "down")),
  "page.duplicate": (editor) => changeBlocks(editor, duplicateBlocks),
  "page.moveTo": (editor) => editor.view.dom.dispatchEvent(new CustomEvent(MOVE_TO_EVENT)),
} satisfies Partial<Record<ShortcutCommand, (editor: Editor) => boolean>>;

/**
 * The event Ctrl/⌘+K sends from the Page's element: the editor that shows the Page opens the Link
 * box (`PageEditor.tsx`).
 */
export const LINK_BOX_EVENT = "nido-link-box";

/** Ask the page's editor to open the Move to window for the current block (`PageEditor.tsx`). */
export const MOVE_TO_EVENT = "nido-move-to";

/** A command one of the Page's formatting or block keys runs. */
export type PageKeyCommand = keyof typeof PAGE_KEYS;

/**
 * Runs `command` on the selection, as its key does, as the "/" menu's rows and the selection
 * toolbar's buttons do too.
 */
export const runPageKey = (editor: Editor, command: PageKeyCommand): boolean =>
  PAGE_KEYS[command](editor);

const PAGE_COMMANDS = Object.keys(PAGE_KEYS).filter(
  (command): command is keyof typeof PAGE_KEYS => command in PAGE_KEYS,
);

/**
 * A Page's formatting and block keys, by physical key (`keyboard-shortcuts.ts`), so each stays on
 * the same key whatever the keyboard layout. A key is taken even where its change can't be made,
 * such as bold in code, so the browser's own use of it doesn't run either. The editor kit's own
 * keys stay off (`page-typing.ts`), Mod+Shift+B for a quote among them.
 */
export const PageKeys = Extension.create({
  name: "nidoPageKeys",
  // Before the Page's typing rules, whose keymap turns the kit's keys off.
  priority: 1001,

  addProseMirrorPlugins() {
    const { editor } = this;
    const mac = isMacPlatform();
    return [
      new Plugin({
        key: new PluginKey("nidoPageKeys"),
        props: {
          handleKeyDown: (view, event) => {
            if (!view.editable || event.isComposing) return false;
            const command = PAGE_COMMANDS.find((name) =>
              isCommandShortcut(event, name, mac, false),
            );
            if (command === undefined) return false;
            PAGE_KEYS[command](editor);
            return true;
          },
        },
      }),
    ];
  },
});
