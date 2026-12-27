import { Button, UiIcon, type SidePanelPosition } from "@nido/ui";
import type { Ref } from "react";
import { InfoTooltip, tooltipOnKeyboardFocus } from "./InfoTooltip";

const ICONS = { left: "ui.sidebar.toggle", right: "ui.panel.right-toggle" } as const;

/**
 * "Show left panel" sits in the main panel's top row. When the left panel opens, "Hide left panel"
 * takes its place above the activity bar. The right panel works the same way.
 * Only a disabled Show button adds "Nothing to show for this tab." to its tooltip.
 * A tap or click can move focus to the button without showing the tooltip.
 */
export function PanelToggle({
  position,
  action,
  onClick,
  empty = false,
  ref,
}: {
  position: SidePanelPosition;
  action: "open" | "close";
  onClick(): void;
  empty?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const label = `${action === "open" ? "Show" : "Hide"} ${position} panel`;
  return (
    <InfoTooltip
      label={label}
      description={empty ? "Nothing to show for this tab." : undefined}
      wrapTrigger={empty}
    >
      <Button
        ref={ref}
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        disabled={empty}
        onClick={onClick}
        // Dimmed, not boxed: it's the same button, with nothing to show yet.
        className="disabled:bg-transparent disabled:text-current disabled:opacity-(--opacity-dimmed-control)"
        onFocus={tooltipOnKeyboardFocus}
      >
        <UiIcon icon={ICONS[position]} />
      </Button>
    </InfoTooltip>
  );
}
