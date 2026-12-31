import type { FocusEvent, ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nido/ui";

type InfoTooltipProps = {
  label: ReactNode;
  description?: string;
  /** The keyboard shortcut that does the same, shown after the label. */
  shortcut?: string;
  children: ReactElement;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  wrapTrigger?: boolean;
  /** Set to false when pressing and holding already has another action. */
  pressAndHold?: boolean;
  /** Which side of the trigger it shows on: below by default, above for controls at the bottom. */
  side?: "top" | "bottom";
};

/**
 * A trigger's `onFocus` for a button that gets focus when a panel opens or closes. After a tap or a
 * click its tooltip would open over the panel, so only keyboard focus shows it.
 */
export function tooltipOnKeyboardFocus(event: FocusEvent<HTMLElement>) {
  if (!event.currentTarget.matches(":focus-visible")) event.preventDefault();
}

export function InfoTooltip({
  label,
  description,
  shortcut,
  children,
  open,
  onOpenChange,
  wrapTrigger = false,
  pressAndHold = true,
  side = "bottom",
}: InfoTooltipProps) {
  const trigger = wrapTrigger ? <span className="inline-flex">{children}</span> : children;

  return (
    // Remount the tooltip when the wrapper changes. Otherwise it listens to the old trigger.
    <Tooltip key={wrapTrigger ? "wrapped" : "plain"} open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild pressAndHold={pressAndHold}>
        {trigger}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={7} className="max-w-64">
        {description || shortcut ? (
          <span className="flex flex-col gap-0.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{label}</span>
              {shortcut ? <kbd className="text-background/75 font-sans">{shortcut}</kbd> : null}
            </span>
            {description ? (
              <span className="text-background/75 leading-4">{description}</span>
            ) : null}
          </span>
        ) : (
          label
        )}
      </TooltipContent>
    </Tooltip>
  );
}
