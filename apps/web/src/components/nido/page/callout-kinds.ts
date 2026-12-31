import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { hasId } from "./page-keys";
import { LIST_TYPES } from "./page-schema";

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
 * Return the body with any nonempty title as the first paragraph. For an empty callout, return one
 * empty paragraph.
 */
export function calloutLines(callout: ProseMirrorNode): ProseMirrorNode[] {
  const { paragraph } = callout.type.schema.nodes;
  const lines = callout.children.flatMap((child) => {
    if (child.type.name !== "calloutTitle") return [child];
    return child.content.size > 0 ? [paragraph!.create(null, child.content)] : [];
  });
  return lines.length > 0 ? lines : [paragraph!.create()];
}

/** These prefixes can start a list or link definition when the paragraph leaves the callout. */
const NEEDS_ESCAPE = /^(?:(?:\d{1,9}[.)]|[-+*])(?:\s|$)|\[)/u;

/**
 * A line such as “3. Boxes” can be plain text below the callout marker but start a list on its own.
 * Clear the first body paragraph's key and range so the writer can escape the prefix. Keep them if
 * the paragraph has its own ID.
 */
export function linesOutside(callout: ProseMirrorNode): ProseMirrorNode[] {
  const under = callout.children.find((child) => child.type.name !== "calloutTitle");
  return calloutLines(callout).map((line) =>
    line === under &&
    line.type.name === "paragraph" &&
    !hasId(line.attrs.blockId) &&
    NEEDS_ESCAPE.test(line.textContent)
      ? line.type.create({ ...line.attrs, key: null, range: null }, line.content)
      : line,
  );
}

/**
 * Turn the whole callout into a quote, with the title first if present. Keep the callout's key and
 * ID so the save updates the same block.
 */
export function turnIntoQuote(state: EditorState, position: number): Transaction {
  const callout = state.doc.nodeAt(position);
  const quote = state.schema.nodes.blockquote;
  if (callout === null || quote === undefined) return state.tr;
  const { key, blockId } = callout.attrs;
  const made = quote.create({ key, blockId }, linesOutside(callout));
  return state.tr.replaceWith(position, position + callout.nodeSize, made);
}

/** The block the cursor turns into a note from: the whole list it's in, or the quote around it. */
function turningBlock(state: EditorState): number {
  const { $from } = state.selection;
  if ($from.parent.type.name === "heading") return $from.depth;
  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (LIST_TYPES.includes(name)) {
      // A list inside a list item moves with the list around it.
      let whole = depth;
      while (whole > 2 && LIST_TYPES.includes($from.node(whole - 2).type.name)) whole -= 2;
      return whole;
    }
    if (name === "blockquote") return depth;
  }
  return $from.depth;
}

/**
 * A block's body as a note: none for a heading, whose words are the title; a quote's lines, with
 * their keys; or a paragraph or list as a new block in it, as the note takes its key.
 */
function bodyOf(block: ProseMirrorNode): readonly ProseMirrorNode[] {
  if (block.type.name === "heading") return [];
  if (block.type.name === "blockquote") return block.children;
  return [
    block.type.create({ ...block.attrs, key: null, blockId: null }, block.content, block.marks),
  ];
}

/**
 * The block with the cursor as a note in its place, from the phone bar's block-type list: a
 * paragraph's text, a quote's lines or a whole list as the body, under an empty title, or a
 * heading's words as the title. The note takes the block's key and ID, so the save sends it as the
 * same block and its ID line stays; a quote's lines and a list's items keep their keys. The cursor
 * stays in the same text. One undo restores the original block. Pass `depth` to choose which block
 * around the cursor becomes a callout.
 */
export function turnIntoCallout(state: EditorState, depth = turningBlock(state)): Transaction {
  const { $from } = state.selection;
  const { callout, calloutTitle, blockquote, heading } = state.schema.nodes;
  if (callout === undefined || calloutTitle === undefined) return state.tr;
  const block = $from.node(depth);
  const at = $from.before(depth);
  const { key, blockId } = block.attrs;
  const title = calloutTitle.create(null, block.type === heading ? block.content : undefined);
  const note = callout.create({ kind: "note", key, blockId }, [title, ...bodyOf(block)]);
  const tr = closeHistory(state.tr).replaceWith(at, at + block.nodeSize, note);
  // A heading's words move one place in, into the title; the rest two, past the empty title, and a
  // paragraph or list one more, into its own block.
  const moved = block.type === heading ? 1 : block.type === blockquote ? 2 : 3;
  return tr.setSelection(TextSelection.create(tr.doc, $from.pos + moved)).scrollIntoView();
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
  if (callout === null) return state.tr;
  const [first, ...rest] = linesOutside(callout);
  if (first === undefined) return state.tr;
  // A table in the callout's place is refused by the save, so it keeps its own key.
  const kept =
    hasId(first.attrs.blockId) || first.type.name === "table"
      ? first
      : first.type.create(
          { ...first.attrs, key: callout.attrs.key, blockId: callout.attrs.blockId },
          first.content,
          first.marks,
        );
  const end = position + callout.nodeSize;
  const tr = closeHistory(state.tr).replaceWith(position, end, [kept, ...rest]);
  tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1)));
  return tr.scrollIntoView();
}
