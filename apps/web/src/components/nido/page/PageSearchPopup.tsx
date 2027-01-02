import type { ItemSummary } from "@nido/core/content-contract";
import {
  cn,
  useMenuSurface,
  useOnScreenKeyboard,
  useOnScreenKeyboardBottom,
  usePortalContainer,
} from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { TypedMenuState } from "./slash-menu";
import { closePageSearch, pageSearchOf } from "./page-search-menu";
import { PHONE_BAR_HEIGHT } from "./phone-bar";
import { OnGlass } from "../OnGlass";
import { PageSearchRows } from "./PageSearchRows";
import { useMarkedPage, type PagesFound } from "./use-marked-page";
import { useTypedInSight } from "./typed-menu-place";

/**
 * The focus stays in the Page while the arrow keys, Enter or a click pick a row. `onQuery` gets
 * what's typed after the trigger, or null while the search is closed.
 */
export function PageSearchPopup({
  editor,
  found,
  nestName,
  onQuery,
  onPick,
}: {
  editor: Editor;
  found: PagesFound | null;
  nestName: string;
  onQuery(query: string | null): void;
  onPick(page: ItemSummary, typed: TypedMenuState["range"]): void;
}) {
  const store = pageSearchOf(editor);
  const state = useSyncExternalStore(store.subscribe, store.current, () => null);
  useEffect(() => onQuery(state?.query ?? null), [onQuery, state?.query]);
  // A Page that loses the focus closes its search, as a click elsewhere does.
  useEffect(() => {
    const close = () => {
      if (store.state !== null) closePageSearch(editor);
    };
    editor.on("blur", close);
    return () => {
      editor.off("blur", close);
    };
  }, [editor, store]);
  if (state === null || found === null) return null;
  return (
    <OpenSearch
      editor={editor}
      state={state}
      found={found}
      nestName={nestName}
      onPick={(page) => onPick(page, state.range)}
    />
  );
}

function OpenSearch({
  editor,
  state,
  found,
  nestName,
  onPick,
}: {
  editor: Editor;
  state: TypedMenuState;
  found: PagesFound;
  nestName: string;
  onPick(page: ItemSummary): void;
}) {
  const store = pageSearchOf(editor);
  const phone = useOnScreenKeyboard();
  const bottom = useOnScreenKeyboardBottom();
  const container = usePortalContainer() ?? document.body;
  const surface = useMenuSurface();
  const baseId = useId();
  const rowId = (index: number) => `${baseId}-${index}`;
  const query = state.query.trim();
  const { row, mark, move, pick } = useMarkedPage(found, query, onPick);

  const keyDown = (event: KeyboardEvent): boolean => {
    // Enter before the letters' search answers waits for it.
    if (event.key === "Enter" && found.query !== query) {
      pick();
      return true;
    }
    if (row < 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      move(event.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (event.key === "Enter") {
      pick();
      return true;
    }
    return false;
  };
  useLayoutEffect(() => {
    store.keyDown = keyDown;
  });
  useEffect(
    () => () => {
      store.keyDown = null;
    },
    [store],
  );

  // Screen readers follow the marked row while the focus stays in the Page.
  const active = row < 0 ? null : rowId(row);
  useEffect(() => {
    const dom = editor.view.dom;
    if (active === null) return;
    dom.setAttribute("aria-activedescendant", active);
    return () => dom.removeAttribute("aria-activedescendant");
  }, [editor, active]);

  // On desktop it sits under the trigger, and keeps there as the page scrolls.
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (phone || !element) return;
    return state.mount(element, {
      onPosition: ({ x, y, strategy }) => {
        Object.assign(element.style, {
          position: strategy,
          left: `${x}px`,
          top: `${y}px`,
          visibility: "visible",
        });
      },
    });
  }, [phone, state]);
  // On a phone the Page scrolls so what's typed stays in sight above it.
  useTypedInSight(editor, phone, menuRef, state.rect, found.pages.length);

  const contents = (
    <>
      {query === "" ? (
        <div
          className={cn(
            "text-sub text-muted-foreground",
            phone ? "px-3 pt-1.5 pb-1" : "px-2 pt-1 pb-0.5",
          )}
        >
          Type to search pages
        </div>
      ) : null}
      {found.pages.length === 0 ? (
        <div
          className={cn(
            "text-menu text-muted-foreground",
            phone ? "px-3 py-[9px] text-[16px]" : "px-2 py-1.5",
          )}
        >
          No pages match.
        </div>
      ) : (
        <PageSearchRows
          pages={found.pages}
          nestName={nestName}
          active={row}
          rowId={rowId}
          phone={phone}
          onPoint={mark}
          onPick={onPick}
        />
      )}
    </>
  );
  // Pressing on the search keeps the focus, and the cursor, in the Page.
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  return createPortal(
    <div
      {...(phone ? null : surface)}
      ref={menuRef}
      role="listbox"
      aria-label="Pages"
      data-slot="page-search"
      data-shape={phone ? "phone" : "desktop"}
      className={cn(
        "z-50 flex flex-col overflow-y-auto overscroll-contain",
        phone
          ? "bg-popover text-popover-foreground shadow-nido-floating fixed inset-x-0 max-h-[236px] -translate-y-full border-t border-(--floating-edge) p-1"
          : "rounded-menu max-h-[320px] w-[236px] border-(length:--menu-border-width) border-(--menu-edge) p-(--menu-padding) shadow-(--menu-shadow)",
        !phone && surface.className,
      )}
      // On a phone, above the phone bar, which stays.
      style={
        phone
          ? { top: bottom - PHONE_BAR_HEIGHT }
          : { position: "fixed", left: 0, top: 0, visibility: "hidden" }
      }
      onMouseDown={keepFocus}
      onPointerDown={keepFocus}
    >
      <OnGlass glass={!phone}>{contents}</OnGlass>
    </div>,
    container,
  );
}
