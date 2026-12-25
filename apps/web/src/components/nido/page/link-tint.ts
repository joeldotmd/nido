import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";

/** Where the link whose popup is open lies in the Page, and whether it's a wiki link. */
export type LinkRange = { from: number; to: number; wiki: boolean };

/**
 * The link whose popup or Link box is open, or null. With `selection` it's the text the Link box
 * links, which keeps the selection's look while the box has the focus. An empty range is where a
 * link goes in with nothing selected.
 */
export type TintedRange = (LinkRange & { selection?: boolean }) | null;

const key = new PluginKey<TintedRange>("nidoLinkTint");

function isTintedRange(value: unknown): value is TintedRange {
  return (
    value === null ||
    (typeof value === "object" &&
      "from" in value &&
      typeof value.from === "number" &&
      "to" in value &&
      typeof value.to === "number" &&
      "wiki" in value &&
      typeof value.wiki === "boolean" &&
      (!("selection" in value) || typeof value.selection === "boolean"))
  );
}

/** Tints `range`, the link whose popup is open, or takes the tint away with null. */
export function tintLink(transaction: Transaction, range: TintedRange): Transaction {
  return transaction.setMeta(key, range);
}

/** Where the tinted link lies now, after any change since its popup opened, or null if it's gone. */
export function tintedLink(state: EditorState): TintedRange {
  return key.getState(state) ?? null;
}

/**
 * Tints the open link, or shows the Link box's text as selected, and keeps the range in place
 * through edits.
 */
export const LinkTint = Extension.create({
  name: "nidoLinkTint",

  addProseMirrorPlugins() {
    return [
      new Plugin<TintedRange>({
        key,
        state: {
          init: () => null,
          apply(transaction, range) {
            const set: unknown = transaction.getMeta(key);
            if (isTintedRange(set)) return set;
            if (range === null || !transaction.docChanged) return range;
            // The place a link goes in with nothing selected: gone once the text around it is.
            if (range.from === range.to) {
              const { pos, deleted } = transaction.mapping.mapResult(range.from, -1);
              return deleted ? null : { ...range, from: pos, to: pos };
            }
            const from = transaction.mapping.map(range.from, 1);
            const to = transaction.mapping.map(range.to, -1);
            return from < to ? { ...range, from, to } : null;
          },
        },
        props: {
          decorations(state) {
            const range = key.getState(state);
            if (!range || range.from === range.to) return null;
            return DecorationSet.create(state.doc, [
              Decoration.inline(range.from, range.to, {
                class: range.selection ? "nido-link-box-text" : "nido-link-current",
              }),
            ]);
          },
        },
      }),
    ];
  },
});
