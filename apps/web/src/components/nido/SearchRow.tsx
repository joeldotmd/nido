import { Button, UiIcon } from "@nido/ui";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "./InfoTooltip";

type FieldProps = {
  fieldRef: RefObject<HTMLInputElement | null>;
  query: string;
  className?: string;
  onQuery(text: string): void;
  onFind(previous: boolean): void;
  onClose(): void;
};

/** Enter finds the next match, Shift+Enter the previous one, and Escape closes the search. */
export function SearchField({ fieldRef, query, className, onQuery, onFind, onClose }: FieldProps) {
  return (
    <input
      ref={fieldRef}
      // The code editor uses this attribute to focus the search field.
      main-field="true"
      aria-label="Search text"
      placeholder="Search"
      enterKeyHint="search"
      autoComplete="off"
      spellCheck={false}
      value={query}
      onChange={(event) => onQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onFind(event.shiftKey);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
      className={cn(
        "rounded-control h-(--control-size) w-48 min-w-0 border-(length:--control-border-width) border-(--field-edge) bg-transparent px-(--viewer-text-padding-x) text-sm outline-none focus-visible:border-(--field-edge-active)",
        className,
      )}
    />
  );
}

/** Use `end` to replace the count and arrows while keeping the field and close button. */
export function SearchRow({
  fieldRef,
  query,
  count,
  canFind,
  tooltipSide,
  className,
  end,
  onQuery,
  onFind,
  onClose,
}: FieldProps & {
  count: string;
  canFind: boolean;
  tooltipSide: "top" | "bottom";
  end?: ReactNode;
}) {
  const buttons = [
    { label: "Find previous", shortcut: "Shift+Enter", icon: "ui.find.previous", previous: true },
    { label: "Find next", shortcut: "Enter", icon: "ui.find.next", previous: false },
  ] as const;
  return (
    <div
      role="search"
      className={cn(
        "flex items-center gap-(--viewer-bar-gap) p-(--viewer-bar-padding)",
        className && ["nido-floating-surface rounded-surface", className],
      )}
    >
      <SearchField {...{ fieldRef, query, onQuery, onFind, onClose }} />
      {end ?? (
        <>
          <span className="text-muted-foreground px-(--viewer-text-padding-x) text-sm whitespace-nowrap tabular-nums">
            {count}
          </span>
          {buttons.map((button) => (
            <InfoTooltip
              key={button.label}
              label={button.label}
              shortcut={button.shortcut}
              side={tooltipSide}
              wrapTrigger
            >
              <Button
                variant="ghost"
                size="icon-control"
                aria-label={button.label}
                disabled={!canFind}
                onClick={() => onFind(button.previous)}
              >
                <UiIcon icon={button.icon} size={16} />
              </Button>
            </InfoTooltip>
          ))}
        </>
      )}
      <InfoTooltip label="Close search" shortcut="Esc" side={tooltipSide}>
        <Button variant="ghost" size="icon-control" aria-label="Close search" onClick={onClose}>
          <UiIcon icon="ui.find.close" size={16} />
        </Button>
      </InfoTooltip>
    </div>
  );
}
