import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Extension, type Editor, type Range } from "@tiptap/react";
import { exitSuggestion, Suggestion, type SuggestionMount } from "@tiptap/suggestion";
import { closeHistory } from "@tiptap/pm/history";
import { addCallout, turnIntoCallout } from "./callout-kinds";
import { runPageKey, type PageKeyCommand } from "./page-keys";
import { inOneLine } from "./page-typing";
import type { SlashBlockRow } from "./slash-menu-items";
import { addTable } from "./table-add-delete";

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
 * on the block's own type (`current`), which is null for the "/" menu.
 */
export type SlashMenuState = TypedMenuState & { current: SlashBlockRow | null };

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
  private listeners = new Set<() => void>();

  set(state: State | null) {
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
  if (store.state?.current) store.set(null);
  else exitSuggestion(editor.view, key);
}

/** Whether the phone bar's block-type list is open. */
export const blockTypesOpen = (editor: Editor) => slashMenuOf(editor).state?.current != null;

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
    rect: () => {
      const at = editor.view.coordsAtPos(from);
      return new DOMRect(at.left, at.top, 0, at.bottom - at.top);
    },
    // It's opened only above a phone's keyboard, where the menu isn't placed by its text.
    mount: () => () => {},
  });
}

/** The block each row's key turns off again when the cursor's nearest list or quote is one. */
const TOGGLED: Partial<Record<PageKeyCommand, string>> = {
  "page.bulletedList": "bulletList",
  "page.numberedList": "orderedList",
  "page.toDo": "taskList",
  "page.quote": "blockquote",
};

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
  const toggled = TOGGLED[row.command];
  if (toggled === undefined || nearestListOrQuote(editor) !== toggled) {
    runPageKey(editor, row.command);
  }
  return true;
}

const LISTS_AND_QUOTES = new Set(Object.values(TOGGLED));

/** Whether `position` is inside a callout, where the "/" menu offers no "Callout". */
export function inCallout(state: EditorState, position: number): boolean {
  const $at = state.doc.resolve(position);
  for (let depth = $at.depth; depth > 0; depth -= 1) {
    if ($at.node(depth).type.name === "callout") return true;
  }
  return false;
}

/** The kind of the list or quote nearest around the cursor, if it's in one. */
function nearestListOrQuote(editor: Editor): string | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (LISTS_AND_QUOTES.has(name)) return name;
  }
  return null;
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
            if (event.key !== "Escape" || store.state === null) return false;
            if (store.escape?.()) return true;
            // The block-type list, which no "/" holds open, closes here.
            if (store.state.current === null) return false;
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
