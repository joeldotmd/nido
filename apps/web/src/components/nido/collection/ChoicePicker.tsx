import type { FieldDefinition } from "@nido/core/fields-contract";
import {
  Button,
  Checkbox,
  Popover,
  Sheet,
  SheetContent,
  SheetTitle,
  UiIcon,
  useOnScreenKeyboardHeight,
  type PopoverAnchor,
} from "@nido/ui";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "../use-media-query";
import { choiceSections, rowName, type ChoiceRow } from "./choice-rows";
import { ChoiceChip } from "./ChoiceChip";
import { ChoiceMenu, type ChoiceChange } from "./ChoiceMenu";

const PHONE = "(max-width: 639px)";

/** The space under the last row of a phone's panel; what's above it scrolls to the screen's edge. */
const PANEL_END = "max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]";

type PickerProps = {
  definition: FieldDefinition;
  /** The value's choices, those its property doesn't list included. */
  picked: readonly string[];
  /** The new value, a choice to add to the property included. */
  onPick(picked: string[]): void;
  /** Changes a choice wherever it's used; without it, choices have no "…". */
  onChangeChoice?: (choice: string, change: ChoiceChange) => void;
  /** `away` when the focus goes elsewhere, so it stays there. */
  onClose(away: boolean): void;
};

/**
 * Picks a property's choices: one, which closes it, or several, each with a checkbox. Typing finds
 * a choice, or offers to add what was typed. "…" on a choice changes its color, and a status's
 * group. It opens at `anchor`, and on a phone as a panel at the bottom of the screen.
 */
export function ChoicePicker({ anchor, ...props }: PickerProps & { anchor: PopoverAnchor }) {
  const field = useRef<HTMLInputElement>(null);
  const phone = useMediaQuery(PHONE);
  const { name } = props.definition;
  // Kept here so going back from a choice's menu on a phone keeps what was typed.
  const [query, setQuery] = useState("");
  const search = { field, query, onQuery: setQuery };
  if (phone) return <PhonePicker {...search} {...props} />;
  return (
    <Popover
      anchor={anchor}
      onClose={props.onClose}
      initialFocus={field}
      sideOffset={4}
      aria-label={name}
      className="flex max-h-[min(28rem,var(--available-height))] w-72 max-w-[calc(100vw-20px)] flex-col p-(--menu-padding)"
    >
      <Choices {...search} {...props} />
    </Popover>
  );
}

type Search = {
  field: RefObject<HTMLInputElement | null>;
  query: string;
  onQuery(query: string): void;
};

/** The panel grows with its choices up to most of the screen, then they scroll. */
function PhonePicker(props: PickerProps & Search) {
  const { field, definition, onChangeChoice, onClose } = props;
  const keyboard = useOnScreenKeyboardHeight();
  const [open, setOpen] = useState<string | null>(null);
  const choice = definition.choices.find(({ name }) => name === open);
  return (
    <Sheet open onOpenChange={(next) => (next ? undefined : onClose(false))}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus({ preventScroll: true });
        }}
        // The cell that opened it takes the focus back itself.
        onCloseAutoFocus={(event) => event.preventDefault()}
        className="rounded-t-sheet gap-2 px-3 pt-3"
        style={{ bottom: keyboard, maxHeight: `calc(85dvh - ${keyboard}px)` }}
      >
        <div
          aria-hidden
          className="bg-muted-foreground/30 rounded-round mx-auto h-1 w-9 shrink-0"
        />
        {choice && onChangeChoice ? (
          <>
            <SheetTitle className="flex items-center">
              <Button variant="ghost" size="sm" onClick={() => setOpen(null)}>
                <UiIcon icon="ui.navigation.back" />
                <span className="sr-only">Back to {definition.name}, from</span>
                {choice.name}
              </Button>
            </SheetTitle>
            <div className={cn("min-h-0 overflow-y-auto", PANEL_END)}>
              <ChoiceMenu
                choice={choice}
                type={definition.type}
                onChange={(change) => onChangeChoice(choice.name, change)}
              />
            </div>
          </>
        ) : (
          <>
            <SheetTitle className="px-3">{definition.name}</SheetTitle>
            <Choices onOpenChoice={setOpen} {...props} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The search field with what's picked in it, and the choices under it. */
function Choices({
  field,
  query,
  onQuery,
  definition,
  picked,
  onPick,
  onChangeChoice,
  onOpenChoice,
  onClose,
}: PickerProps &
  Search & {
    /** Shows a choice's menu in the picker's place; without it, the menu opens beside the picker. */
    onOpenChoice?: (choice: string) => void;
  }) {
  const ids = useId();
  const several = definition.type === "multi-choice";
  const sections = choiceSections(definition, picked, query);
  const rows = sections.flatMap((section) => section.rows);
  const [highlight, setHighlight] = useState<string | null>(picked[0] ?? null);
  const active = rows.find((row) => rowName(row) === highlight) ?? rows[0];
  const rowId = (row: ChoiceRow) => `${ids}-row-${rows.indexOf(row)}`;
  const activeId = active && rowId(active);
  const [menu, setMenu] = useState<{ choice: string; button: HTMLElement } | null>(null);
  const closeMenu = (away: boolean) => {
    setMenu(null);
    if (!away) field.current?.focus();
  };
  const menuChoice = definition.choices.find(({ name }) => name === menu?.choice);

  // Keeps the highlight in view. The list sets its own scroll, because the panel may not be placed
  // yet; a row under a group's name shows that too when it's the list's first.
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = list.current;
    const row = activeId === undefined ? null : document.getElementById(activeId)?.parentElement;
    if (!box || !row) return;
    const bottom = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [activeId]);

  const search = (typed: string) => {
    onQuery(typed);
    setHighlight(null);
  };
  const remove = (name: string) => {
    onPick(picked.filter((other) => other !== name));
    field.current?.focus();
  };
  const pick = (row: ChoiceRow) => {
    const name = rowName(row);
    // Adding a value it has already saves it again, which adds it to the property.
    const adds = row.kind === "add";
    if (several) {
      if (adds) onPick(picked.includes(name) ? [...picked] : [...picked, name]);
      else if (picked.includes(name)) remove(name);
      else onPick([...picked, name]);
      field.current?.focus();
      onQuery("");
      setHighlight(name);
      return;
    }
    // The file may list several; a click on one of those keeps only that one.
    const isOnly = picked.length === 1 && picked.includes(name);
    onPick(isOnly && !adds ? [] : [name]);
    onClose(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      // Holding the Enter that opened the picker, or that picked, doesn't pick again.
      if (active && !event.repeat) pick(active);
    } else if (event.key === "Backspace" && query === "" && !event.repeat) {
      const last = picked.at(-1);
      if (last !== undefined) remove(last);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const at = active ? rows.indexOf(active) : -1;
      const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) setHighlight(rowName(next));
    }
  };

  const drawRow = (row: ChoiceRow) => {
    const name = rowName(row);
    const isActive = row === active;
    const isPicked = row.kind === "choice" && picked.includes(name);
    return (
      <div
        key={`${row.kind} ${name}`}
        data-highlighted={isActive ? "" : undefined}
        className="group/choice rounded-menu-item data-[highlighted]:bg-accent flex min-h-9 items-center pr-2 max-sm:min-h-11"
        onMouseMove={() => setHighlight(name)}
      >
        <div
          id={rowId(row)}
          role="option"
          aria-selected={isPicked}
          className="flex min-w-0 flex-1 cursor-default items-center gap-2 self-stretch pl-3 select-none"
          // The field keeps the focus.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(row)}
        >
          {row.kind === "add" ? (
            <>
              <UiIcon icon="ui.action.add" size={18} />
              <span className="text-menu flex min-w-0 items-center gap-1.5">
                Add
                <ChoiceChip name={name} definition={definition} asNew />
                {row.picked ? <span className="shrink-0">to the choices</span> : null}
              </span>
            </>
          ) : (
            <>
              {several ? (
                <Checkbox
                  checked={isPicked}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="pointer-events-none"
                />
              ) : (
                <span className="flex w-[18px] shrink-0">
                  {isPicked ? <UiIcon icon="ui.menu.checked" size={18} /> : null}
                </span>
              )}
              <ChoiceChip name={name} definition={definition} />
            </>
          )}
        </div>
        {row.kind === "choice" && onChangeChoice ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Change ${name}`}
            aria-expanded={menu?.choice === name}
            // A Tab press from the field reaches the highlighted choice's.
            tabIndex={isActive ? 0 : -1}
            className={cn(
              "max-sm:opacity-100",
              isActive || menu?.choice === name ? "opacity-100" : "opacity-0",
            )}
            onClick={(event) => {
              if (onOpenChoice) onOpenChoice(name);
              else if (menu) closeMenu(false);
              else setMenu({ choice: name, button: event.currentTarget });
            }}
          >
            <UiIcon icon="ui.action.more" />
          </Button>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <div
        className="ring-ring rounded-field m-0.5 mb-1.5 flex min-h-9 shrink-0 flex-wrap items-center gap-1 px-2.5 py-1.5 ring-(length:--focus-ring-width) ring-inset max-sm:min-h-11"
        onClick={() => field.current?.focus()}
      >
        {picked.map((name) => (
          <ChoiceChip
            key={name}
            name={name}
            definition={definition}
            onRemove={() => {
              remove(name);
              if (!several) onClose(false);
            }}
          />
        ))}
        <input
          ref={field}
          role="combobox"
          aria-label={`Find or add a choice for ${definition.name}`}
          aria-expanded
          aria-controls={`${ids}-list`}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder={picked.length === 0 ? "Find or add a choice" : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          className="text-ui-base placeholder:text-muted-foreground min-w-12 flex-1 bg-transparent outline-none"
          onChange={(event) => search(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        ref={list}
        id={`${ids}-list`}
        role="listbox"
        aria-label={definition.name}
        aria-multiselectable={several || undefined}
        className={cn("relative min-h-0 overflow-y-auto", PANEL_END, rows.length === 0 && "hidden")}
      >
        {sections.map(({ label, rows: listed }) => {
          const drawn: ReactNode = listed.map(drawRow);
          if (label === null) return drawn;
          return (
            <div key={label} role="group" aria-label={label}>
              <p aria-hidden="true" className="text-muted-foreground text-ui-sm px-3 pt-2 pb-1">
                {label}
              </p>
              {drawn}
            </div>
          );
        })}
      </div>
      {definition.type === "status" && rows.some((row) => row.kind === "add" && !row.picked) ? (
        <Note>New statuses go in To do.</Note>
      ) : null}
      {rows.length === 0 ? <Note>No choices yet. Type a name to add a choice.</Note> : null}
      {menu && menuChoice && onChangeChoice ? (
        <Popover
          anchor={menu.button}
          side="right"
          sideOffset={20}
          aria-label={menuChoice.name}
          onClose={closeMenu}
          className="w-56 p-(--menu-padding)"
        >
          <ChoiceMenu
            choice={menuChoice}
            type={definition.type}
            onChange={(change) => onChangeChoice(menuChoice.name, change)}
          />
        </Popover>
      ) : null}
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-ui-sm px-3 pt-1 pb-2 max-sm:pb-6">{children}</p>;
}
