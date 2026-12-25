import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@nido/ui";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { CALLOUT_KINDS, changeCalloutKind, turnIntoQuote } from "./callout-kinds";

/** A callout's label button, if `target` is in one. */
const kindLabel = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLElement>(".nido-callout-kind > [data-pick='menu']")
    : null;

/** Where the callout whose label is `label` starts in the editor's document. */
function calloutOf(view: EditorView, label: HTMLElement): number | null {
  const callout = label.closest("aside");
  let found: number | null = null;
  view.state.doc.descendants((node, position) => {
    if (found !== null) return false;
    if (node.type.name === "callout" && view.nodeDOM(position) === callout) found = position;
    return found === null;
  });
  return found;
}

/** The label of the callout at `position`, as the editor shows it now. */
function labelAt(view: EditorView, position: number): HTMLElement | null {
  const callout = view.nodeDOM(position);
  return callout instanceof HTMLElement
    ? callout.querySelector<HTMLElement>(".nido-callout-kind > [data-pick]")
    : null;
}

/**
 * The last menu opened. It stays after it closes, so it can finish closing and give the focus back.
 */
interface Menu {
  kind: string;
  keys: boolean;
  open: boolean;
  key: number;
}

/**
 * The kind menu a callout's label opens. No kind is checked for a callout whose kind it doesn't
 * offer. A pick changes the callout in one undo step.
 */
export function CalloutKindMenu({ editor }: { editor: Editor }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  // The callout's place through the Page's changes while the menu is open.
  const place = useRef<number | null>(null);
  // Whether a row was picked, so the focus goes into the callout once the menu has closed.
  const picked = useRef(false);

  useEffect(() => {
    const dom = editor.view.dom;
    let opened = 0;
    // The label takes no caret, and a tap on it opens no keyboard.
    const down = (event: MouseEvent) => {
      if (editor.isEditable && kindLabel(event.target)) event.preventDefault();
    };
    const openAt = (label: HTMLElement, keys: boolean) => {
      const position = calloutOf(editor.view, label);
      const node = position === null ? null : editor.state.doc.nodeAt(position);
      if (position === null || node === null) return;
      place.current = position;
      picked.current = false;
      opened += 1;
      setMenu({ kind: String(node.attrs.kind), keys, open: true, key: opened });
    };
    const click = (event: MouseEvent) => {
      const label = kindLabel(event.target);
      if (label === null || !editor.isEditable) return;
      event.preventDefault();
      openAt(label, false);
    };
    // Enter or Space on a focused label, before the editor takes the key.
    const key = (event: KeyboardEvent) => {
      const label = kindLabel(event.target);
      if (label === null || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      event.stopPropagation();
      if (editor.isEditable) openAt(label, true);
    };
    dom.addEventListener("mousedown", down);
    dom.addEventListener("click", click);
    dom.addEventListener("keydown", key, true);
    return () => {
      dom.removeEventListener("keydown", key, true);
      dom.removeEventListener("mousedown", down);
      dom.removeEventListener("click", click);
    };
  }, [editor]);

  // While open, the callout's place follows the Page's changes, and its label says it's open.
  const open = menu?.open === true;
  useEffect(() => {
    if (!open) return;
    let marked: HTMLElement | null = null;
    const mark = () => {
      const label = place.current === null ? null : labelAt(editor.view, place.current);
      if (label === marked) return;
      marked?.setAttribute("aria-expanded", "false");
      if (label?.hasAttribute("aria-expanded")) label.setAttribute("aria-expanded", "true");
      marked = label;
    };
    const follow = ({ transaction }: { transaction: Transaction }) => {
      if (place.current !== null && transaction.docChanged) {
        const mapped = transaction.mapping.mapResult(place.current);
        place.current = mapped.deleted ? null : mapped.pos;
      }
      mark();
    };
    mark();
    editor.on("transaction", follow);
    return () => {
      editor.off("transaction", follow);
      marked?.setAttribute("aria-expanded", "false");
    };
  }, [editor, open]);

  if (menu === null) return null;

  /** Runs `change` on the callout, if it's still there, and puts the cursor in it. */
  const run = (change: (state: EditorState, position: number) => Transaction) => {
    const position = place.current;
    if (position === null || editor.state.doc.nodeAt(position) === null) return;
    picked.current = true;
    const tr = change(editor.state, position);
    // The cursor goes to the start of its text, unless it's in it already.
    const { from } = editor.state.selection;
    const node = tr.doc.nodeAt(position);
    const inside = node !== null && from > position && from < position + node.nodeSize;
    if (!inside) tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1)));
    editor.view.dispatch(tr);
  };

  const anchor = {
    getBoundingClientRect: () => {
      const label = place.current === null ? null : labelAt(editor.view, place.current);
      return label?.getBoundingClientRect() ?? new DOMRect();
    },
  };
  const offered = CALLOUT_KINDS.some(({ kind }) => kind === menu.kind);

  return (
    <DropdownMenu
      key={menu.key}
      open={menu.open}
      onOpenChange={(next) => {
        if (!next) setMenu({ ...menu, open: false });
      }}
    >
      <DropdownMenuContent
        aria-label="Callout kind"
        anchor={anchor}
        side="bottom"
        align="start"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // The focus went somewhere meanwhile, such as another menu: it stays there.
          if (document.activeElement !== document.body) return;
          const label = place.current === null ? null : labelAt(editor.view, place.current);
          // Focus goes back to the label only when keys opened the menu and nothing was picked.
          // Otherwise it goes into the Page, where a pick put the cursor in the callout.
          if (menu.keys && !picked.current && label !== null) label.focus();
          else editor.view.focus();
        }}
      >
        <DropdownMenuRadioGroup value={offered ? menu.kind : null}>
          {CALLOUT_KINDS.map(({ kind, label }) => (
            <DropdownMenuRadioItem
              key={kind}
              value={kind}
              indicator="check"
              onSelect={() => run((state, position) => changeCalloutKind(state, position, kind))}
            >
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run(turnIntoQuote)}>Turn into quote</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
