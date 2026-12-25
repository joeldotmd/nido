import { UiIcon, type PopoverAnchor } from "@nido/ui";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SourcePicker } from "./SourcePicker";
import {
  choiceOf,
  languagesLoaded,
  loadLanguages,
  sourceBlockKind,
  switchKind,
  type SourceChoice,
} from "./source-kinds";

/** A label element that opens the picker, if `target` is in one. */
const pickLabel = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>(".nido-source-kind[data-pick]") : null;

/** Where the block whose label is `label` starts in the editor's document. */
function blockOf(view: EditorView, label: HTMLElement): number | null {
  const block = label.parentElement;
  let found: number | null = null;
  view.state.doc.descendants((node, position) => {
    if (found !== null) return false;
    if (sourceBlockKind(node) !== null && view.nodeDOM(position) === block) found = position;
    return found === null;
  });
  return found;
}

const picking = new PluginKey<number | null>("nidoSourcePicking");

/**
 * Follows the block whose picker is open through edits, so its label stays tinted (`data-picking`).
 * Set it with the meta `picking`: a position, or null.
 */
const pickingPlugin = () =>
  new Plugin<number | null>({
    key: picking,
    state: {
      init: () => null,
      apply(tr, position) {
        const set: unknown = tr.getMeta(picking);
        if (set === null || typeof set === "number") return set;
        if (position === null) return null;
        const mapped = tr.mapping.mapResult(position);
        return mapped.deleted ? null : mapped.pos;
      },
    },
    props: {
      decorations(state) {
        const position = picking.getState(state);
        const node =
          position === null || position === undefined ? null : state.doc.nodeAt(position);
        if (position === null || position === undefined || node === null) return null;
        return DecorationSet.create(state.doc, [
          Decoration.node(position, position + node.nodeSize, { "data-picking": "" }),
        ]);
      },
    },
  });

/** The open picker: where it's drawn, the block's kind, its label, and whether keys opened it. */
interface Open {
  anchor: PopoverAnchor;
  current: SourceChoice | null;
  label(): HTMLElement | null;
  keys: boolean;
}

/**
 * Opens `SourcePicker` under a code block's or a closed fence's label. A pick switches the block in
 * one undo step, keeping its text, key and ID (`switchKind`). It also draws the labels' chevron
 * once, as the mask `--nido-pick-chevron`.
 */
export function SourcePickerHost({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState<Open | null>(null);
  const chevron = useRef<HTMLSpanElement>(null);

  // The chevron, as the icon the dropdown role has now, whatever icons are chosen.
  useLayoutEffect(() => {
    const drawn = chevron.current;
    if (drawn === null) return;
    const dom = editor.view.dom;
    const set = () => {
      const svg = drawn.querySelector("svg");
      if (svg === null) return;
      const markup = new XMLSerializer().serializeToString(svg);
      dom.style.setProperty(
        "--nido-pick-chevron",
        `url("data:image/svg+xml,${encodeURIComponent(markup)}")`,
      );
    };
    set();
    // An icon from the icon data files draws once it has loaded.
    const changes = new MutationObserver(set);
    changes.observe(drawn, { childList: true, subtree: true, attributes: true });
    return () => changes.disconnect();
  }, [editor]);

  useEffect(() => {
    const plugin = pickingPlugin();
    editor.registerPlugin(plugin);
    const dom = editor.view.dom;
    // The label takes no caret, and a tap on it opens no keyboard.
    const down = (event: MouseEvent) => {
      if (editor.isEditable && pickLabel(event.target)) event.preventDefault();
    };
    const openAt = (label: HTMLElement) => {
      // Cancel a delayed open if content, selection or focus changed while languages loaded.
      // Otherwise the picker could steal typing.
      if (!languagesLoaded()) {
        const asked = editor.state;
        const focus = document.activeElement;
        loadLanguages().then(
          () => {
            const now = editor.isDestroyed ? null : editor.state;
            const same =
              now !== null &&
              now.doc.eq(asked.doc) &&
              now.selection.eq(asked.selection) &&
              document.activeElement === focus;
            if (same && label.isConnected) openAt(label);
          },
          () => undefined,
        );
        return;
      }
      const position = blockOf(editor.view, label);
      const node = position === null ? null : editor.state.doc.nodeAt(position);
      const kind = node ? sourceBlockKind(node) : null;
      if (kind === null) return;
      editor.view.dispatch(editor.state.tr.setMeta(picking, position));
      // Measured at the block's label as it is now: colors coming in can draw the block anew.
      const shown = () => {
        const at = picking.getState(editor.state);
        const block = at === null || at === undefined ? null : editor.view.nodeDOM(at);
        return block instanceof HTMLElement
          ? block.querySelector<HTMLElement>(".nido-source-kind")
          : null;
      };
      const anchor = {
        contextElement: dom,
        getBoundingClientRect: () => (shown() ?? label).getBoundingClientRect(),
      };
      setOpen({
        anchor,
        current: choiceOf(kind),
        label: shown,
        keys: label === document.activeElement,
      });
    };
    const click = (event: MouseEvent) => {
      const label = pickLabel(event.target);
      if (label === null || !editor.isEditable) return;
      event.preventDefault();
      openAt(label);
    };
    // Enter or Space on a focused label, before the editor takes the key.
    const key = (event: KeyboardEvent) => {
      const label = pickLabel(event.target);
      if (label === null || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      event.stopPropagation();
      if (editor.isEditable) openAt(label);
    };
    dom.addEventListener("mousedown", down);
    dom.addEventListener("click", click);
    dom.addEventListener("keydown", key, true);
    return () => {
      dom.removeEventListener("keydown", key, true);
      dom.removeEventListener("mousedown", down);
      dom.removeEventListener("click", click);
      if (!editor.isDestroyed) editor.unregisterPlugin(picking);
    };
  }, [editor]);

  // Its label says the picker is open, also one drawn anew meanwhile.
  useEffect(() => {
    if (open === null) return;
    let marked: HTMLElement | null = null;
    const mark = () => {
      const label = open.label();
      if (label === null || label === marked || !label.hasAttribute("aria-expanded")) return;
      label.setAttribute("aria-expanded", "true");
      marked = label;
    };
    mark();
    editor.on("transaction", mark);
    return () => {
      editor.off("transaction", mark);
      marked?.setAttribute("aria-expanded", "false");
    };
  }, [editor, open]);

  function close() {
    setOpen(null);
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(picking, null));
  }

  /** Closed with nothing picked: opened from the keys, the focus goes back to the label. */
  function dismiss() {
    const label = open?.keys ? open.label() : null;
    const focus = document.activeElement;
    close();
    // Unless a press outside put it somewhere else.
    const lost = focus === null || focus === document.body || focus.closest("[data-slot=popover]");
    if (label !== null && lost) label.focus();
  }

  function pick(choice: SourceChoice) {
    const position = picking.getState(editor.state) ?? null;
    close();
    if (position === null) return;
    const tr = switchKind(editor.state, position, choice);
    // The cursor goes to the start of the block's text.
    tr.setSelection(TextSelection.create(tr.doc, position + 1));
    editor.view.dispatch(tr);
    editor.view.focus();
  }

  return (
    <>
      <span ref={chevron} hidden>
        <UiIcon icon="ui.dropdown.indicator" size={12} />
      </span>
      {open ? (
        <SourcePicker anchor={open.anchor} current={open.current} onPick={pick} onClose={dismiss} />
      ) : null}
    </>
  );
}
