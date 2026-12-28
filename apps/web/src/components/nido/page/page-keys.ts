import type { Attrs, NodeType, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Extension, type ChainedCommands, type CommandProps, type Editor } from "@tiptap/react";
import { isCommandShortcut, type ShortcutCommand } from "../keyboard-shortcuts";
import { isMacPlatform } from "../use-show-hidden";
import { changeBlocks, duplicateBlocks, moveBlocks } from "./block-actions";
import { keepAsMarkdown } from "./inline-markdown";
import { keyOf } from "./tiptap-to-page-blocks";

const ITEM_TYPES = new Set(["listItem", "taskItem"]);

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
 * same block, one with an ID wins over one given there without, so the ID line stays. A list made of paragraphs takes
 * the first one's, its items each their own, and an item's text gives its up, as a save reads an
 * item's text as the item.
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
        const itemText = depth > 1 && ITEM_TYPES.has($text.node(depth - 1).type.name);
        if (itemText && $text.index(depth - 1) === 0) continue;
        const at = $text.before(depth);
        const outranks = given.get(at) === false && hasId(blockId);
        if (keyOf(node) === null || (outranks && !ITEM_TYPES.has(node.type.name))) {
          setKey(tr, at, key, blockId);
          given.set(at, hasId(blockId));
          held.set(key, held.get(key) === true || hasId(blockId));
          // A new list's first item, from a heading or code made a paragraph on the way: the list
          // takes an ID it brings, as its first item's ID line is the list's. A key without one
          // stays the item's, and a lost list's own key goes to the list.
          const list = $text.node(depth - 1);
          const firstItem = ITEM_TYPES.has(node.type.name) && $text.index(depth - 1) === 0;
          if (firstItem && hasId(blockId) && holdsKey(list) && keyOf(list) === null) {
            setKey(tr, $text.before(depth - 1), key, blockId);
            setKey(tr, at, key, null);
          }
          break;
        }
        if (!ITEM_TYPES.has(node.type.name)) break;
      }
    }
    const { from: start, to: end } = tr.selection;
    tr.doc.nodesBetween(start, end, (node, position, parent, index) => {
      const key = keyOf(node);
      if (key === null || index !== 0 || parent === null || !ITEM_TYPES.has(parent.type.name)) {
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
    return true;
  };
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
    ([...ITEM_TYPES].some((item) => editor.isActive(item)) &&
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
  "page.numberedList": (editor) => blockKey(editor, (chain) => chain.toggleOrderedList()),
  "page.bulletedList": (editor) => blockKey(editor, (chain) => chain.toggleBulletList()),
  "page.toDo": (editor) => blockKey(editor, (chain) => chain.toggleTaskList()),
  "page.quote": (editor) => blockKey(editor, (chain) => chain.toggleBlockquote()),
  "page.codeBlock": (editor) =>
    setType(editor.isActive("nidoCode") ? "paragraph" : "nidoCode")(editor),
  "page.link": (editor) => editor.view.dom.dispatchEvent(new CustomEvent(LINK_BOX_EVENT)),
  "page.moveUp": (editor) =>
    changeBlocks(editor, (state, blocks) => moveBlocks(state, blocks, "up")),
  "page.moveDown": (editor) =>
    changeBlocks(editor, (state, blocks) => moveBlocks(state, blocks, "down")),
  "page.duplicate": (editor) => changeBlocks(editor, duplicateBlocks),
} satisfies Partial<Record<ShortcutCommand, (editor: Editor) => boolean>>;

/**
 * The event Ctrl/⌘+K sends from the Page's element: the editor that shows the Page opens the Link
 * box (`PageEditor.tsx`).
 */
export const LINK_BOX_EVENT = "nido-link-box";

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
