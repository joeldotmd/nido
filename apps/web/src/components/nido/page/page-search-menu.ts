import { PluginKey, type Transaction } from "@tiptap/pm/state";
import { Extension, type Editor, type Range } from "@tiptap/react";
import { exitSuggestion, Suggestion, type SuggestionMount } from "@tiptap/suggestion";
import { linkable } from "./link-box-edit";
import { SlashMenuStore, type TypedMenuState } from "./slash-menu";

/** Each editor's open Page search. It takes keys the way the "/" menu does (`SlashMenuStore`). */
const stores = new WeakMap<Editor, SlashMenuStore<TypedMenuState>>();

/** The Page search at the cursor of `editor`'s Page. */
export function pageSearchOf(editor: Editor): SlashMenuStore<TypedMenuState> {
  let store = stores.get(editor);
  if (!store) {
    store = new SlashMenuStore<TypedMenuState>();
    stores.set(editor, store);
  }
  return store;
}

const keys = {
  "[[": new PluginKey("nidoPageSearchBrackets"),
  "@": new PluginKey("nidoPageSearchAt"),
};

/** Closes the Page search, leaving what's typed as plain text. */
export function closePageSearch(editor: Editor) {
  for (const key of Object.values(keys)) exitSuggestion(editor.view, key);
}

/** Whether `tr` put in the character at `pos`, a position in the document it makes. */
function typedAt(tr: Transaction, pos: number): boolean {
  let typed = false;
  tr.mapping.maps.forEach((map, index) => {
    const after = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, start, end) => {
      if (after.map(start, 1) <= pos && pos < after.map(end, -1)) typed = true;
    });
  });
  return typed;
}

/**
 * Opens when `[[` or `@` is typed at a block's start or after a space, where a link can go and not
 * in code. `@` inside a word, as in an email address, stays plain. The search takes everything
 * typed after the trigger, spaces too. Escape closes it and leaves the text.
 */
export const PageSearchMenu = Extension.create({
  name: "nidoPageSearchMenu",
  // Before the Page's typing rules, so Enter and the arrow keys reach the search while it's open.
  priority: 1100,

  addProseMirrorPlugins() {
    const { editor } = this;
    const store = pageSearchOf(editor);
    return Object.entries(keys).map(([char, pluginKey]) =>
      Suggestion({
        pluginKey,
        editor,
        char,
        allowSpaces: true,
        decorationClass: "nido-page-search-typed",
        // Under the trigger, its edge a little left of it, as the "/" menu's.
        offset: { mainAxis: 6, crossAxis: -8 },
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return (
            editor.isEditable &&
            $from.parent.isTextblock &&
            $from.parent.type.spec.code !== true &&
            linkable(state, $from)
          );
        },
        // Open only on the step that types the trigger, not for a cursor put after one already
        // there or a pasted "@name". Once open, stay open.
        shouldShow: ({ range, transaction }) =>
          pluginKey.getState(editor.state)?.active === true ||
          (range.to - range.from === char.length && typedAt(transaction, range.to - 1)),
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
    );
  },
});
