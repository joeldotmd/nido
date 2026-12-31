import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Extension, type Editor, type Range } from "@tiptap/react";
import { exitSuggestion, Suggestion, type SuggestionMount } from "@tiptap/suggestion";
import { closeHistory } from "@tiptap/pm/history";
import { WHOLE_BLOCKS, type Blocks } from "./block-actions";
import { addCallout, turnIntoCallout } from "./callout-kinds";
import { runPageKey } from "./page-keys";
import { FROM_CORE, inOneLine } from "./page-typing";
import type { SlashBlockRow } from "./slash-menu-items";
import { addTable } from "./table-add-delete";
import { isListItem, rowAround } from "./tiptap-to-page-blocks";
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
 * The open "/" menu. The phone bar's block-type list is the same menu with nothing typed, opened
 * on the block's own type (`current`), which is null for the "/" menu. The "+" beside a block
 * opens it with nothing typed too. Only a `typed` "/" holds the menu open.
 */
export type SlashMenuState = TypedMenuState & { current: SlashBlockRow | null; typed: boolean };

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

/**
 * Closes the "/" menu, leaving what's typed as plain text, or the block-type list.
 */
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

/** Whether the phone bar's block-type list is open. */
export const blockTypesOpen = (editor: Editor) => slashMenuOf(editor).state?.current != null;

/** Where the cursor at `position` is on screen. */
const cursorRect = (editor: Editor, position: number) => () => {
  const at = editor.view.coordsAtPos(position);
  return new DOMRect(at.left, at.top, 0, at.bottom - at.top);
};

/**
 * Opens the phone bar's block-type list for the block with the cursor, whose type is `current`:
 * the "/" menu's rows, with `current` marked. A pick changes the block's type in place.
 */
export function openBlockTypes(editor: Editor, current: SlashBlockRow) {
  const { from } = editor.state.selection;
  slashMenuOf(editor).set({
    query: "",
    range: { from, to: from },
    current,
    typed: false,
    rect: cursorRect(editor, from),
    // It's opened only above a phone's keyboard, where the menu isn't placed by its text.
    mount: () => () => {},
  });
}

/** Where typing goes in `blocks` if it's one empty block, other than code; null for any other. */
function emptyLineIn({ doc }: EditorState, { from, to }: Blocks): number | null {
  const block = doc.nodeAt(from);
  if (block === null || from + block.nodeSize !== to || block.type.spec.code === true) return null;
  if (block.isTextblock) return block.content.size === 0 ? from + 1 : null;
  const line = isListItem(block) || block.type.name === "blockquote" ? block.firstChild : null;
  const empty = block.childCount === 1 && line?.type.name === "paragraph" && line.childCount === 0;
  return empty ? from + 2 : null;
}

/**
 * Adds an empty block below `blocks`, or `above` them, and opens the block menu on it without a "/".
 * Beside a list item it's an item, with an empty box beside a to-do; anywhere else it's a paragraph.
 * If `blocks` is an empty block, the menu opens on that one. Closing the menu leaves the block empty
 * with the cursor in it.
 */
export function addBlockBeside(editor: Editor, blocks: Blocks, above = false) {
  const { state, view } = editor;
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
  transaction.setSelection(TextSelection.create(transaction.doc, line));
  view.dispatch(transaction.scrollIntoView());
  editor.commands.focus();
  const { from } = editor.state.selection;
  const rect = cursorRect(editor, from);
  const store = slashMenuOf(editor);
  // A menu still open for another block closes first, so this one starts anew.
  store.set(null);
  store.set({
    query: "",
    range: { from, to: from },
    current: null,
    typed: false,
    rect,
    mount: mountAt(rect),
  });
}

/**
 * Makes `row`'s block in place of the typed "/" and letters at `range`, as its block key does,
 * so the block keeps its key and ID (`runPageKey`). A list or quote picked where the nearest list
 * or quote around the cursor is one of its kind stays as it is, where its key would take it off. The divider goes in place of
 * the block, with the cursor in the one after it; a new table too, with the cursor in its first cell;
 * and a new callout, of the row's kind or a note, with the cursor in its body. From the phone bar's
 * block-type list, Callout turns a heading into a Note's title or uses a paragraph, the contents
 * of a quote or the whole list as its body (`turnIntoCallout`).
 */
export function pickSlashRow(editor: Editor, range: Range, row: SlashBlockRow): boolean {
  const fromBlockTypes = blockTypesOpen(editor);
  // "Text" in an empty line changes nothing, so no edit would close the menu.
  if (slashMenuOf(editor).state?.typed === false) closeSlashMenu(editor);
  const cleared = editor.chain().focus().deleteRange(range).run();
  if (!cleared) return false;
  if (row.id === "table") return addTable(editor);
  if (row.id === "callout" && fromBlockTypes) {
    editor.view.dispatch(turnIntoCallout(editor.state));
    editor.view.dispatch(closeHistory(editor.state.tr));
    return true;
  }
  if (row.id === "callout") return addCallout(editor, row.kind ?? "note");
  if (row.command === null) {
    // From the block-type list, in a block with text, the divider goes under the block.
    const { $from } = editor.state.selection;
    if ($from.parent.content.size > 0) {
      return editor
        .chain()
        .focus()
        .insertContentAt($from.after(), { type: "horizontalRule" }, { updateSelection: false })
        .run();
    }
    return editor.chain().focus().setHorizontalRule().run();
  }
  if (rowAround(editor.state.selection.$from) !== row.id) runPageKey(editor, row.command);
  return true;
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
            const added = !store.state.typed && store.state.current === null;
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
              current: null,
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
