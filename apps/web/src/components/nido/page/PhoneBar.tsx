import type { IconRoleId } from "@nido/core/icon-roles";
import {
  Button,
  cn,
  UiIcon,
  useOnScreenKeyboard,
  useOnScreenKeyboardHeight,
  usePortalContainer,
} from "@nido/ui";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { useToastClearance } from "../use-toast-clearance";
import type { Blocks } from "./block-actions";
import { isTouchScreen } from "./block-handle";
import type { WrittenAs } from "./page-edits";
import { runPageKey, type PageKeyCommand } from "./page-keys";
import {
  dividerSelected,
  PHONE_BAR_HEIGHT,
  PHONE_BAR_TOAST_GAP,
  phoneBarAt,
  phoneBarLayout,
  type PhoneBarState,
} from "./phone-bar";
import { PhoneBlockMenu } from "./PhoneBlockMenu";
import type { ToolbarMark } from "./selection-toolbar";
import { closeSlashMenu, slashMenuOf } from "./slash-menu";
import { phoneTableMenuOf, togglePhoneTableMenu } from "./table-phone";
import { addRoomAtEnd } from "./typed-menu-place";

type StyleButton = { mark: ToolbarMark; command: PageKeyCommand; label: string; icon: IconRoleId };

/** The bar's groups after the menu's button: the styles, "Link", then Undo and Redo. */
const STYLES: StyleButton[] = [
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
const LINK: StyleButton = {
  mark: "link",
  command: "page.link",
  label: "Link",
  icon: "nido.style.link",
};

/** How far above the bar the cursor stays. */
const KEEP_ABOVE = 8;
/** How long after the finger lifts a selection change still counts as the tap's, in ms. */
const TAP_LIMIT = 1000;

function sameBar(a: PhoneBarState | null, b: PhoneBarState | null): boolean {
  if (a === null || b === null) return a === b;
  const on = (state: PhoneBarState) =>
    state.on === null ? "none" : Object.values(state.on).join(",");
  return (
    a.icon === b.icon &&
    on(a) === on(b) &&
    a.link === b.link &&
    a.table === b.table &&
    a.undo === b.undo &&
    a.redo === b.redo
  );
}

/** The box `element` scrolls in: its nearest ancestor that can scroll up and down. */
function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return document.scrollingElement;
}

/** Scrolls the Page where the cursor is under the bar, or less than `KEEP_ABOVE` above it. */
function keepCursorAbove(editor: Editor, keyboardHeight: number) {
  const scroller = scrollerOf(editor.view.dom);
  const top = window.innerHeight - keyboardHeight - PHONE_BAR_HEIGHT;
  const caret = editor.view.coordsAtPos(editor.state.selection.head);
  const over = caret.bottom + KEEP_ABOVE - top;
  if (scroller && over > 0) scroller.scrollBy({ top: over });
}

const windowWidth = () => document.documentElement.clientWidth;
function subscribeWidth(change: () => void) {
  window.addEventListener("resize", change);
  return () => window.removeEventListener("resize", change);
}

/**
 * The bar above a phone's on-screen keyboard while a Page is typed in. It keeps the cursor above
 * it. Its first button opens the menu of the block with the cursor (`PhoneBlockMenu`), or in a
 * table's cell the table's. With a divider selected, it's at the bottom of the screen. A bar
 * wider than the screen scrolls sideways, with a button cut at the edge to show there's more
 * (`phoneBarLayout`).
 */
export function PhoneBar({
  editor,
  hidden,
  writtenAs = () => undefined,
  onMoveTo,
}: {
  editor: Editor;
  hidden: boolean;
  /** The text of a block that hasn't changed since it was read, for Copy. */
  writtenAs?: WrittenAs;
  /** Open the Move to window. Omit this callback to hide Move to… */
  onMoveTo?: (blocks: Blocks) => void;
}) {
  const keyboard = useOnScreenKeyboard();
  const keyboardHeight = useOnScreenKeyboardHeight();
  const width = useSyncExternalStore(subscribeWidth, windowWidth, () => 0);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const tables = phoneTableMenuOf(editor);
  const tableOpen = useSyncExternalStore(
    tables.subscribe,
    () => tables.current()?.kind === "table",
    () => false,
  );
  const container = usePortalContainer() ?? document.body;
  const [bar, setBar] = useState<PhoneBarState | null>(null);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  // When the keyboard is closed, keep bottom toasts clear of the toolbar.
  useToastClearance(toolbar, { top: false, gap: PHONE_BAR_TOAST_GAP });

  useEffect(() => {
    const touch = isTouchScreen();
    if (!keyboard && !touch) return;
    const update = () => {
      const shows =
        editor.isEditable && editor.view.hasFocus() && (keyboard || dividerSelected(editor.state));
      const next = shows ? phoneBarAt(editor.state) : null;
      setBar((now) => (sameBar(now, next) ? now : next));
    };
    update();
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", update);
    return () => {
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", update);
    };
  }, [editor, keyboard]);

  const shown = !hidden && bar !== null && (keyboard || isTouchScreen());
  // The menu goes with the bar, and doesn't come back with it.
  if (!shown && menuOpen) setMenuOpen(false);

  // The Page gets room at its end for the bar.
  useLayoutEffect(() => {
    if (!shown) return;
    return addRoomAtEnd(editor.view.dom, PHONE_BAR_HEIGHT);
  }, [editor, shown]);
  // The cursor stays above the bar after each change that brings it into view, such as typing,
  // and each tap or click that moves it.
  const press = useRef<"none" | "down" | "up">("none");
  const kept = useRef({ shown, keyboardHeight });
  /**
   * Whether the editor has caught up with the last press in the Page. The keyboard can open before
   * the editor has the tapped place, and a tap where the cursor already is changes nothing in the
   * editor, so check the browser's cursor once the press is over.
   */
  const caughtUp = useCallback(() => {
    if (press.current === "down") return false;
    if (press.current === "up") {
      const dom = getSelection();
      const page = editor.view.dom;
      if (!dom?.focusNode || !page.contains(dom.focusNode)) return false;
      if (editor.view.posAtDOM(dom.focusNode, dom.focusOffset) !== editor.state.selection.head) {
        return false;
      }
      press.current = "none";
    }
    return true;
  }, [editor]);
  useEffect(() => {
    const page = editor.view.dom;
    let frame = 0;
    let liftedAt = 0;
    const down = () => {
      press.current = "down";
    };
    const up = () => {
      if (press.current !== "down") return;
      press.current = "up";
      liftedAt = performance.now();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (kept.current.shown && caughtUp()) keepCursorAbove(editor, kept.current.keyboardHeight);
      });
    };
    // A press the browser takes over, as a scroll, moves no cursor.
    const cancel = () => {
      press.current = "none";
    };
    const moved = ({ transaction }: { transaction: Transaction }) => {
      // The editor marks pointer input for only 50ms. On a busy phone, the first
      // selection change after a tap can arrive after that mark expires.
      const lateTap = press.current === "up" && performance.now() - liftedAt < TAP_LIMIT;
      const tapped = transaction.getMeta("pointer") || (lateTap && transaction.selectionSet);
      if (!transaction.scrolledIntoView && !tapped) return;
      if (press.current === "up") press.current = "none";
      if (kept.current.shown) keepCursorAbove(editor, kept.current.keyboardHeight);
    };
    page.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    editor.on("transaction", moved);
    return () => {
      cancelAnimationFrame(frame);
      page.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      editor.off("transaction", moved);
    };
  }, [editor, caughtUp]);
  // And as the bar shows and the keyboard's height changes, once the editor has the cursor's place.
  useLayoutEffect(() => {
    kept.current = { shown, keyboardHeight };
    if (shown && caughtUp()) keepCursorAbove(editor, keyboardHeight);
  }, [editor, shown, keyboardHeight, caughtUp]);

  if (!shown) return null;
  const layout = phoneBarLayout(width);
  const gap = layout.scrolls ? layout.gap : 0;
  const divider = (
    <span
      role="separator"
      aria-orientation="vertical"
      className="bg-divider h-4 w-px shrink-0"
      style={{ margin: `0 ${layout.scrolls ? 2.5 : 4}px` }}
    />
  );
  const button = (style: StyleButton) => (
    <BarButton
      key={style.mark}
      label={style.label}
      icon={style.icon}
      gap={gap}
      on={bar.on?.[style.mark] ?? false}
      pressed={style.mark !== "link"}
      disabled={style.mark === "link" ? !bar.link : bar.on === null}
      onPress={() => runPageKey(editor, style.command)}
    />
  );
  // Pressing on the bar keeps the focus, the cursor and the keyboard in the Page.
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  return createPortal(
    <>
      <div
        ref={setToolbar}
        role="toolbar"
        aria-label="Page editing"
        data-slot="phone-bar"
        data-on-keyboard="chrome"
        data-scrolls={layout.scrolls || undefined}
        className={cn(
          "bg-chrome border-divider fixed inset-x-0 z-50 flex h-11 items-center border-t",
          layout.scrolls
            ? "[scrollbar-width:none] justify-start overflow-x-auto overscroll-x-contain px-1"
            : "justify-between px-2",
        )}
        style={{ bottom: keyboardHeight }}
        onMouseDown={keepFocus}
        onPointerDown={keepFocus}
      >
        {bar.table ? (
          <Button
            variant="ghost"
            aria-label="Table"
            aria-haspopup="menu"
            aria-expanded={tableOpen}
            className={cn("h-8 w-auto shrink-0 gap-0.5 px-1.5", tableOpen && "bg-accent")}
            style={{ margin: `0 ${layout.scrolls ? 4 : 0}px` }}
            onClick={() => togglePhoneTableMenu(editor, "table")}
          >
            <UiIcon icon="nido.block.table" size={18} />
            <UiIcon icon="ui.dropdown.indicator" size={14} />
          </Button>
        ) : (
          <Button
            variant="ghost"
            aria-label="Block actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={bar.icon === null}
            className={cn(
              "h-8 w-auto shrink-0 gap-0.5 px-1.5 disabled:bg-transparent",
              menuOpen && "bg-accent",
            )}
            style={{ margin: `0 ${layout.scrolls ? 4 : 0}px` }}
            onClick={() => {
              if (slashMenuOf(editor).state !== null) closeSlashMenu(editor);
              setMenuOpen(!menuOpen);
            }}
          >
            <UiIcon icon={bar.icon ?? "nido.block.text"} size={18} />
            <UiIcon icon="ui.dropdown.indicator" size={14} />
          </Button>
        )}
        {divider}
        {STYLES.map(button)}
        {divider}
        {button(LINK)}
        {divider}
        <BarButton
          label="Undo"
          icon="nido.edit.undo"
          gap={gap}
          on={false}
          pressed={false}
          disabled={!bar.undo}
          onPress={() => editor.chain().focus().undo().run()}
        />
        <BarButton
          label="Redo"
          icon="nido.edit.redo"
          gap={gap}
          on={false}
          pressed={false}
          disabled={!bar.redo}
          onPress={() => editor.chain().focus().redo().run()}
        />
      </div>
      {menuOpen && !bar.table ? (
        <PhoneBlockMenu
          editor={editor}
          writtenAs={writtenAs}
          onMoveTo={onMoveTo}
          onClose={closeMenu}
        />
      ) : null}
    </>,
    container,
  );
}

function BarButton({
  label,
  icon,
  gap,
  on,
  pressed,
  disabled,
  onPress,
}: {
  label: string;
  icon: IconRoleId;
  /** The space at each side, while the bar scrolls. */
  gap: number;
  on: boolean;
  /** Whether it switches a style, and says whether that's on. */
  pressed: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const style: CSSProperties = { margin: `0 ${gap}px` };
  return (
    <Button
      variant="ghost"
      // 32px: the bar fits a phone 352px wide.
      size="icon-sm"
      aria-label={label}
      aria-pressed={pressed ? on : undefined}
      data-on={on || undefined}
      disabled={disabled}
      className={cn("disabled:bg-transparent", on && "bg-accent")}
      style={style}
      onClick={onPress}
    >
      <UiIcon icon={icon} size={18} />
    </Button>
  );
}
