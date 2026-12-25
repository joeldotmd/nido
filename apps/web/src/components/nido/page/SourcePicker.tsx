import { cn, Input, Popover, UiIcon, type PopoverAnchor } from "@nido/ui";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { KINDS, languageChoices, matchingChoices, type SourceChoice } from "./source-kinds";

/** The name with the letters `query` found shown in bold. */
function Found({ name, query }: { name: string; query: string }) {
  const at = query === "" ? -1 : name.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return <span>{name}</span>;
  return (
    <span>
      {name.slice(0, at)}
      <b className="font-bold">{name.slice(at, at + query.length)}</b>
      {name.slice(at + query.length)}
    </span>
  );
}

/**
 * The picker a code block's or a closed fence's label opens. Its search field takes the focus,
 * `current` is checked, and typing highlights the first match, which Enter picks.
 */
export function SourcePicker({
  anchor,
  current,
  onPick,
  onClose,
}: {
  anchor: PopoverAnchor;
  current: SourceChoice | null;
  onPick(choice: SourceChoice): void;
  onClose(): void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const ids = useId();
  const [query, setQuery] = useState("");
  const found = query.trim();
  const shown = found === "" ? [...KINDS, ...languageChoices()] : matchingChoices(found);
  // The highlighted row: the current one at first, the first match while searching.
  const [highlight, setHighlight] = useState<SourceChoice | null>(current ?? shown[0] ?? null);
  const active = highlight !== null && shown.includes(highlight) ? highlight : null;
  const rowId = (choice: SourceChoice) => `${ids}-row-${shown.indexOf(choice)}`;

  // Open with the current choice in the list's middle, then keep the highlight in view. The list
  // sets its own scroll, because the popup may not be placed yet. It's held in state because the
  // popup mounts it after the first render.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    const row = active === null ? null : document.getElementById(rowId(active));
    if (box === null || row === null) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (!opened.current) box.scrollTop = top - (box.clientHeight - row.offsetHeight) / 2;
    else if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
    opened.current = true;
  });

  function search(value: string) {
    setQuery(value);
    const trimmed = value.trim();
    setHighlight(
      trimmed === "" ? (current ?? KINDS[0] ?? null) : (matchingChoices(trimmed)[0] ?? null),
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (active !== null) onPick(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (shown.length === 0) return;
      const at = active === null ? -1 : shown.indexOf(active);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight(shown[Math.min(Math.max(at + step, 0), shown.length - 1)] ?? null);
    }
  }

  const row = (choice: SourceChoice) => {
    const checked = choice === current;
    return (
      <div
        key={choice.label}
        id={rowId(choice)}
        role="option"
        aria-selected={choice === active}
        aria-checked={checked}
        data-highlighted={choice === active ? "" : undefined}
        className="text-menu rounded-menu-item data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground relative flex cursor-default items-center px-2 py-[5px] select-none"
        // The field keeps the focus.
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => setHighlight(choice)}
        onClick={() => onPick(choice)}
      >
        <Found name={choice.label} query={found} />
        {checked ? (
          <span className="ml-auto flex pl-4">
            <UiIcon icon="ui.menu.checked" size={16} />
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      initialFocus={field}
      sideOffset={4}
      aria-label="Kind and language"
      className="w-56 max-w-[calc(100vw-20px)] p-(--menu-padding)"
    >
      <div className="relative m-0.5 mb-1">
        <UiIcon
          icon="ui.search"
          size={16}
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
        />
        <Input
          ref={field}
          role="combobox"
          aria-label="Search"
          aria-expanded
          aria-controls={`${ids}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active === null ? undefined : rowId(active)}
          placeholder="Search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => search(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-8 rounded-full bg-transparent pl-8 dark:bg-transparent"
        />
      </div>
      <div
        ref={setBox}
        id={`${ids}-list`}
        role="listbox"
        aria-label="Kinds and languages"
        className={cn("relative max-h-58 overflow-y-auto", shown.length === 0 && "hidden")}
      >
        {found === "" ? (
          <>
            {KINDS.map(row)}
            <div role="separator" className="bg-border -mx-(--menu-padding) my-1 h-px" />
            {languageChoices().map(row)}
          </>
        ) : (
          shown.map(row)
        )}
      </div>
      {shown.length === 0 ? (
        <p className="text-menu text-muted-foreground px-2 pt-1.5 pb-2">No matches</p>
      ) : null}
    </Popover>
  );
}
