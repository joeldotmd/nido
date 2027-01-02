import type { IconRoleId } from "@nido/core/icon-roles";
import { Button, cn, UiIcon, useGlassTheme, usePortalContainer } from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { InfoTooltip } from "../InfoTooltip";
import { useShortcutHint } from "../keyboard-shortcuts";
import { runPageKey, type PageKeyCommand } from "./page-keys";
import {
  selectionToolbarAt,
  type SelectionToolbarState,
  type ToolbarMark,
} from "./selection-toolbar";

type ToolbarButton = {
  mark: ToolbarMark;
  command: PageKeyCommand &
    ("page.bold" | "page.italic" | "page.underline" | "page.strike" | "page.code" | "page.link");
  label: string;
  icon: IconRoleId;
};

const STYLES: ToolbarButton[] = [
  { mark: "bold", command: "page.bold", label: "Bold", icon: "nido.style.bold" },
  { mark: "italic", command: "page.italic", label: "Italic", icon: "nido.style.italic" },
  {
    mark: "underline",
    command: "page.underline",
    label: "Underline",
    icon: "nido.style.underline",
  },
  {
    mark: "strike",
    command: "page.strike",
    label: "Strikethrough",
    icon: "nido.style.strikethrough",
  },
  { mark: "code", command: "page.code", label: "Code", icon: "nido.style.code" },
];

const LINK: ToolbarButton = {
  mark: "link",
  command: "page.link",
  label: "Link",
  icon: "nido.style.link",
};

/** A screen used by touch, where the toolbar never shows. */
const TOUCH_SCREEN = "(pointer: coarse)";

/** The space between the toolbar and the text, and the least between it and the window's edge. */
const GAP = 8;

/**
 * The selected text's first line and the bottom of the selection's end. Only the first block with
 * text is measured, because a selection can hold the whole Page.
 */
function firstLine(editor: Editor): { line: DOMRect; bottom: number } | null {
  const { view, state } = editor;
  const { from, to } = state.selection;
  let blockEnd = to;
  let firstEnd = -1;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (firstEnd >= 0) return false;
    if (node.isTextblock) blockEnd = pos + node.nodeSize - 1;
    else if (node.isInline) firstEnd = Math.min(to, blockEnd);
    return true;
  });
  if (firstEnd < 0) return null;
  const start = view.domAtPos(from);
  const end = view.domAtPos(firstEnd);
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  const boxes = [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0);
  const top = Math.min(...boxes.map((box) => box.top));
  if (!Number.isFinite(top)) return null;
  const first = boxes.filter((box) => box.top < top + 2);
  const left = Math.min(...first.map((box) => box.left));
  const right = Math.max(...first.map((box) => box.right));
  const height = Math.max(...first.map((box) => box.height));
  return {
    line: new DOMRect(left, top, right - left, height),
    bottom: view.coordsAtPos(to, -1).bottom,
  };
}

function sameButtons(a: SelectionToolbarState | null, b: SelectionToolbarState | null): boolean {
  if (a === null || b === null) return a === b;
  const { bold, italic, underline, strike, code, link } = a.on;
  return (
    bold === b.on.bold &&
    italic === b.on.italic &&
    underline === b.on.underline &&
    strike === b.on.strike &&
    code === b.on.code &&
    link === b.on.link
  );
}

/** The nearest part that scrolls `element`, or null where the window does. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return null;
}

/** What shows of the Page, top to bottom: the edges of `scroller`, within the window. */
function visibleArea(scroller: HTMLElement | null): { top: number; bottom: number } {
  if (!scroller) return { top: 0, bottom: window.innerHeight };
  const box = scroller.getBoundingClientRect();
  return { top: Math.max(0, box.top), bottom: Math.min(window.innerHeight, box.bottom) };
}

/**
 * Shows for a keyboard selection, or a pointer selection once the button is up. It never shows on a
 * touch or where no style can go (`selectionToolbarAt`). It sits centered above the first line.
 * With no room above, it sits under the text, or under the first line when the text runs on out of
 * sight.
 */
export function SelectionToolbar({ editor, hidden }: { editor: Editor; hidden: boolean }) {
  const [shown, setShown] = useState<SelectionToolbarState | null>(null);
  const [below, setBelow] = useState(false);
  const pressed = useRef(false);
  const touch = useRef(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  /** Puts the toolbar over the text, while it shows. */
  const placeRef = useRef<(() => void) | null>(null);
  const container = usePortalContainer() ?? document.body;

  useEffect(() => {
    const { dom } = editor.view;
    // Work the toolbar out again only when the document, the selection or whether it may show
    // changes, because that can read every selected block.
    let last: { doc: unknown; selection: unknown; show: boolean } | null = null;
    const update = () => {
      const show =
        editor.isEditable &&
        editor.view.hasFocus() &&
        !pressed.current &&
        !touch.current &&
        !window.matchMedia(TOUCH_SCREEN).matches;
      const { doc, selection } = editor.state;
      if (last?.doc === doc && last.selection === selection && last.show === show) return;
      last = { doc, selection, show };
      const next = show ? selectionToolbarAt(editor.state) : null;
      // The same buttons keep the same state, so nothing is drawn again and the toolbar only moves.
      setShown((now) => (sameButtons(now, next) ? now : next));
      placeRef.current?.();
    };
    const onPointerDown = (event: PointerEvent) => {
      touch.current = event.pointerType === "touch" || event.pointerType === "pen";
      pressed.current = event.button === 0;
      update();
    };
    const onPointerUp = () => {
      if (!pressed.current) return;
      pressed.current = false;
      update();
    };
    const onKeyDown = () => {
      touch.current = false;
    };
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerup", onPointerUp);
    // Dragging the selected words starts with a pointercancel and ends with no pointerup. Wait for
    // dragend, or for the drop in the Page: a drop that builds the dragged text again gets no
    // dragend.
    window.addEventListener("dragend", onPointerUp, true);
    dom.addEventListener("drop", onPointerUp);
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", update);
    update();
    return () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("dragend", onPointerUp, true);
      dom.removeEventListener("drop", onPointerUp);
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", update);
    };
  }, [editor]);

  const visible = shown !== null && !hidden;
  const surface = useGlassTheme();

  // Placed over the text after each change, and again as the Page scrolls, the window resizes or the Page's width changes.
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!visible || !toolbar) return;
    const scroller = scrollerOf(editor.view.dom);
    const place = () => {
      const text = firstLine(editor);
      if (!text) return;
      const { width, height } = toolbar.getBoundingClientRect();
      const area = visibleArea(scroller);
      // Hide the toolbar while the selection's first line is scrolled out of sight, so it never
      // covers the bars above the Page.
      if (text.line.bottom <= area.top || text.line.top >= area.bottom) {
        toolbar.style.visibility = "hidden";
        return;
      }
      const above = text.line.top - GAP - height;
      const under = above < area.top;
      const center = text.line.left + text.line.width / 2;
      const left = Math.min(
        Math.max(GAP, center - width / 2),
        document.documentElement.clientWidth - GAP - width,
      );
      const underText = text.bottom + GAP + height <= area.bottom ? text.bottom : text.line.bottom;
      Object.assign(toolbar.style, {
        left: `${left}px`,
        top: `${under ? underText + GAP : above}px`,
        visibility: "visible",
      });
      setBelow(under);
    };
    place();
    placeRef.current = place;
    // Scrolling and resizing place it again at most once a frame.
    let frame = 0;
    const placeSoon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    window.addEventListener("scroll", placeSoon, { capture: true, passive: true });
    window.addEventListener("resize", placeSoon);
    // Observe the scroller too. Side panels can shift a fixed-width Page without resizing it or the
    // window.
    const resized = new ResizeObserver(placeSoon);
    resized.observe(editor.view.dom);
    if (scroller) resized.observe(scroller);
    return () => {
      resized.disconnect();
      cancelAnimationFrame(frame);
      placeRef.current = null;
      window.removeEventListener("scroll", placeSoon, { capture: true });
      window.removeEventListener("resize", placeSoon);
    };
  });

  if (!visible) return null;
  const button = (style: ToolbarButton) => (
    <StyleButton
      key={style.mark}
      editor={editor}
      style={style}
      on={shown.on[style.mark]}
      tooltipSide={below ? "bottom" : "top"}
    />
  );
  return createPortal(
    <div
      {...surface}
      ref={toolbarRef}
      role="toolbar"
      aria-label="Text styles"
      className={cn(
        surface.className,
        "nido-floating-surface rounded-menu fixed z-50 inline-flex items-center gap-0.5 border-(--floating-edge) p-1",
      )}
      style={{ left: 0, top: 0, visibility: "hidden" }}
      // The selection and the focus stay in the Page.
      onMouseDown={(event) => event.preventDefault()}
    >
      {STYLES.map(button)}
      {/* The see-through divider stays visible on glass over any color. */}
      <span
        role="separator"
        aria-orientation="vertical"
        className="mx-[3px] h-4 w-px bg-(--soft-border-active)"
      />
      {button(LINK)}
    </div>,
    container,
  );
}

function StyleButton({
  editor,
  style,
  on,
  tooltipSide,
}: {
  editor: Editor;
  style: ToolbarButton;
  on: boolean;
  tooltipSide: "top" | "bottom";
}) {
  const shortcut = useShortcutHint(style.command);
  return (
    <InfoTooltip label={style.label} shortcut={shortcut} side={tooltipSide}>
      <Button
        variant="ghost"
        size="icon-control"
        aria-label={style.label}
        aria-pressed={style.mark === "link" ? undefined : on}
        data-on={on || undefined}
        className={cn("rounded-menu-item", on && "bg-accent")}
        onClick={() => runPageKey(editor, style.command)}
      >
        <UiIcon icon={style.icon} size={18} />
      </Button>
    </InfoTooltip>
  );
}
