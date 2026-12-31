import { TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useInPanel } from "../in-panel";
import { useCommandShortcuts } from "../keyboard-shortcuts";
import {
  useFindAgainKeys,
  useMatchAboveKeyboard,
  usePhoneSearchSlot,
  useRoomForBar,
  type QuickSearchState,
} from "../QuickSearch";
import { afterPropertyEdit } from "../properties/after-property-edit";
import { openSearch, shownViews } from "../source-search";
import { caretUnread } from "./code-view";
import {
  clearFound,
  findInPage,
  foundIn,
  pickedText,
  showCurrentMatch,
  stepMatch,
} from "./find-marks";
import { scrollerOf } from "./pair-scroll";

/** Wait for a pause in typing so we don’t search the whole page on every keystroke. */
const TYPING_PAUSE = 200;

/** Highlight matches without moving the cursor while search is open. */
export function useFindInPage(editor: Editor, enabled: boolean): QuickSearchState {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const fieldRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** Return focus here when search closes on desktop. */
  const opener = useRef<Element | null>(null);
  const inOpenersPlace = useRef<() => HTMLElement | null>(() => null);
  /** Showing a match when search opens isn’t enough to select it when search closes. */
  const atMatch = useRef(false);
  const inPanel = useInPanel();
  const phoneSlot = usePhoneSearchSlot();
  const { matches, current } = useSyncExternalStore(
    (change) => {
      editor.on("transaction", change);
      return () => void editor.off("transaction", change);
    },
    () => foundIn(editor.state),
  );

  function find(words: string, start?: number) {
    setQuery(words);
    findInPage(editor.view, words, start);
    showCurrentMatch(editor.view);
  }

  const show = useEffectEvent(() => {
    const { state, view } = editor;
    // Use a short, single-line selection or reuse the last search.
    const picked = view.hasFocus() ? pickedText(state) : "";
    if (!open) {
      opener.current = document.activeElement;
      inOpenersPlace.current = afterPropertyEdit(opener.current);
      atMatch.current = false;
    }
    // Render the field now so we can focus it during the tap and open the phone keyboard.
    flushSync(() => {
      setOpen(true);
      if (picked !== "") find(picked, state.selection.from);
      else find(query);
    });
    fieldRef.current?.focus();
    fieldRef.current?.select();
  });
  useEffect(() => {
    if (!enabled) return;
    const { dom } = editor.view;
    shownViews.set(dom, { inPanel, open: () => show() });
    return () => void shownViews.delete(dom);
  }, [editor, inPanel, enabled]);
  useCommandShortcuts({ "source.search": () => openSearch(document.activeElement) });

  useEffect(() => {
    const { dom } = editor.view;
    const returned = () => {
      atMatch.current = false;
      opener.current = dom;
    };
    // F3 can leave the page focused, so clicking or typing there won’t trigger another focus event.
    const changed = ({ transaction }: { transaction: Transaction }) => {
      if (editor.view.hasFocus() && (transaction.docChanged || transaction.selectionSet))
        returned();
    };
    editor.on("focus", returned);
    editor.on("transaction", changed);
    dom.addEventListener("pointerdown", returned);
    return () => {
      editor.off("focus", returned);
      editor.off("transaction", changed);
      dom.removeEventListener("pointerdown", returned);
    };
  }, [editor]);

  const step = (previous: boolean) => {
    if (!open || query === "") return show();
    stepMatch(editor.view, previous);
    showCurrentMatch(editor.view);
    atMatch.current = true;
  };
  useFindAgainKeys(
    () => (enabled ? [editor.view.dom, barRef.current, phoneSlot] : []),
    inPanel || !enabled,
    step,
  );

  const scrollArea = () => {
    const area = scrollerOf(editor.view.dom);
    return area instanceof HTMLElement ? area : null;
  };
  useRoomForBar(open, barRef, scrollArea);

  // Wait for composition to finish and the editor to read the cursor position.
  // Redrawing highlights too soon can interrupt typing or move the cursor back.
  const again = useEffectEvent(() => findInPage(editor.view, query));
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (editor.isDestroyed) return;
        if (editor.view.composing || caretUnread(editor.view)) later();
        else again();
      }, TYPING_PAUSE);
    };
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) later();
    };
    editor.on("transaction", changed);
    return () => {
      clearTimeout(timer);
      editor.off("transaction", changed);
    };
  }, [editor, open]);

  const [area, setArea] = useState<HTMLElement | null>(null);
  const findArea = useEffectEvent(scrollArea);
  useEffect(() => setArea(open ? findArea() : null), [editor, open]);
  useMatchAboveKeyboard(area, fieldRef, () => showCurrentMatch(editor.view, "nearest"));

  return {
    open,
    state: query === "" ? "typing" : matches.length === 0 ? "none" : "matches",
    current: matches.length === 0 ? 0 : current + 1,
    total: matches.length,
    query,
    fieldRef,
    barRef,
    onQuery: (words) => {
      find(words);
      atMatch.current = true;
    },
    step,
    close: () => {
      const { view } = editor;
      const back = opener.current;
      const match = atMatch.current && editor.isEditable ? matches[current] : undefined;
      opener.current = null;
      setOpen(false);
      clearFound(view);
      // On phones, focusing the page would open the keyboard again.
      if (phoneSlot) return;
      if (match) {
        // Select the match so typing replaces it.
        const { doc, tr } = view.state;
        view.dispatch(tr.setSelection(TextSelection.create(doc, match.from, match.to)));
        view.focus();
      } else if (back === view.dom) view.focus();
      else if (back instanceof HTMLElement) {
        const target = back.isConnected ? back : inOpenersPlace.current();
        if (target) target.focus({ preventScroll: true });
        else view.focus();
      }
    },
  };
}
