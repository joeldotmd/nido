import type { ItemSummary } from "@nido/core/content-contract";
import {
  Button,
  cn,
  FIELD_ON_GLASS,
  Input,
  Popover,
  type PopoverAnchor,
  UiIcon,
  useOnScreenKeyboard,
  useOnScreenKeyboardHeight,
} from "@nido/ui";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { aboveKeyboard } from "../above-keyboard";
import { readLinkBox, REFUSAL_PAUSE_MS, refusalShown, type LinkBoxRefusal } from "./link-box-rules";
import { OnGlass } from "../OnGlass";
import { PageSearchRows } from "./PageSearchRows";
import { useMarkedPage, type PagesFound } from "./use-marked-page";

/**
 * `onQuery` gets the letters to find Pages by, or "" while the field is empty or holds a link.
 * `found` is null until the search answers.
 */
export type LinkBoxPageSearch = {
  found: PagesFound | null;
  nestName: string;
  onQuery(query: string): void;
  /** Takes the Page picked, and the text typed for its link in the box's Text field, if any. */
  onPick(page: ItemSummary, text: string | null): void;
};

/**
 * What the Link box starts with. A link to a Page or a heading starts as a chip with its name, not
 * as an address.
 */
export type LinkBoxStart =
  | { kind: "empty" }
  | { kind: "address"; href: string }
  | { kind: "chip"; icon: ReactNode; name: string };

/** What "Apply" writes: an address, with the text for a new link; null leaves the link as it is. */
export type LinkBoxResult = { href: string; text: string | null } | null;

/**
 * The refused kind shown under the field, once typing has paused on it (`REFUSAL_PAUSE_MS`):
 * each change to `value` starts the pause again.
 */
function useShownRefusal(refused: LinkBoxRefusal | null, value: string): LinkBoxRefusal | null {
  const [shown, setShown] = useState<LinkBoxRefusal | null>(null);
  const showing = shown !== null;
  useEffect(() => {
    if (refused === null) {
      setShown(null);
      return;
    }
    // Once the line shows, it stays while the field holds a refused kind.
    if (showing) {
      setShown(refused);
      return;
    }
    const timer = setTimeout(() => setShown(refused), REFUSAL_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [refused, showing, value]);
  return refused === null ? null : shown;
}

/** A field as a chip and the typing after it: the look `Input` has, around both. */
const FIELD_FRAME =
  "rounded-field flex h-(--control-height) w-full min-w-0 items-center gap-1 border-(length:--control-border-width) border-(--field-edge) bg-(--field-fill) px-(--field-padding-x) shadow-(--field-shadow) has-[input:focus-visible]:border-(--field-edge-active)";

/**
 * With `withText`, for a new link with nothing selected, a second labelled field takes the link's
 * text. Otherwise "Link" is for screen readers only. "Apply" and Enter do nothing until the field
 * holds a link (`readLinkBox`) or a chip. A refused address shows its reason once typing pauses.
 */
export function LinkBox({
  start,
  withText,
  anchor,
  pageSearch,
  onApply,
  onClose,
}: {
  start: LinkBoxStart;
  withText: boolean;
  anchor: PopoverAnchor;
  pageSearch?: LinkBoxPageSearch;
  onApply(result: LinkBoxResult): void;
  onClose(): void;
}) {
  const ids = { link: useId(), text: useId(), refusal: useId(), pages: useId() };
  const field = useRef<HTMLInputElement>(null);
  const [chip, setChip] = useState(start.kind === "chip" ? start : null);
  const [value, setValue] = useState(start.kind === "address" ? start.href : "");
  const [text, setText] = useState("");
  const reading = readLinkBox(value);
  const refusal = useShownRefusal(
    chip === null && reading.kind === "refused" ? reading.reason : null,
    value,
  );
  const keyboard = useOnScreenKeyboard();
  const keyboardHeight = useOnScreenKeyboardHeight();
  const ready = chip !== null || reading.kind === "link";
  // Pages are found by letters only: not with the field empty, a chip in it, or a link of any kind.
  const query = chip === null && reading.kind === "text" ? value.trim() : "";
  const onQuery = pageSearch?.onQuery;
  useEffect(() => onQuery?.(query), [onQuery, query]);
  const found = query === "" ? null : (pageSearch?.found ?? null);
  const { row, mark, move, pick } = useMarkedPage(found, query, (page) =>
    pageSearch?.onPick(page, withText ? text : null),
  );
  const rowId = (index: number) => `${ids.pages}-${index}`;

  // Focus the field at once, so keystrokes right after the shortcut don't reach the Page. Select a
  // link's address so typing or pasting replaces it.
  const focused = useRef(false);
  const attachField = useCallback((element: HTMLInputElement | null) => {
    field.current = element;
    if (!element || focused.current) return;
    focused.current = true;
    element.focus();
    element.select();
  }, []);

  function apply() {
    if (chip !== null) onApply(null);
    else if (reading.kind === "link") onApply({ href: reading.href, text: withText ? text : null });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      // Letters pick a Page they find, once their search answers.
      if (pageSearch !== undefined && query !== "") pick();
      else if (ready) apply();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && row >= 0) {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    }
  }

  const linkField = (
    <Input
      ref={attachField}
      id={ids.link}
      value={value}
      placeholder={chip === null ? "Page name or link" : undefined}
      autoComplete="off"
      spellCheck={false}
      aria-invalid={refusal !== null ? true : undefined}
      aria-describedby={refusal !== null ? ids.refusal : undefined}
      aria-controls={found === null ? undefined : ids.pages}
      aria-activedescendant={row < 0 ? undefined : rowId(row)}
      className={cn(
        !keyboard && FIELD_ON_GLASS,
        chip !== null &&
          "h-auto border-0 bg-transparent bg-none p-0 shadow-none dark:bg-transparent",
      )}
      onChange={(event) => {
        setChip(null);
        setValue(event.target.value);
      }}
      onKeyDown={onKeyDown}
    />
  );
  // One frame around the field either way, so clearing the chip keeps the field and its focus.
  const shownField = (
    <div className={chip === null ? "contents" : cn(FIELD_FRAME, !keyboard && FIELD_ON_GLASS)}>
      {chip === null ? null : (
        <span className="bg-background dark:bg-accent text-menu rounded-chip -ml-1.5 inline-flex h-[26px] min-w-0 flex-none items-center gap-1.5 pr-1 pl-2">
          <OnGlass glass={!keyboard}>{chip.icon}</OnGlass>
          <span className="truncate">{chip.name}</span>
          <button
            type="button"
            aria-label="Clear"
            className="text-muted-foreground hover:text-foreground rounded-icon-button inline-flex size-5 items-center justify-center"
            onClick={() => {
              setChip(null);
              field.current?.focus();
            }}
          >
            <UiIcon icon="ui.action.close" className="size-3.5" />
          </button>
        </span>
      )}
      {linkField}
    </div>
  );
  const refusalLine =
    refusal === null ? null : (
      <div
        id={ids.refusal}
        className={cn(
          "text-menu text-destructive-text flex basis-full items-start gap-1.5",
          keyboard ? "order-first px-1.5" : "pr-1.5 pl-3",
        )}
      >
        <UiIcon icon="nido.link.broken" className="mt-0.5 flex-none" />
        <span>{refusalShown(refusal)}</span>
      </div>
    );
  // Under the field on desktop; above it on a phone, where the keyboard is under it.
  const pagesFound =
    found === null || pageSearch === undefined ? null : (
      <div className={cn("flex basis-full flex-col", keyboard && "order-first")}>
        {found.pages.length === 0 ? (
          <p
            className={cn(
              "text-menu text-muted-foreground",
              keyboard ? "px-3 py-1.5" : "px-2 py-1",
            )}
          >
            No pages match.
          </p>
        ) : (
          <div
            id={ids.pages}
            role="listbox"
            aria-label="Pages"
            className={cn(
              "flex flex-col overflow-y-auto",
              keyboard ? "max-h-[180px]" : "max-h-[280px]",
            )}
          >
            <OnGlass glass={!keyboard}>
              <PageSearchRows
                pages={found.pages}
                nestName={pageSearch.nestName}
                active={row}
                rowId={rowId}
                phone={keyboard}
                onPoint={mark}
                onPick={(page) => pageSearch.onPick(page, withText ? text : null)}
              />
            </OnGlass>
          </div>
        )}
      </div>
    );
  const applyButton = (
    <Button type="button" disabled={!ready} onClick={apply} className="flex-none">
      Apply
    </Button>
  );

  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      initialFocus={field}
      aria-label={withText ? undefined : "Link"}
      data-on-keyboard={keyboard ? "chrome" : undefined}
      glass={!keyboard}
      // On a phone, full width above the keyboard: the same box, so the focus stays in it.
      positionerClassName={
        keyboard
          ? "!fixed !inset-x-0 !top-auto !bottom-(--keyboard-height) !w-auto !transform-none"
          : undefined
      }
      positionerStyle={keyboard ? aboveKeyboard(keyboardHeight) : undefined}
      className={cn(
        keyboard
          ? "bg-chrome border-divider w-full rounded-none border-0 border-t p-2 shadow-none"
          : "max-w-[calc(100vw-20px)]",
        !keyboard && (withText ? "w-[340px] p-4" : "w-[372px] p-2"),
      )}
    >
      {withText ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={ids.link} className="text-control font-medium">
            Link
          </label>
          {refusal !== null && keyboard ? refusalLine : null}
          {keyboard ? pagesFound : null}
          {shownField}
          {refusal !== null && !keyboard ? refusalLine : null}
          {keyboard ? null : pagesFound}
          <label htmlFor={ids.text} className="text-control mt-1 font-medium">
            Text
          </label>
          <div className={cn("flex items-center gap-2", !keyboard && "flex-col items-stretch")}>
            <Input
              id={ids.text}
              className={keyboard ? undefined : FIELD_ON_GLASS}
              value={text}
              placeholder="Text"
              autoComplete="off"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
            />
            <div className={cn(!keyboard && "mt-1 flex justify-end")}>{applyButton}</div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={ids.link} className="sr-only">
            Link
          </label>
          <div className="min-w-0 flex-1">{shownField}</div>
          {applyButton}
          {refusalLine}
          {pagesFound}
        </div>
      )}
    </Popover>
  );
}
