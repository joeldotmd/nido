import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";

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
