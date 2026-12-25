import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";

/**
 * The Page lays out only the blocks near the screen, so the cursor's top-level block carries
 * `nido-cursor-block` to be laid out at once (`globals.css`). Otherwise Chrome types the key that
 * follows Enter or typed Markdown in the wrong place: beside a new quote's paragraph, or with the
 * cursor left before the letter.
 */
export const CursorBlock = Extension.create({
  name: "nidoCursorBlock",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations: ({ doc, selection }) => {
            const { $head } = selection;
            if ($head.depth === 0) return null;
            const start = $head.before(1);
            const block = doc.nodeAt(start);
            if (block === null) return null;
            const marked = Decoration.node(start, start + block.nodeSize, {
              class: "nido-cursor-block",
            });
            return DecorationSet.create(doc, [marked]);
          },
        },
      }),
    ];
  },
});
