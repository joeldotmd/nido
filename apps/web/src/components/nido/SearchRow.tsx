import { Button, UiIcon, useGlassTheme } from "@nido/ui";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "./InfoTooltip";

const buttons = [
  { label: "Find previous", shortcut: "Shift+Enter", icon: "ui.find.previous", previous: true },
  { label: "Find next", shortcut: "Enter", icon: "ui.find.next", previous: false },
] as const;

/**
 * Reserve room for the count so the field keeps its width as you type. Long queries scroll
 * sideways inside the field. A failed search replaces the count and arrows with `failure`.
 */
export function SearchRow({
  fieldRef,
  query,
  count,
  none,
  canFind,
  phone,
  tooltipSide,
  failure,
  onQuery,
  onFind,
  onClose,
}: {
  fieldRef: RefObject<HTMLInputElement | null>;
  query: string;
  /** The visible count, such as "2/6". A separate live region announces the result. */
  count: string;
  /** Shows the count in red. */
  none: boolean;
  canFind: boolean;
  phone: boolean;
  tooltipSide: "top" | "bottom";
  failure?: ReactNode;
  onQuery(text: string): void;
  onFind(previous: boolean): void;
  onClose(): void;
}) {
  const size = phone ? "size-11" : undefined;
  const iconSize = phone ? 20 : 16;
  const surface = useGlassTheme(!phone);
  return (
    <div
      {...surface}
      role="search"
      className={cn(
        surface.className,
        "flex items-center",
        phone
          ? "bg-background border-divider w-full shrink-0 border-y ps-1"
          : "nido-floating-surface rounded-surface relative gap-(--viewer-bar-gap) p-(--viewer-bar-padding)",
      )}
    >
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
          "min-w-0 bg-transparent px-(--viewer-text-padding-x) outline-none",
          phone
            ? "h-11 flex-1 px-3 text-base"
            : "rounded-control h-(--control-size) w-48 border-(length:--control-border-width) border-(--field-edge) text-sm focus-visible:border-(--field-edge-active)",
        )}
      />
      {failure ?? (
        <>
          <span
            aria-hidden
            className={cn(
              "shrink-0 px-(--viewer-text-padding-x) text-end text-sm whitespace-nowrap tabular-nums",
              phone ? "min-w-18" : "min-w-14",
              none ? "text-destructive-text" : "text-muted-foreground",
            )}
          >
            {count}
          </span>
          {phone ? <div className="bg-divider mx-1 h-5 w-px shrink-0" /> : null}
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
                className={cn(size, phone && "disabled:bg-transparent")}
                aria-label={button.label}
                disabled={!canFind}
                onClick={() => onFind(button.previous)}
              >
                <UiIcon icon={button.icon} size={iconSize} />
              </Button>
            </InfoTooltip>
          ))}
        </>
      )}
      <InfoTooltip label="Close search" shortcut="Esc" side={tooltipSide}>
        <Button
          variant="ghost"
          size="icon-control"
          className={size}
          aria-label="Close search"
          onClick={onClose}
        >
          <UiIcon icon="ui.find.close" size={iconSize} />
        </Button>
      </InfoTooltip>
    </div>
  );
}
