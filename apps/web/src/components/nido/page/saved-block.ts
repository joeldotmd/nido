import type { BlockRun } from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import type { SaveQueue, SaveTarget } from "../save-queue";
import { isOneBlock } from "./block-actions";
import { pickedBlocks } from "./block-handle";
import { coreKey, generationOf, type PageStart } from "./page-save";
import { keyOf } from "./tiptap-to-page-blocks";
import { pageSaveQueues } from "./use-page-saving";

/** The saved page text and revision, plus the selected block's position in that revision. */
export type SavedBlock = { revision: string; text: string; blocks: BlockRun };

/** The place of the block with `key`, such as `b3.1`: the second block in `b3`. */
export function runOf(key: string): BlockRun {
  const dot = key.lastIndexOf(".");
  const index = Number(key.slice(dot < 0 ? 1 : dot + 1));
  return { parent: dot < 0 ? null : key.slice(0, dot), from: index, to: index + 1 };
}

/** The first block with `key` in `doc`. */
function blockWithKey(doc: ProseMirrorNode, key: string): ProseMirrorNode | null {
  let found: ProseMirrorNode | null = null;
  doc.descendants((node) => {
    if (found === null && keyOf(node) === key) found = node;
    return found === null;
  });
  return found;
}

/**
 * Return the selection only when the editor's block keys match the saved revision. Return null
 * while a save or refresh is pending.
 */
export function savedBlockNow(
  editor: Editor,
  queue: SaveQueue<ProseMirrorNode, PageStart>,
): SavedBlock | null {
  if (editor.isDestroyed || queue.getState().waiting) return null;
  const { start } = queue;
  // After a merge, wait for the editor to reload the saved text.
  if (start.answer !== null && start.answer.revision !== start.revision) return null;
  const picked = pickedBlocks(editor.state);
  if (picked === null || !isOneBlock(editor.state, picked)) return null;
  const node = editor.state.doc.nodeAt(picked.from);
  const key = node === null ? null : keyOf(node);
  if (node === null || key === null || generationOf(key) !== start.generation) return null;
  // A newly split block can share the original key until the next save. Check the text too.
  if (blockWithKey(start.doc, key)?.textContent !== node.textContent) return null;
  return { revision: start.revision, text: start.text, blocks: runOf(coreKey(key)) };
}

/** Allow time for save retries and the typing delay that follows them. */
const WAIT_MS = 10_000;

/**
 * Save pending edits and locate the selected block in the saved revision. Return null if the save
 * fails, the selection disappears, or the wait times out.
 */
export function savedBlock(editor: Editor, target: SaveTarget): Promise<SavedBlock | null> {
  const queue = pageSaveQueues.get(target);
  if (!queue) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (block: SavedBlock | null) => {
      clearTimeout(timer);
      stop();
      editor.off("transaction", check);
      editor.off("destroy", check);
      resolve(block);
    };
    const check = () => {
      if (editor.isDestroyed || pickedBlocks(editor.state) === null) return done(null);
      const now = savedBlockNow(editor, queue);
      if (now !== null) return done(now);
      const { status, sending } = queue.getState();
      if (status === "not-saved" && !sending) done(null);
    };
    const timer = setTimeout(() => done(null), WAIT_MS);
    const stop = queue.subscribe(check);
    editor.on("transaction", check);
    editor.on("destroy", check);
    queue.saveNow();
    check();
  });
}
