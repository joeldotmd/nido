import { toast, type ToastChoice } from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useEffect } from "react";
import { askPair, dropPair, keepEdit, keptPairsKey, pairsOf } from "./kept-pairs";
import {
  BOTH_VERSIONS_SAVED,
  EDITED_ELSEWHERE,
  EDITED_ROW_ELSEWHERE,
  KEEP_MY_EDIT,
  KEEP_OTHER_EDIT,
} from "./save-sentences";

/** What a kept pair's toast is shown with. */
export type PairToastOptions = {
  id: string;
  title: string;
  description: string;
  type: "choice";
  timeout: 0;
  data: { choices: ToastChoice[]; onPoint: (on: boolean) => void };
  onClose: () => void;
};

/** The part of the toast manager the pairs use. */
export type PairToastManager = {
  add: (options: PairToastOptions) => string;
  close: (id: string) => void;
};

let pages = 0;

/**
 * One toast per pair, the front pair's added last so it's in front. "Keep my edit" and "Keep other
 * edit" remove the other side; closing a toast only drops its pair's marks, and a pair that goes
 * closes its toast. Pointing at a toast, or focus inside it, lends its pair the border. Returns a
 * stop that closes every toast, as leaving the Page does.
 */
export function watchPairToasts(editor: Editor, toasts: PairToastManager): () => void {
  const page = ++pages;
  /** The toast of each pair shown, by the pair. */
  const shown = new Map<number, string>();

  const dispatch = (
    make: (state: Editor["state"]) => Parameters<Editor["view"]["dispatch"]>[0] | null,
  ) => {
    if (editor.isDestroyed) return;
    const transaction = make(editor.state);
    if (transaction) editor.view.dispatch(transaction);
  };

  /** Whether a pair is of table rows, which its toast calls a row. */
  const rowsOnly = (id: number) => {
    const pair = pairsOf(editor.state).find((shown) => shown.id === id);
    return (
      pair !== undefined &&
      [...pair.theirs, ...pair.mine].every(
        (at) => editor.state.doc.nodeAt(at)?.type.name === "tableRow",
      )
    );
  };

  const optionsFor = (id: number): PairToastOptions => ({
    id: `kept-pair-${page}-${id}`,
    title: BOTH_VERSIONS_SAVED,
    description: rowsOnly(id) ? EDITED_ROW_ELSEWHERE : EDITED_ELSEWHERE,
    type: "choice",
    timeout: 0,
    data: {
      choices: [
        { label: KEEP_MY_EDIT, onClick: () => dispatch((state) => keepEdit(state, id, "mine")) },
        {
          label: KEEP_OTHER_EDIT,
          onClick: () => dispatch((state) => keepEdit(state, id, "theirs")),
        },
      ],
      onPoint: (on) =>
        dispatch((state) => {
          if (on) return askPair(state.tr, id);
          return keptPairsKey.getState(state)?.pointed === id ? askPair(state.tr, null) : null;
        }),
    },
    onClose: () => {
      if (!shown.delete(id)) return;
      dispatch((state) => dropPair(state.tr, id));
    },
  });

  const sync = () => {
    if (editor.isDestroyed) return;
    const pairs = pairsOf(editor.state).map((pair) => pair.id);
    for (const [id, toastId] of shown) {
      if (pairs.includes(id)) continue;
      shown.delete(id);
      toasts.close(toastId);
    }
    // New pairs from the back of the order to the front, so the front one is added last.
    for (const id of [...pairs].reverse()) {
      if (shown.has(id)) continue;
      const options = optionsFor(id);
      shown.set(id, options.id);
      toasts.add(options);
    }
  };

  sync();
  editor.on("transaction", sync);
  return () => {
    editor.off("transaction", sync);
    for (const toastId of shown.values()) toasts.close(toastId);
    shown.clear();
  };
}

/** The toasts of `editor`'s kept pairs, while the Page view is open. */
export function useKeptPairToasts(editor: Editor) {
  useEffect(() => watchPairToasts(editor, toast), [editor]);
}
