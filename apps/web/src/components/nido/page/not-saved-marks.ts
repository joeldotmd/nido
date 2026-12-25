import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { RefusedBlock } from "./page-save";

type Reason = RefusedBlock["reason"];

/**
 * Marks blocks Core refused with a tinted band (`.nido-not-saved` in `globals.css`) and a tag from
 * `NotSavedTags`: "Conflict" when the edit no longer fits the file, "Not saved" when Core's safety
 * check refused it. Marks follow their blocks and go when they're set again or cleared, as a save
 * that goes through does.
 */
export const notSavedMarksKey = new PluginKey<DecorationSet>("nidoNotSavedMarks");

type Meta = { mark: RefusedBlock[] } | { clear: true };

const isRefusedBlock = (value: unknown): value is RefusedBlock =>
  typeof value === "object" &&
  value !== null &&
  "nodes" in value &&
  Array.isArray(value.nodes) &&
  value.nodes.every((node) => node instanceof ProseMirrorNode) &&
  "reason" in value &&
  (value.reason === "malformed" || value.reason === "changes-other-text");

/** A transaction's meta for the marks, read without trusting its shape. */
function metaOf(transaction: Transaction): Meta | null {
  const meta: unknown = transaction.getMeta(notSavedMarksKey);
  if (typeof meta !== "object" || meta === null) return null;
  if ("clear" in meta) return { clear: true };
  if ("mark" in meta && Array.isArray(meta.mark)) {
    return { mark: meta.mark.filter(isRefusedBlock) };
  }
  return null;
}

export const notSavedMarks = () =>
  new Plugin<DecorationSet>({
    key: notSavedMarksKey,
    state: {
      init: () => DecorationSet.empty,
      apply(transaction, marks) {
        const meta = metaOf(transaction);
        if (meta && "clear" in meta) return DecorationSet.empty;
        if (meta && "mark" in meta) return marksFor(transaction.doc, meta.mark);
        return marks.map(transaction.mapping, transaction.doc);
      },
    },
    props: {
      decorations: (state) => notSavedMarksKey.getState(state),
    },
  });

/** Node marks on each refused block that `doc` still holds, found by the node itself. */
function marksFor(doc: ProseMirrorNode, refused: RefusedBlock[]): DecorationSet {
  const wanted = new Map<ProseMirrorNode, Reason>();
  for (const { nodes, reason } of refused) for (const node of nodes) wanted.set(node, reason);
  const found: Decoration[] = [];
  doc.descendants((node, position) => {
    const reason = wanted.get(node);
    if (reason === undefined) return true;
    found.push(
      Decoration.node(position, position + node.nodeSize, { class: "nido-not-saved" }, {
        reason,
      } satisfies { reason: Reason }),
    );
    return false;
  });
  return DecorationSet.create(doc, found);
}

/** Marks the blocks Core refused, each with why, in place of any marks there were. */
export const markNotSaved = (state: EditorState, refused: RefusedBlock[]): Transaction =>
  state.tr
    .setMeta(notSavedMarksKey, { mark: refused } satisfies Meta)
    .setMeta("addToHistory", false);

/** Clears every mark. */
export const clearNotSaved = (state: EditorState): Transaction =>
  state.tr.setMeta(notSavedMarksKey, { clear: true } satisfies Meta).setMeta("addToHistory", false);

/** How many blocks are marked now. */
export const notSavedCount = (state: EditorState) =>
  notSavedMarksKey.getState(state)?.find().length ?? 0;

/** Each marked block's position, and why Core refused it, in document order. */
export const notSavedBlocks = (state: EditorState): { position: number; reason: Reason }[] =>
  (notSavedMarksKey.getState(state)?.find() ?? [])
    .map((mark): { position: number; reason: Reason } => {
      const spec: unknown = mark.spec;
      const reason =
        typeof spec === "object" && spec !== null && "reason" in spec && spec.reason === "malformed"
          ? "malformed"
          : "changes-other-text";
      return { position: mark.from, reason };
    })
    // `find` gives a block's marks before the marks inside it, such as a list's items.
    .sort((a, b) => a.position - b.position);
