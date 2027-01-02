import {
  cn,
  UiIcon,
  useMenuSurface,
  useOnScreenKeyboard,
  useOnScreenKeyboardBottom,
  usePortalContainer,
} from "@nido/ui";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useAppWindow } from "../app-window";
import { ariaShortcut, useShortcutHint } from "../keyboard-shortcuts";
import { isMacPlatform } from "../use-show-hidden";
import { isTouchScreen } from "./block-handle";
import { PHONE_BAR_HEIGHT } from "./phone-bar";
import { blockLabel } from "./callout-kinds";
import {
  closeSlashMenu,
  closesUntypedMenu,
  inCallout,
  pickSlashRow,
  slashMenuOf,
  type SlashMenuState,
} from "./slash-menu";
import { useTypedInSight } from "./typed-menu-place";
import {
  HEADING_ROWS,
  HEADINGS_ROW,
  slashGroups,
  slashMatches,
  type SlashBlockRow,
  type SlashRow,
} from "./slash-menu-items";

/** A heading's name in the menu: larger the higher the heading, all above a row's own size. */
const HEADING_SIZES = ["27px", "25px", "23px", "21px", "19px", "17px"];

/** A row's name, drawn the way its block looks in a Page. The lists show their name only. */
export function RowName({ row }: { row: SlashRow }) {
  if (!("command" in row))
    return (
      <span data-slot="slash-row-name" className="min-w-0 font-semibold">
        {row.name}
      </span>
    );
  switch (row.look) {
    case "heading":
      return (
        <span
          data-slot="slash-row-name"
          className="min-w-0 leading-[1.25] font-semibold"
          style={{ fontSize: HEADING_SIZES[(row.level ?? 1) - 1] }}
        >
          {row.name}
        </span>
      );
    case "quote":
      return (
        <span
          data-slot="slash-row-name"
          className="border-divider text-muted-foreground min-w-0 border-s-[3px] ps-2.5"
        >
          {row.name}
        </span>
      );
    case "code":
      return (
        <span
          data-slot="slash-row-name"
          className="border-divider bg-subtle rounded-small min-w-0 border px-2 py-px font-mono text-[0.875em]"
        >
          {row.name}
        </span>
      );
    case "divider":
      return (
        <span data-slot="slash-row-name" className="flex min-w-0 flex-1 items-center gap-2">
          {row.name}
          <span aria-hidden className="bg-divider h-px min-w-5 flex-1" />
        </span>
      );
    default:
      return (
        <span data-slot="slash-row-name" className="min-w-0">
          {row.name}
        </span>
      );
  }
}

const hasKey = (
  row: SlashRow,
): row is SlashBlockRow & { command: NonNullable<SlashBlockRow["command"]> } =>
  "command" in row && row.command !== null;

/**
 * The key that makes `row`'s block: its hint for the row's right end, and its name for screen
 * readers; null for a row without one.
 */
function useRowKey(row: SlashRow): { hint: string; aria: string } | null {
  const command = hasKey(row) ? row.command : null;
  // Hooks run on every row; a row without a key ignores the hint.
  const hint = useShortcutHint(command ?? "page.text");
  const appWindow = useAppWindow();
  if (command === null) return null;
  return { hint, aria: ariaShortcut(command, isMacPlatform(), appWindow) };
}

/** A row shows its icon and name, with a chevron for Headings or a shortcut where available on desktop. */
function Row({
  id,
  row,
  active,
  phone,
  compact = false,
  open,
  below = false,
  onPoint,
  onPick,
}: {
  id: string;
  row: SlashRow;
  active: boolean;
  phone: boolean;
  /** A heading on a phone's gray patch, which sits a little closer to the next. */
  compact?: boolean;
  open?: boolean;
  /** "Headings" with its six in place under it, rather than at its side. */
  below?: boolean;
  onPoint: () => void;
  onPick: () => void;
}) {
  const headings = !("command" in row);
  const key = useRowKey(row);
  const chevron =
    phone || below ? (open ? "ui.scroll.up" : "ui.dropdown.indicator") : "ui.menu.submenu";
  // "Callout" found by a kind's name says the kind it adds after its name.
  const kind = "kind" in row && row.kind ? blockLabel(row.kind) : null;
  return (
    <div
      id={id}
      role="option"
      aria-label={kind === null ? row.name : `${row.name}, ${kind}`}
      aria-keyshortcuts={key?.aria}
      aria-selected={active}
      aria-haspopup={headings ? "listbox" : undefined}
      aria-expanded={headings ? open : undefined}
      data-active={active || undefined}
      className={cn(
        "text-menu rounded-menu-item relative flex items-center gap-2 whitespace-nowrap select-none",
        "[--ui-icon-size:18px] [&_svg]:shrink-0",
        phone ? cn("px-3 text-[16px]", compact ? "py-[7px]" : "py-[9px]") : "px-2 py-1.5",
        active && "bg-accent text-accent-foreground",
      )}
      onPointerMove={onPoint}
      onClick={onPick}
    >
      <UiIcon icon={row.icon} size={18} className="text-muted-foreground" />
      <RowName row={row} />
      {kind === null ? null : <span className="text-muted-foreground -ms-0.5">{kind}</span>}
      {headings ? (
        <span className="text-muted-foreground ms-auto inline-flex ps-4">
          <UiIcon icon={chevron} size={16} />
        </span>
      ) : !phone && key ? (
        <span className="text-menu-sm text-muted-foreground ms-auto ps-4 tracking-[.02em]">
          {key.hint}
        </span>
      ) : null}
    </div>
  );
}

const Separator = ({ className }: { className?: string }) => (
  <div role="separator" className={cn("bg-border -mx-1 my-1 h-px", className)} />
);

/**
 * Where the menu is: the row the arrow keys are on, whether the six headings are open, and the
 * heading they're on, or null when they're not on one.
 */
type Place = { row: number; open: boolean; heading: number | null };

/** How long the block menu waits for the phone keyboard to appear, in milliseconds. */
const KEYBOARD_WAIT = 700;

const START: Place = { row: 0, open: false, heading: null };

/**
 * The "/" menu `editor`'s Page opens (`SlashMenu`): eight text blocks, then Table and Callout after a
 * line (no Callout inside a callout), the six headings behind
 * "Headings", or while letters are typed the rows they find (`slashMatches`), each heading
 * directly. Each row shows its icon and a name styled like its block. Desktop rows show
 * shortcuts where available. The desktop menu opens under the "/", and "Headings" opens the six at its
 * right, or in place under it where there's no room there, with Right arrow, Enter or a click;
 * Left arrow or Escape closes them. While an on-screen
 * keyboard is open it lies full width above it, in two columns, no taller than 236px, and a tap on
 * "Headings" opens the six in place under it, on a light gray patch, two to a line; a second tap
 * closes them. The arrow keys move through the rows, Enter or a click picks one, and focus stays
 * in the Page throughout.
 */
export function SlashMenuPopup({ editor }: { editor: Editor }) {
  const store = slashMenuOf(editor);
  const state = useSyncExternalStore(store.subscribe, store.current, () => null);
  // A Page that loses the focus closes its menu, as a click elsewhere does. One that no typed
  // "/" holds open also closes as the Page changes or the cursor moves.
  useEffect(() => {
    const close = () => {
      if (store.state !== null) closeSlashMenu(editor);
    };
    const change = ({ transaction }: { transaction: Transaction }) => {
      if (closesUntypedMenu(editor, transaction)) closeSlashMenu(editor);
    };
    editor.on("blur", close);
    editor.on("transaction", change);
    return () => {
      editor.off("blur", close);
      editor.off("transaction", change);
    };
  }, [editor, store]);
  if (state === null) return null;
  return <OpenMenu key={store.openings} editor={editor} state={state} />;
}

function OpenMenu({ editor, state }: { editor: Editor; state: SlashMenuState }) {
  const store = slashMenuOf(editor);
  const phone = useOnScreenKeyboard();
  const bottom = useOnScreenKeyboardBottom();
  // When + opens the menu without a keyboard, wait before showing the desktop layout so it doesn't
  // flash on screen.
  const [waiting, setWaiting] = useState(() => !state.typed && !phone && isTouchScreen());
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaiting(false), KEYBOARD_WAIT);
    return () => clearTimeout(timer);
  }, [waiting]);
  const container = usePortalContainer() ?? document.body;
  const surface = useMenuSurface();
  const baseId = useId();
  const filtered = state.query.trim() !== "";
  /** The rows, in the order the arrow keys go through them. */
  // Inside a callout there's no "Callout".
  const [inside] = useState(() => inCallout(editor.state, state.range.from));
  const groups = slashGroups(inside);
  const rows: SlashRow[] = filtered ? slashMatches(state.query, inside) : groups.flat();
  const headingsAt = rows.indexOf(HEADINGS_ROW);
  const [place, setPlace] = useState<Place>(START);
  // On desktop the six open at the side of "Headings" where there's room, and in place under it
  // where there isn't; each time they open they look for room again.
  const [noRoom, setNoRoom] = useState(false);
  if (noRoom && !place.open) setNoRoom(false);
  const inPlace = phone || noRoom;
  // New letters start again at the first row.
  const [query, setQuery] = useState(state.query);
  if (query !== state.query) {
    setQuery(state.query);
    setPlace(START);
  }
  const optionId = (row: number, heading: number | null = null) =>
    `${baseId}-${row}${heading === null ? "" : `-${heading}`}`;

  const openHeadings = (heading: number | null) =>
    setPlace({ row: headingsAt, open: true, heading });
  const closeHeadings = () => setPlace({ row: headingsAt, open: false, heading: null });

  const pick = (row: SlashRow) => {
    const now = store.state;
    if (now && "command" in row) pickSlashRow(editor, now.range, row);
  };

  const keyDown = (event: KeyboardEvent): boolean => {
    if (rows.length === 0) return false;
    const { heading } = place;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        const step = event.key === "ArrowDown" ? 1 : -1;
        if (heading !== null) {
          const next = (heading + step + HEADING_ROWS.length) % HEADING_ROWS.length;
          setPlace({ ...place, heading: next });
        } else {
          const row = (place.row + step + rows.length) % rows.length;
          setPlace({ row, open: place.open && inPlace, heading: null });
        }
        return true;
      }
      case "ArrowRight":
        if (heading !== null || place.row !== headingsAt) return false;
        openHeadings(0);
        return true;
      case "ArrowLeft":
        if (heading === null) return false;
        closeHeadings();
        return true;
      case "Enter": {
        if (heading !== null) pick(HEADING_ROWS[heading]!);
        else if (place.row === headingsAt) openHeadings(0);
        else pick(rows[place.row]!);
        return true;
      }
      default:
        return false;
    }
  };
  const escape = () => {
    if (!place.open) return false;
    closeHeadings();
    return true;
  };
  // Cleared in the same kind of effect, so a closing menu never clears the keys of the next one.
  useLayoutEffect(() => {
    store.keyDown = keyDown;
    store.escape = escape;
    return () => {
      store.keyDown = null;
      store.escape = null;
    };
  });

  // Screen readers follow the row the arrow keys are on while the focus stays in the Page.
  const active = rows.length === 0 ? null : optionId(place.row, place.heading);
  useEffect(() => {
    const dom = editor.view.dom;
    if (active === null) return;
    dom.setAttribute("aria-activedescendant", active);
    return () => dom.removeAttribute("aria-activedescendant");
  }, [editor, active]);

  // On desktop the menu sits under the "/", and keeps there as the page scrolls.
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
  }, [phone, state, waiting]);

  /** The "Headings" row, for the six at its side. */
  const headingsRef = useRef<HTMLDivElement>(null);
  // On a phone the Page scrolls so the "/" stays in sight above the menu.
  const panelRef = useRef<HTMLDivElement>(null);
  useTypedInSight(editor, phone, panelRef, state.rect, place.open);

  const headingRows = (gridded: boolean) =>
    HEADING_ROWS.map((row, index) => (
      <Row
        key={row.id}
        id={optionId(headingsAt, index)}
        row={row}
        phone={phone}
        compact={gridded}
        active={place.heading === index}
        onPoint={() => setPlace({ row: headingsAt, open: true, heading: index })}
        onPick={() => pick(row)}
      />
    ));

  const rowView = (row: SlashRow, index: number) => {
    const headings = row === HEADINGS_ROW;
    const view = (
      <Row
        key={row.id}
        id={optionId(index)}
        row={row}
        phone={phone}
        open={headings && place.open}
        below={noRoom}
        // "Headings" stays marked while its six are open.
        active={place.row === index && (place.heading === null || inPlace || headings)}
        onPoint={() => {
          if (!headings || !place.open) {
            setPlace({ row: index, open: place.open && inPlace, heading: null });
          }
        }}
        onPick={() => {
          if (!headings) pick(row);
          else if (inPlace && place.open) closeHeadings();
          else openHeadings(phone ? null : 0);
        }}
      />
    );
    if (!headings || phone) return view;
    // On desktop the six open at the "Headings" row's side, or under it where there's no room.
    if (noRoom) {
      return [
        view,
        place.open ? (
          <div key="six" role="group" aria-label={HEADINGS_ROW.name} className={PATCH}>
            {headingRows(false)}
          </div>
        ) : null,
      ];
    }
    return (
      <div key={row.id} ref={headingsRef} role="none">
        {view}
      </div>
    );
  };

  // Pressing on the menu keeps the focus, and the cursor, in the Page.
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  const empty = (
    <div
      className={cn(
        "text-menu text-muted-foreground",
        phone ? "px-3 py-[9px] text-[16px]" : "px-2 py-1.5",
      )}
    >
      No matches.
    </div>
  );

  if (phone) {
    let index = 0;
    const cells: ReactNode[] = [];
    // The last group starts a line of its own, under a line across both columns.
    const lastGroup = filtered ? undefined : groups.at(-1)?.[0];
    for (const row of rows) {
      if (row === lastGroup && index > 0) {
        cells.push(<Separator key="line-last" className="col-span-2" />);
      }
      cells.push(rowView(row, index));
      if (row === HEADINGS_ROW && place.open) {
        cells.push(
          <div
            key="six"
            role="group"
            aria-label={HEADINGS_ROW.name}
            className={cn(PATCH, "col-span-2 grid grid-cols-2 gap-x-1")}
          >
            {headingRows(true)}
          </div>,
        );
      }
      index += 1;
    }
    return createPortal(
      // Its own element, so nothing of the desktop menu's placement stays when a keyboard opens.
      <div
        key="phone"
        role="listbox"
        aria-label="Block menu"
        data-slot="slash-menu"
        ref={panelRef}
        data-shape="phone"
        className="bg-popover text-popover-foreground shadow-nido-floating fixed inset-x-0 z-50 max-h-[236px] -translate-y-full overflow-y-auto overscroll-contain border-t border-(--floating-edge)"
        // Above the phone bar, which stays.
        style={{ top: bottom - PHONE_BAR_HEIGHT }}
        onMouseDown={keepFocus}
        onPointerDown={keepFocus}
      >
        <div className={cn("p-1", rows.length > 0 && "grid grid-cols-2 gap-x-1")}>
          {rows.length > 0 ? cells : empty}
        </div>
      </div>,
      container,
    );
  }

  if (waiting) return null;
  return createPortal(
    <div
      key="desktop"
      ref={menuRef}
      role="listbox"
      aria-label="Block menu"
      data-slot="slash-menu"
      data-shape="desktop"
      className="z-50"
      style={{ position: "fixed", left: 0, top: 0, visibility: "hidden" }}
      onMouseDown={keepFocus}
      onPointerDown={keepFocus}
    >
      <div {...surface} role="none" className={cn(PANEL, "min-w-[236px]", surface.className)}>
        {rows.length === 0
          ? empty
          : filtered
            ? rows.map(rowView)
            : groups.map((group, at) => {
                const first = groups.slice(0, at).reduce((sum, each) => sum + each.length, 0);
                return [
                  at > 0 ? <Separator key={`line-${at}`} /> : null,
                  ...group.map((row, offset) => rowView(row, first + offset)),
                ];
              })}
      </div>
      {/* Glass can't blur the page from inside another glass surface, so the headings are beside the
          panel, not in it. */}
      {place.open && !noRoom && headingsAt >= 0 ? (
        <SideHeadings row={headingsRef} onNoRoom={() => setNoRoom(true)}>
          {headingRows(false)}
        </SideHeadings>
      ) : null}
    </div>,
    container,
  );
}

/** The edge, padding and shadow the menu and its headings share. */
const PANEL =
  "rounded-menu flex flex-col border-(length:--menu-border-width) border-(--menu-edge) p-(--menu-padding) shadow-(--menu-shadow)";

/** The light gray patch the six headings open on, in place under "Headings". */
const PATCH =
  "my-0.5 rounded-menu-item bg-[color-mix(in_oklab,var(--foreground)_5%,var(--popover))]";

/**
 * The six headings beside the "Headings" row, lined up with its top, on its right. Where they
 * don't fit there they call `onNoRoom`, before they show.
 */
function SideHeadings({
  row,
  children,
  onNoRoom,
}: {
  row: RefObject<HTMLElement | null>;
  children: ReactNode;
  onNoRoom: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const surface = useMenuSurface();
  useLayoutEffect(() => {
    const element = ref.current;
    const menu = element?.parentElement;
    if (!element || !menu || !row.current) return;
    // The panel no longer holds the headings, so line them up with their row here.
    const top = row.current.getBoundingClientRect().top - menu.getBoundingClientRect().top;
    element.style.top = `${top - 5}px`;
    if (element.getBoundingClientRect().right > window.innerWidth) onNoRoom();
  });
  return (
    <div
      {...surface}
      ref={ref}
      role="group"
      aria-label={HEADINGS_ROW.name}
      className={cn(
        PANEL,
        "absolute start-full ms-[calc(--spacing(1.5)-var(--menu-padding)-var(--menu-border-width))] min-w-max font-normal",
        surface.className,
      )}
    >
      {children}
    </div>
  );
}
