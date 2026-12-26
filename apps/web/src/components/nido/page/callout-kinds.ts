import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { hasId } from "./page-keys";

/** The kinds a callout's menu offers, in its order: the five a callout is written with. */
export const CALLOUT_KINDS: ReadonlyArray<{ kind: string; label: string }> = [
  { kind: "note", label: "Note" },
  { kind: "tip", label: "Tip" },
  { kind: "important", label: "Important" },
  { kind: "warning", label: "Warning" },
  { kind: "caution", label: "Caution" },
];

/** A callout's kind or a named block's name as its label: "note" reads "Note". */
export const blockLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** The callout at `position` given `kind`, its title and body kept, in one undo step. */
export function changeCalloutKind(state: EditorState, position: number, kind: string): Transaction {
  return state.tr.setNodeAttribute(position, "kind", kind);
}

/**
 * The callout at `position` as a quote: its title, if it has one, the quote's first line, then its
 * body. The quote keeps the callout's key, so the save sends it as the same block.
 */
export function turnIntoQuote(state: EditorState, position: number): Transaction {
  const callout = state.doc.nodeAt(position);
  const { schema } = state;
  const quote = schema.nodes.blockquote;
  const paragraph = schema.nodes.paragraph;
  if (callout === null || quote === undefined || paragraph === undefined) return state.tr;
  const lines: ProseMirrorNode[] = [];
  callout.forEach((child) => {
    if (child.type.name !== "calloutTitle") lines.push(child);
    else if (child.content.size > 0) lines.push(paragraph.create(null, child.content));
  });
  if (lines.length === 0) lines.push(paragraph.create());
  const made = quote.create({ key: callout.attrs.key }, lines);
  return state.tr.replaceWith(position, position + callout.nodeSize, made);
}

/**
 * A new callout of `kind` in place of the empty block with the cursor: its label, an empty title
 * line and an empty body line, with the cursor in the body. One undo step of its own, apart from
 * what came before and from typing straight after, as a new table is.
 */
export function addCallout(editor: Editor, kind: string): boolean {
  const added = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      closeHistory(tr);
      return true;
    })
    .insertContent({
      type: "callout",
      attrs: { kind },
      content: [{ type: "calloutTitle" }, { type: "paragraph" }],
    })
    .run();
  if (added) editor.view.dispatch(closeHistory(editor.state.tr));
  return added;
}

/**
 * The callout at `position` as its blocks, in its place: its title, if it has words, the first
 * paragraph, then its body, each block keeping its key. The first block takes the callout's key
 * and ID, so a save sends it as the same block and the callout's ID line stays in the file, as
 * `turnIntoQuote` keeps them on the quote; a body block with an ID of its own keeps that, and a
 * table keeps its own key, so the callout's ID line goes. One undo step of its own, with the cursor
 * at the start of the first block.
 */
export function turnIntoBlocks(state: EditorState, position: number): Transaction {
  const callout = state.doc.nodeAt(position);
  const paragraph = state.schema.nodes.paragraph;
  if (callout === null || paragraph === undefined) return state.tr;
  const blocks: ProseMirrorNode[] = [];
  callout.forEach((child) => {
    if (child.type.name !== "calloutTitle") blocks.push(child);
    else if (child.content.size > 0) blocks.push(paragraph.create(null, child.content));
  });
  const [first = paragraph.create(), ...rest] = blocks;
  // A table in the callout's place is refused by the save, so it keeps its own key.
  const kept =
    hasId(first.attrs.blockId) || first.type.name === "table"
      ? first
      : first.type.create(
          { ...first.attrs, key: callout.attrs.key, blockId: callout.attrs.blockId },
          first.content,
          first.marks,
        );
  blocks.splice(0, blocks.length, kept, ...rest);
  const tr = closeHistory(state.tr).replaceWith(position, position + callout.nodeSize, blocks);
  tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1)));
  return tr.scrollIntoView();
}
