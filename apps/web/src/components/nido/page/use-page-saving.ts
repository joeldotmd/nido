import type { PageDocument } from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Editor, JSONContent } from "@tiptap/react";
import { toast } from "@nido/ui";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { readPageDocument, savePageEdits } from "@/api/content-queries";
import {
  PartialSave,
  SaveQueue,
  SaveQueues,
  type SaveStatus,
  type SaveTarget,
} from "../save-queue";
import {
  clearNotSaved,
  markNotSaved,
  notSavedCount,
  notSavedMarks,
  notSavedMarksKey,
} from "./not-saved-marks";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import {
  PageRefusal,
  pairsNotMarkable,
  relabel,
  savePage,
  startOf,
  type PageSaveIo,
  type PageStart,
} from "./page-save";
import { keptPairs, keptPairsKey, markPairs } from "./kept-pairs";
import { leavingPage, pageSaveNames, retryingHeld, savingAnyway } from "./page-save-alerts";
import {
  blocksWithKeys,
  highlight,
  outsideChanges,
  outsideChangesKey,
  outsidePairs,
  replaceChanged,
  rowsReported,
  type TableRows,
} from "./outside-changes";
import { relink } from "./page-relink";
import { FROM_CORE } from "./page-typing";
import { keptNotShown, retryWhen } from "./save-sentences";
import { keyOf } from "./tiptap-to-page-blocks";

/** How long typing pauses before a save's answer counts the keys again. */
export const TYPING_PAUSE_MS = 500;

/** Every open Page's saves, kept while Nido is open, so they go on after the view is gone. */
export const pageSaveQueues = new SaveQueues<ProseMirrorNode, PageStart>();

/** The save status of `target`'s Page, or null while nothing has opened it for typing. */
export function usePageSaveStatus(target: SaveTarget | null): SaveStatus | null {
  const queue = useSyncExternalStore(pageSaveQueues.subscribe, () =>
    target === null ? null : pageSaveQueues.get(target),
  );
  return useSyncExternalStore(
    (listener) => queue?.subscribe(listener) ?? (() => {}),
    () => queue?.getState().status ?? null,
  );
}

/** What a Page view needs to save: its document as read, where the file is, and a way to read it again. */
export type PageSaving = {
  document: PageDocument;
  target: SaveTarget;
  /** The Page's name, as its title shows it, for its failed-save toast. */
  name: string;
  /** Reads the Page again, past the cache. */
  readAgain(): void;
  /** When the shown document was read; a read asked for later is newer than it. */
  readAt: number;
  links: PageLinks;
};

const io = (links: PageLinks): PageSaveIo => ({
  // A save sent as the page is hidden or left outlives it, as far as the browser lets it.
  send: (nestId, body) => savePageEdits(nestId, body, { keepalive: leavingPage() }),
  read: readPageDocument,
  toEditor: (document, schema) => schema.nodeFromJSON(pageDocumentToTiptap(document, links)),
});

/**
 * Puts Core's document in the editor, outside undo: the `first` one whole, later ones only where
 * they differ (`replaceChanged`). Blocks that came in, and those Core kept (`kept`, `tableRows`),
 * are highlighted; kept pairs (`keptBoth`, `tableRows`) are marked instead. The cursor keeps its
 * block and offset. After the first document, what Core doesn't know yet stays too: an empty
 * paragraph the cursor is in, which no save sends, and a block selected as a whole.
 */
function take(
  editor: Editor,
  content: JSONContent,
  {
    first = false,
    kept = new Set<string>(),
    keptBoth = [],
    tableRows = [],
  }: {
    first?: boolean;
    kept?: ReadonlySet<string>;
    keptBoth?: readonly { theirs: string[]; mine: string[] }[];
    tableRows?: TableRows;
  } = {},
): void {
  const { state } = editor;
  const doc = state.schema.nodeFromJSON(content);
  const { selection } = state;
  const { $from } = selection;
  const index = $from.depth > 0 ? $from.index(0) : $from.index(0);
  const offset = $from.depth > 0 ? $from.parentOffset : 0;
  // A new empty paragraph has no key, or shares the key of the block Enter split it from. The
  // editor's first document, one empty paragraph, isn't kept.
  const key = $from.depth === 1 ? keyOf($from.parent) : null;
  let holders = 0;
  if (key !== null) {
    state.doc.forEach((block) => {
      if (keyOf(block) === key) holders++;
    });
  }
  const emptyHere =
    !first &&
    selection.empty &&
    $from.depth === 1 &&
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0 &&
    (key === null || holders > 1);
  const selected =
    selection instanceof NodeSelection && selection.$from.depth === 0
      ? { index: selection.$from.index(0), type: selection.node.type }
      : null;
  const transaction = state.tr;
  // The empty paragraph is set aside, and goes back after the block it followed.
  if (emptyHere) transaction.delete($from.before(1), $from.after(1));
  const came = first ? null : replaceChanged(transaction, doc);
  if (came === null) transaction.replaceWith(0, transaction.doc.content.size, doc.content);
  const replaced = transaction.steps.length;
  const before = (at: number) => {
    let position = 0;
    for (let child = 0; child < at; child++) position += transaction.doc.child(child).nodeSize;
    return position;
  };
  if (emptyHere) {
    // It goes after the block it followed, found in Core's document by content, nearest its old
    // place. With no such block, it keeps its old place among the blocks.
    const followed = index > 0 ? state.doc.child(index - 1) : null;
    let at = Math.min(index, transaction.doc.childCount);
    if (followed !== null) {
      let nearest: number | null = null;
      transaction.doc.forEach((block, _offset, child) => {
        if (block.type !== followed.type || !block.content.eq(followed.content)) return;
        if (nearest === null || Math.abs(child - (index - 1)) < Math.abs(nearest - (index - 1))) {
          nearest = child;
        }
      });
      if (nearest !== null) at = nearest + 1;
    }
    const position = before(at);
    transaction.insert(position, state.schema.nodes.paragraph!.create());
    transaction.setSelection(TextSelection.create(transaction.doc, position + 1));
  } else if (came !== null) {
    // `replaceChanged` kept the selection, or put the cursor back in its block's place.
  } else if (selected && transaction.doc.maybeChild(selected.index)?.type === selected.type) {
    transaction.setSelection(NodeSelection.create(transaction.doc, before(selected.index)));
  } else if (transaction.doc.childCount > 0) {
    // The cursor goes back into the block at its place, as near its offset as the block allows.
    const at = Math.min(index, transaction.doc.childCount - 1);
    const block = transaction.doc.child(at);
    if (block.isTextblock) {
      const inside = before(at) + 1 + Math.min(offset, block.content.size);
      transaction.setSelection(TextSelection.create(transaction.doc, inside));
    }
  }
  if (!first) {
    // The blocks that came in, and those Core kept, also when the whole document was replaced.
    const after = transaction.mapping.slice(replaced);
    const places = (came ?? []).map((at) => after.map(at));
    for (const at of blocksWithKeys(transaction.doc, kept)) {
      if (!places.includes(at)) places.push(at);
    }
    const rows = rowsReported(transaction.doc, tableRows);
    for (const at of rows.kept) if (!places.includes(at)) places.push(at);
    // A pair's blocks are marked as the pair, not highlighted, nor anything inside them.
    const pairs = [
      ...keptBoth.map(({ theirs, mine }) => ({
        theirs: blocksWithKeys(transaction.doc, new Set(theirs)),
        mine: blocksWithKeys(transaction.doc, new Set(mine)),
      })),
      ...rows.pairs,
    ];
    highlight(transaction, outsidePairs(transaction.doc, places, pairs));
    markPairs(transaction, pairs);
  }
  editor.view.dispatch(transaction.setMeta(FROM_CORE, true).setMeta("addToHistory", false));
}

/**
 * Puts the cursor back in its block at its offset after `transaction` replaced the block with
 * Core's reading of it, as a typed web address comes back a link: mapped, it would land after the
 * block. Only when the blocks are as many as before, so its block is the same one, and in a table
 * the cell is still there.
 */
export function keepCursor(state: EditorState, transaction: Transaction): void {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || !$from.parent.isTextblock) return;
  if (transaction.doc.childCount !== state.doc.childCount) return;
  // Walk down by the same indexes to the cursor's block. Each node on the way, such as a table's
  // row and cell or a list's item, must be of the same kind and hold as many nodes as before.
  let node: ProseMirrorNode = transaction.doc;
  let inside = 0;
  for (let depth = 0; depth < $from.depth; depth++) {
    const index = $from.index(depth);
    if (index >= node.childCount) return;
    for (let child = 0; child < index; child++) inside += node.child(child).nodeSize;
    node = node.child(index);
    const before = $from.node(depth + 1);
    if (
      depth + 1 < $from.depth &&
      (node.type !== before.type || node.childCount !== before.childCount)
    ) {
      return;
    }
    inside += 1;
  }
  if (!node.isTextblock) return;
  inside += Math.min($from.parentOffset, node.content.size);
  if (transaction.selection.from !== inside) {
    transaction.setSelection(TextSelection.create(transaction.doc, inside));
  }
}

/** A transaction of Core's own: not typing, so it isn't saved, undone or filtered. */
const fromCore = (transaction: Transaction) =>
  transaction.setMeta(FROM_CORE, true).setMeta("addToHistory", false);

/**
 * Shows `content` in `editor` and, with `saving`, saves what's typed through the Page's queue.
 * Returns whether the Page can be typed in now.
 *
 * - The first document shown is the start, unless the queue has saved past it or still has
 *   something to save: then the Page is read again first, and can't be typed in until then.
 * - After each save the editor's keys are counted again, outside undo, and what was typed
 *   meanwhile goes to the queue again from the new start.
 * - A read at a revision the Page's own saves wrote is no change. Any other is a change from
 *   outside: with nothing unsaved it replaces what's shown; otherwise the queue saves as timed,
 *   Core merges, and the editor takes the result.
 */
export function usePageSaving(
  editor: Editor,
  content: JSONContent,
  saving: PageSaving | null,
): boolean {
  /** The editor, document and read last handled. */
  const handled = useRef<{ editor: Editor; content: JSONContent; readAt: number | null } | null>(
    null,
  );
  /** Whether the editor shows the queue's start, with what's typed since. */
  const showsStart = useRef(false);
  /** The start the editor's keys were counted in. */
  const seen = useRef<PageStart | null>(null);
  /**
   * Whether a save's answer waits for typing to pause and any composition to end. Counting the keys
   * again redraws blocks, and a block redrawn while an input method composes in it, or just before,
   * ends the composition and leaves only its first letters.
   */
  const held = useRef(false);
  /** Whether an answer that waits merged a change from outside, to take once it goes ahead. */
  const heldOutside = useRef(false);
  /** When the last change was typed. */
  const typedAt = useRef(0);
  /** Whether the editor waits to take the Page as Core now reads it. */
  const toTake = useRef(false);
  /** Whether the view asked to read the Page again since it opened. */
  const askedAgain = useRef(false);
  /** Track every message about unmarked edits so they all close when the user leaves this Page. */
  const notShownToasts = useRef(new Set<string>());
  /** The revisions the Page's own saves wrote, and the one it was read at: a read at one is no change. */
  const ownRevisions = useRef(new Set<string>());
  /** A read that came while something waited to save, whose revision may be a save's on its way. */
  const pendingRead = useRef<string | null>(null);
  /** An earlier revision of the Page's own the view read once more, to tell a late read from a file put back. */
  const confirming = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const queueKey = saving === null ? null : JSON.stringify(saving.target);

  /** Starts the queue, or starts it again, from what the editor shows now. */
  const startFromShown = (current: PageSaving, id: string) => {
    const start = startOf(
      current.document,
      editor.state.doc,
      { nestId: current.target.nestId, path: current.target.path, id },
      // The blocks of earlier reads still go back as they were read, after undo; refused blocks
      // stay left out.
      pageSaveQueues.get(current.target)?.start.written,
      pageSaveQueues.get(current.target)?.start.held,
    );
    let created = false;
    const queue: SaveQueue<ProseMirrorNode, PageStart> = pageSaveQueues.open(current.target, () => {
      created = true;
      return new SaveQueue<ProseMirrorNode, PageStart>(
        start,
        (changes, from) =>
          savePage(changes, from, queue.start, io(current.links), {
            saveAnyway: savingAnyway.has(queue),
            includeHeld: retryingHeld.delete(queue),
          }),
        { retryWhen },
      );
    });
    pageSaveNames.set(queue, current.name);
    if (!created) queue.restart(start);
    ownRevisions.current = new Set([queue.start.revision]);
    showsStart.current = true;
    seen.current = queue.start;
    held.current = false;
    heldOutside.current = false;
    toTake.current = false;
  };

  const readAt = saving?.readAt ?? null;
  const read = saving?.document ?? null;
  // A layout effect, so the first document is in place before the browser paints. It runs on the
  // document and its read time, because `saving` is new with every render.
  useLayoutEffect(() => {
    const saving = savingRef.current;
    const last = handled.current;
    const first = last?.editor !== editor;
    if (!first && last.content === content && last.readAt === readAt) return;
    handled.current = { editor, content, readAt };
    if (first) {
      take(editor, content, { first: true });
      showsStart.current = false;
    }
    // A Page Nido can't write, or one with no ID yet, is only shown. The ID is the one listed at
    // its path: a copied Page's file can hold the ID of the Page it was copied from.
    const id = saving === null ? null : saving.target.id;
    if (saving === null || id === null || !saving.document.writable) {
      if (!first) take(editor, content);
      setReady(false);
      return;
    }
    const queue = pageSaveQueues.get(saving.target);
    const state = queue?.getState();
    if (!queue || !state) {
      startFromShown(saving, id);
      setReady(true);
      return;
    }
    // A read at a revision the Page's own saves wrote, like the folder watcher's after each save,
    // is no change. The editor keeps what it shows, even while typing goes on, and no save starts.
    const own =
      saving.document.revision === state.revision ||
      ownRevisions.current.has(saving.document.revision);
    if (!first && own && showsStart.current && !toTake.current) {
      // The same file, but its links may go elsewhere now, as after a move to another folder.
      const tr = editor.state.tr;
      if (relink(tr, content)) editor.view.dispatch(fromCore(tr));
      const revision = saving.document.revision;
      if (revision === state.revision || state.waiting) {
        confirming.current = null;
        return;
      }
      // Wait for composition to end or typing to pause before showing the merged file.
      // Once the held save response is applied, the editor requests a fresh read.
      if (held.current && revision === queue.start.answer?.revision) {
        confirming.current = null;
        return;
      }
      // An earlier revision of the Page's own, with nothing waiting, is read once more. A late read
      // of an earlier save then comes back at the newest revision; a file put back to those bytes
      // comes back here again, a change from outside to take.
      if (confirming.current !== revision) {
        confirming.current = revision;
        saving.readAgain();
        return;
      }
      confirming.current = null;
    }
    if (state.waiting) {
      // Something waits to save. While typing goes on, this read may be the save on its way, whose
      // revision isn't known yet, or a change from outside; the save goes as timed and Core's
      // answer says which. A view that opens on a waiting save sends it now, a failed one again,
      // and can't be typed in until the Page is read after it.
      if (!showsStart.current) {
        queue.saveNow();
        toTake.current = true;
        setReady(false);
      } else if (saving.document.revision !== state.revision) {
        pendingRead.current = saving.document.revision;
      }
      return;
    }
    if (!own && first && !askedAgain.current) {
      // The cached document may be older than the queue's saves: the Page is read as it is first.
      askedAgain.current = true;
      saving.readAgain();
      setReady(false);
      return;
    }
    if (!first) {
      // The blocks Core kept against an edit elsewhere, when this read is of the save that did.
      const { answer, revision } = queue.start;
      const ofThatSave = (answer?.revision ?? revision) === saving.document.revision;
      take(editor, content, {
        kept: new Set(ofThatSave ? answer?.kept : undefined),
        keptBoth: ofThatSave ? answer?.keptBoth : undefined,
        tableRows: ofThatSave ? answer?.tableRows : undefined,
      });
      // If the file changed again, the saved keys belong to an older revision. Include every pair
      // in the message and leave the newer text unmarked.
      const unplaced =
        answer === null ? 0 : ofThatSave ? answer.keptBeforeUnplaced : pairsNotMarkable(answer);
      if (unplaced > 0) {
        const onPage = ofThatSave && unplaced === answer?.keptBothUnmarked;
        const toastId = toast.add({
          id: `kept-not-shown-${saving.document.revision}`,
          ...keptNotShown(unplaced, onPage),
          timeout: 0,
        });
        notShownToasts.current.add(toastId);
      }
    }
    startFromShown(saving, id);
    setReady(true);
  }, [editor, content, readAt, read, queueKey]);

  // The message doesn't name the Page. Close it on leaving so it can't be mistaken for a message
  // about the next Page.
  useEffect(
    () => () => {
      for (const shownId of notShownToasts.current) toast.close(shownId);
      notShownToasts.current.clear();
    },
    [queueKey],
  );

  // The toast names the Page as its title does now.
  const name = saving?.name;
  useEffect(() => {
    const current = savingRef.current;
    const queue = current === null ? null : pageSaveQueues.get(current.target);
    if (queue && name !== undefined) pageSaveNames.set(queue, name);
  }, [queueKey, name, ready]);

  // Blocks Core refused are marked, with a tag saying why; blocks changed elsewhere, highlighted;
  // both versions Core kept, marked as a pair.
  useEffect(() => {
    editor.registerPlugin(notSavedMarks());
    editor.registerPlugin(outsideChanges());
    editor.registerPlugin(keptPairs());
    return () => {
      if (editor.isDestroyed) return;
      editor.unregisterPlugin(notSavedMarksKey);
      editor.unregisterPlugin(outsideChangesKey);
      editor.unregisterPlugin(keptPairsKey);
    };
  }, [editor]);

  // Leaving the Page, for another tab, item or view, saves what's unsaved at once. "Save anyway"
  // ends with it, so coming back and typing asks again.
  useEffect(() => {
    const current = savingRef.current;
    if (current === null) return;
    const target = current.target;
    return () => {
      const queue = pageSaveQueues.get(target);
      if (!queue) return;
      savingAnyway.delete(queue);
      if (queue.getState().waiting) queue.saveNow();
    };
  }, [queueKey]);

  // What's typed goes to the queue; Core's own changes don't.
  useEffect(() => {
    const handle = ({ transaction }: { transaction: Transaction }) => {
      const current = savingRef.current;
      if (!transaction.docChanged || transaction.getMeta(FROM_CORE) === true || !current) return;
      typedAt.current = Date.now();
      // While a save's answer waits, the keys are still those of the start before it.
      const madeOn = held.current ? (seen.current ?? undefined) : undefined;
      pageSaveQueues.get(current.target)?.change(editor.state.doc, madeOn);
    };
    editor.on("transaction", handle);
    return () => {
      editor.off("transaction", handle);
    };
  }, [editor]);

  // A save's answer: the keys are counted again and what was typed meanwhile is handed over again;
  // or, when the Page waits to be read as Core reads it, it's read once nothing waits to save. The
  // answer waits while a character is composed and until typing pauses.
  useEffect(() => {
    const current = savingRef.current;
    const queue = current === null ? null : pageSaveQueues.get(current.target);
    if (!queue) return;
    let marked: unknown = null;
    let markWaits = false;
    /**
     * Marks the blocks a refused save had, or clears the marks once a save goes through. It runs
     * before the keys are counted again, while the editor still holds the blocks the save sent, but
     * not while a character is composed, because a mark redraws its block.
     */
    const mark = () => {
      markWaits = editor.view.composing;
      if (markWaits) return;
      const { status, error } = queue.getState();
      if (error instanceof PartialSave && error.reason instanceof PageRefusal && error !== marked) {
        marked = error;
        editor.view.dispatch(markNotSaved(editor.state, error.reason.refused));
      } else if (status === "saved" && notSavedCount(editor.state) > 0) {
        marked = null;
        editor.view.dispatch(clearNotSaved(editor.state));
      }
    };
    const answered = () => {
      mark();
      const start = queue.start;
      const last = seen.current;
      if (showsStart.current && last !== null && start !== last) {
        // Each answer's revision is the Page's own as soon as it comes, also when its keys wait. A
        // change from outside it merged is taken once it goes ahead, not under a composition.
        ownRevisions.current.add(start.revision);
        if (start.answer !== null) ownRevisions.current.add(start.answer.revision);
        if (start.answer?.fromOutside === true) heldOutside.current = true;
        const typing = TYPING_PAUSE_MS - (Date.now() - typedAt.current);
        if (editor.view.composing || typing > 0) {
          held.current = true;
          if (!editor.view.composing) later(typing);
          return;
        }
        held.current = false;
        if (heldOutside.current) toTake.current = true;
        heldOutside.current = false;
        const renames = start.renames.filter((renamed) => renamed.from >= last.generation);
        if (renames.length > 0) {
          const transaction = editor.state.tr;
          renames.forEach((renamed) => relabel(transaction, renamed, start.written, start.held));
          keepCursor(editor.state, transaction);
          editor.view.dispatch(fromCore(transaction));
        }
        seen.current = start;
        if (queue.getState().waiting) queue.change(editor.state.doc);
      }
      // A save with nothing to send gets no answer saying it merged a change. So once nothing
      // waits, a read that came meanwhile at a revision no save of the Page's wrote is a change
      // from outside, and one at an earlier revision of its own is read once more.
      const pending = pendingRead.current;
      if (pending !== null && !queue.getState().waiting) {
        pendingRead.current = null;
        if (!ownRevisions.current.has(pending)) toTake.current = true;
        else if (pending !== queue.start.revision) savingRef.current?.readAgain();
      }
      if (toTake.current && !queue.getState().waiting) savingRef.current?.readAgain();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    function later(delay: number) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (editor.isDestroyed) return;
        if (held.current) answered();
        else if (markWaits) mark();
      }, delay);
    }
    // The composed text is read from the page as the composition ends; the keys wait for typing
    // to pause after it too.
    const ended = () => later(TYPING_PAUSE_MS);
    // A composition can also end with no event, as the editor ends one left idle on Android.
    const afterTransaction = () => {
      if ((held.current || markWaits) && !editor.view.composing) later(TYPING_PAUSE_MS);
    };
    const dom = editor.view.dom;
    dom.addEventListener("compositionend", ended);
    editor.on("transaction", afterTransaction);
    const stop = queue.subscribe(() => answered());
    return () => {
      stop();
      dom.removeEventListener("compositionend", ended);
      editor.off("transaction", afterTransaction);
      clearTimeout(timer);
    };
  }, [editor, queueKey, ready]);

  const editable = ready && saving !== null && saving.document.writable;
  useEffect(() => {
    if (editor.isEditable !== editable) editor.setEditable(editable, false);
  }, [editor, editable]);
  return editable;
}
