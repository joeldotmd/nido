import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Extension, type CommandProps, type Editor, type Range } from "@tiptap/react";
import { exitSuggestion, Suggestion, type SuggestionMount } from "@tiptap/suggestion";
import { closeHistory, undo } from "@tiptap/pm/history";
import { blocksAtCursor, HOLDERS, inPair, WHOLE_BLOCKS, type Blocks } from "./block-actions";
import { addCallout } from "./callout-kinds";
import { keepKeys, runPageKey, setBlocks } from "./page-keys";
import { FROM_CORE, inOneLine } from "./page-typing";
import type { SlashBlockRow } from "./slash-menu-items";
import { addTable } from "./table-add-delete";
import { isList, isListItem, rowAround } from "./tiptap-to-page-blocks";
import { mountAt } from "./typed-menu-place";

/**
 * The open menu a typed trigger opened, as "/" opens the "/" menu: what's typed after the trigger,
 * where it lies, and where it is on screen.
 */
export type TypedMenuState = {
  query: string;
  range: Range;
  /** The typed trigger and letters on screen, or null once they're gone. */
  rect: () => DOMRect | null;
  /** Places `element` under the typed letters, following them as the page scrolls. */
  mount: SuggestionMount;
};

/**
 * The open "/" menu. The "+" beside a block opens it with nothing typed. Only a `typed` "/" holds
 * the menu open.
 */
export type SlashMenuState = TypedMenuState & {
  typed: boolean;
  /** Undo the empty block added for this menu together with the block picked. */
  oneStep?: boolean;
};

/**
 * What the "/" menu shows and how it takes keys, shared between the editor and the menu drawn
 * for it (`SlashMenuPopup`). `keyDown` is the drawn menu's, and takes the arrow keys and Enter
 * while it's open; Escape goes to it first (`escape`), and closes the menu where it doesn't take
 * it, as with the six headings open.
 */
export class SlashMenuStore<State extends TypedMenuState = SlashMenuState> {
  state: State | null = null;
  keyDown: ((event: KeyboardEvent) => boolean) | null = null;
  escape: (() => boolean) | null = null;
  /** How many times the menu has opened: each opening is drawn as a new menu. */
  openings = 0;
  private listeners = new Set<() => void>();

  set(state: State | null) {
    if (this.state === null && state !== null) this.openings += 1;
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly current = () => this.state;
}

const stores = new WeakMap<Editor, SlashMenuStore>();

/** The "/" menu of `editor`'s Page. */
export function slashMenuOf(editor: Editor): SlashMenuStore {
  let store = stores.get(editor);
  if (!store) {
    store = new SlashMenuStore();
    stores.set(editor, store);
  }
  return store;
}

const key = new PluginKey("nidoSlashMenu");

/** Closes the "/" menu, leaving what's typed as plain text. */
export function closeSlashMenu(editor: Editor) {
  const store = slashMenuOf(editor);
  if (store.state?.typed === false) store.set(null);
  else exitSuggestion(editor.view, key);
}

/**
 * An edit or a selection change closes a block menu opened without typing `/`.
 * After a save, keep the menu open unless the cursor moved or the block at
 * the cursor changed type or content.
 */
export function closesUntypedMenu(editor: Editor, transaction: Transaction): boolean {
  const { state } = slashMenuOf(editor);
  if (state?.typed !== false) return false;
  if (transaction.getMeta(FROM_CORE) !== true) {
    return transaction.docChanged || transaction.selectionSet;
  }
  const { from } = state.range;
  const line = transaction.before.resolve(from).parent;
  const now = transaction.selection.$from;
  return now.pos !== from || now.parent.type !== line.type || !now.parent.content.eq(line.content);
}

/** Where the cursor at `position` is on screen. */
const cursorRect = (editor: Editor, position: number) => () => {
  const at = editor.view.coordsAtPos(position);
  return new DOMRect(at.left, at.top, 0, at.bottom - at.top);
};

/** Where typing goes in `blocks` if it's one empty block, other than code; null for any other. */
function emptyLineIn({ doc }: EditorState, { from, to }: Blocks): number | null {
  const block = doc.nodeAt(from);
  if (block === null || from + block.nodeSize !== to || block.type.spec.code === true) return null;
  if (block.isTextblock) return block.content.size === 0 ? from + 1 : null;
  const line = isListItem(block) || block.type.name === "blockquote" ? block.firstChild : null;
  const empty = block.childCount === 1 && line?.type.name === "paragraph" && line.childCount === 0;
  return empty ? from + 2 : null;
}

/** Apply `transaction` with the cursor at `line`, in view and ready for typing. */
function putCursorAt(editor: Editor, transaction: Transaction, line: number) {
  transaction.setSelection(TextSelection.create(transaction.doc, line)).scrollIntoView();
  editor.view.dispatch(transaction);
  editor.commands.focus();
}

/**
 * Place the cursor in a new block below or above the selection. Reuse an empty block. Next to a
 * list item, add another item with an unchecked box for a to-do. Elsewhere, add a paragraph.
 */
function addEmptyBlock(editor: Editor, blocks: Blocks, above: boolean) {
  const { state } = editor;
  const transaction = closeHistory(state.tr).setMeta(WHOLE_BLOCKS, true);
  let line = emptyLineIn(state, blocks);
  if (line === null) {
    const { listItem, paragraph } = state.schema.nodes;
    const beside = state.doc.nodeAt(blocks.from);
    const place = above ? blocks.from : blocks.to;
    const text = paragraph!.create();
    if (beside !== null && isListItem(beside)) {
      const checked = beside.attrs.checked === null ? null : false;
      transaction.insert(place, listItem!.create({ checked }, text));
      line = place + 2;
    } else {
      transaction.insert(place, text);
      line = place + 1;
    }
  }
  putCursorAt(editor, transaction, line);
}

/**
 * Open the block menu in an empty block without typing /. Closing the menu leaves the cursor in
 * that block. Set `oneStep` to undo the new block and the picked type together.
 */
export function addBlockBeside(editor: Editor, blocks: Blocks, above = false, oneStep = false) {
  const adds = emptyLineIn(editor.state, blocks) === null;
  addEmptyBlock(editor, blocks, above);
  const { from } = editor.state.selection;
  const rect = cursorRect(editor, from);
  const store = slashMenuOf(editor);
  // A menu still open for another block closes first, so this one starts anew.
  store.set(null);
  store.set({
    query: "",
    range: { from, to: from },
    typed: false,
    // An empty block is used as it is, so there's no new block to undo.
    oneStep: oneStep && adds,
    rect,
    mount: mountAt(rect),
  });
}

/**
 * Makes `row`'s block in place of the typed "/" and letters at `range`, as its block key does,
 * so the block keeps its key and ID (`runPageKey`). A list or quote picked where the nearest list
 * or quote around the cursor is one of its kind stays as it is, where its key would take it off. The divider goes in place of
 * the block, with the cursor in the one after it; a new table too, with the cursor in its first cell;
 * and a new callout, of the row's kind or a note, with the cursor in its body.
 */
export function pickSlashRow(editor: Editor, range: Range, row: SlashBlockRow): boolean {
  const open = slashMenuOf(editor).state;
  // "Text" in an empty line changes nothing, so no edit would close the menu.
  if (open?.typed === false) closeSlashMenu(editor);
  // Any edit closes the menu, so the last undo step is still the empty block.
  if (open?.oneStep && undo(editor.state, editor.view.dispatch)) return addRowBelow(editor, row);
  const clear = editor.chain().focus().deleteRange(range);
  if (["text", "heading", "code", "quote"].includes(row.look) && row.command !== null) {
    clear.command(moveBelowHeldList).command(keepKeys(range.from, range.from));
  }
  return clear.run() && makeRow(editor, row);
}

/** Whether a line directly in `node` stays there when its type changes. */
const holdsLines = ({ type }: ProseMirrorNode) =>
  HOLDERS.has(type.name) || type.name === "blockquote";

/**
 * Move the empty line at the cursor below its whole list if a callout or quote holds the list. Block
 * keys would take the callout or quote apart. An item with more in it stays, and a new line is added.
 */
function moveBelowHeldList({ tr }: CommandProps): boolean {
  const { $from } = tr.selection;
  let top = $from.depth;
  while (top > 1 && (isList($from.node(top - 1)) || isListItem($from.node(top - 1)))) top -= 1;
  if (top === $from.depth || !holdsLines($from.node(top - 1))) return true;
  const list = { from: $from.before(top), to: $from.after(top) };
  // An item or list with only this line goes with it.
  let depth = $from.depth;
  while (depth > top && $from.node(depth - 1).childCount === 1) depth -= 1;
  const line = tr.doc.type.schema.nodes.paragraph!.create();
  let place = list.to;
  if (depth === top) {
    place = list.from;
    tr.replaceWith(list.from, list.to, line);
  } else {
    // An item can't start with anything but its line.
    const starts = depth === $from.depth && $from.index(-1) === 0;
    if (!starts) {
      tr.delete($from.before(depth), $from.after(depth));
      place -= $from.node(depth).nodeSize;
    }
    tr.insert(place, line);
  }
  tr.setSelection(TextSelection.create(tr.doc, place + 1)).scrollIntoView();
  return true;
}

/**
 * Turn the empty block at the cursor into the selected type. Set `joins` to include the preceding
 * edit in the same undo step.
 */
function makeRow(editor: Editor, row: SlashBlockRow, joins = false): boolean {
  if (row.id === "table") return addTable(editor, joins);
  if (row.id === "callout") return addCallout(editor, row.kind ?? "note", joins);
  if (row.command === null) return editor.chain().focus().setHorizontalRule().run();
  const { $from } = editor.state.selection;
  if (joins || holdsLines($from.node(-1))) {
    // Block keys would take an empty heading out of its callout before changing it.
    if ($from.parent.type.name === "heading") editor.commands.command(setBlocks("paragraph"));
    // The line is empty and in no list of its own, but its callout or quote may be in a list item or
    // quote. Text and Quote must leave that one as it is.
    if (row.id === "text") return true;
    if (row.id === "quote") {
      if ($from.node(-1).type.name === "blockquote") return true;
      return editor.chain().focus().wrapIn("blockquote").run();
    }
    runPageKey(editor, row.command);
    return true;
  }
  if (rowAround($from) !== row.id) runPageKey(editor, row.command);
  return true;
}

/** Find the blocks to insert after. Return null if + can't add a block here. */
export function blocksToAddBelow(state: EditorState): Blocks | null {
  const blocks = blocksAtCursor(state);
  return blocks === null || inPair(state, blocks) ? null : blocks;
}

/**
 * Find the list item around the selection, or `blocks` when they're several items, and the
 * outermost list that holds it, both within the same callout or quote. Return null outside a list.
 */
function listAround(
  { selection }: EditorState,
  blocks: Blocks,
): { item: Blocks; list: Blocks } | null {
  const { $from, $to } = selection;
  let item: Blocks | null = null;
  let list: Blocks | null = null;
  for (let depth = $from.sharedDepth($to.pos); depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const around = { from: $from.before(depth), to: $from.after(depth) };
    if (isListItem(node)) item ??= around;
    else if (isList(node)) {
      list = around;
      item ??= blocks;
    } else if (node.type.name === "blockquote" && list !== null) break;
    // From its title or in a quote, a callout counts as part of the block to add below.
    else if (HOLDERS.has(node.type.name) && blocks.from >= $from.start(depth)) break;
  }
  return item && list && { item, list };
}

/** Add an item to the same list below `item`, or reuse `item` if it's empty. */
function addItem(editor: Editor, item: Blocks, checked: false | null) {
  const { state } = editor;
  const { listItem, paragraph } = state.schema.nodes;
  const transaction = closeHistory(state.tr).setMeta(WHOLE_BLOCKS, true);
  let line = emptyLineIn(state, item);
  if (line === null) {
    transaction.insert(item.to, listItem!.create({ checked }, paragraph!.create()));
    line = item.to + 2;
  } else if (state.doc.nodeAt(item.from)?.attrs.checked !== checked) {
    transaction.setNodeAttribute(item.from, "checked", checked);
  }
  putCursorAt(editor, transaction, line);
}

/** Add an empty line below `list`. It replaces `item` if that's empty. */
function addLineBelowList(editor: Editor, { item, list }: { item: Blocks; list: Blocks }) {
  const { state } = editor;
  const transaction = closeHistory(state.tr).setMeta(WHOLE_BLOCKS, true);
  const line = state.schema.nodes.paragraph!.create();
  let place = list.to;
  if (emptyLineIn(state, item) !== null) {
    const $item = state.doc.resolve(item.from);
    // A list with only this item goes too.
    const only = $item.parent.childCount === 1;
    const from = only ? $item.before() : item.from;
    const to = only ? $item.after() : item.to;
    if (from === list.from) place = from;
    // Delete first: undo joins the picked type with the change beside it.
    else place = transaction.delete(from, to).mapping.map(place);
  }
  if (place === list.from) transaction.replaceWith(list.from, list.to, line);
  else transaction.insert(place, line);
  putCursorAt(editor, transaction, place + 1);
}

/** Whether `row` adds an item to the list that starts at `position`. A to-do fits either kind. */
function fitsList({ doc }: EditorState, position: number, row: SlashBlockRow): boolean {
  const { name } = doc.resolve(position).parent.type;
  if (row.id === "toDo") return true;
  return row.id === (name === "orderedList" ? "numberedList" : "bulletedList");
}

/**
 * Insert the selected type below the current block or replace an empty block. In a list, a list
 * type of the same list adds an item below the current one. Every other type goes below the whole
 * list, so the existing items stay as they are. Undo removes the insertion separately from typing
 * before or after it.
 */
export function addRowBelow(editor: Editor, row: SlashBlockRow): boolean {
  const { state } = editor;
  const blocks = blocksToAddBelow(state);
  if (blocks === null) return false;
  const around = listAround(state, blocks);
  let added = true;
  if (around !== null && fitsList(state, around.item.from, row)) {
    addItem(editor, around.item, row.id === "toDo" ? false : null);
  } else {
    if (around === null) addEmptyBlock(editor, blocks, false);
    else addLineBelowList(editor, around);
    added = makeRow(editor, row, true);
  }
  editor.view.dispatch(closeHistory(editor.state.tr));
  return added;
}

/** Whether `position` is inside a callout, where the "/" menu offers no "Callout". */
export function inCallout(state: EditorState, position: number): boolean {
  const $at = state.doc.resolve(position);
  for (let depth = $at.depth; depth > 0; depth -= 1) {
    if ($at.node(depth).type.name === "callout") return true;
  }
  return false;
}

/**
 * The "/" menu: "/" typed in an empty block, other than code, opens it, and what's typed after
 * filters it (`slashMatches`), spaces included, but not one right after the "/". Elsewhere "/"
 * types a slash. While it's open, the "/" and the letters after it have a light tint
 * (`nido-slash-typed`); Escape closes it and leaves them plain, also as typing goes on there.
 */
export const SlashMenu = Extension.create({
  name: "nidoSlashMenu",
  // Before the Page's typing rules, so Enter and the arrow keys reach the menu while it's open.
  priority: 1100,

  addProseMirrorPlugins() {
    const { editor } = this;
    const store = slashMenuOf(editor);
    return [
      // Escape goes to the menu first, which may take it, as to close the six headings.
      new Plugin({
        key: new PluginKey("nidoSlashMenuEscape"),
        props: {
          handleKeyDown: (_view, event) => {
            if (store.state === null) return false;
            // The menu the "+" opened gets no keys from the plugin that follows a typed "/".
            const added = !store.state.typed;
            // The Enter that pressed the "+" may still be held, and picks no row.
            if (added && event.key === "Enter" && event.repeat) return true;
            if (event.key !== "Escape") return added && (store.keyDown?.(event) ?? false);
            if (store.escape?.()) return true;
            // A menu that no "/" holds open closes here.
            if (store.state.typed) return false;
            store.set(null);
            return true;
          },
        },
      }),
      Suggestion({
        pluginKey: key,
        editor,
        char: "/",
        startOfLine: true,
        allowSpaces: true,
        allowedPrefixes: null,
        decorationClass: "nido-slash-typed",
        // Under the "/", its edge a little left of it, so the icons start near the "/", as a
        // link's popup does.
        offset: { mainAxis: 6, crossAxis: -8 },
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          const block = $from.parent;
          const typed = state.doc.textBetween(range.from, range.to);
          return (
            editor.isEditable &&
            block.isTextblock &&
            // A cell and a callout's title hold one line of text, so no block the menu makes fits.
            !inOneLine(state) &&
            block.type.spec.code !== true &&
            range.from === $from.start() &&
            range.to === $from.end() &&
            !/^\/\s/.test(typed)
          );
        },
        render: () => {
          const show = (props: {
            query: string;
            range: Range;
            clientRect?: (() => DOMRect | null) | null;
            mount: SuggestionMount;
          }) =>
            store.set({
              query: props.query,
              range: props.range,
              typed: true,
              rect: () => props.clientRect?.() ?? null,
              mount: props.mount,
            });
          return {
            onStart: show,
            onUpdate: show,
            onExit: () => store.set(null),
            onKeyDown: ({ event }) => store.keyDown?.(event) ?? false,
          };
        },
      }),
    ];
  },
});
