import { Button, UiIcon, type SidePanelPosition } from "@nido/ui";
import type { Ref } from "react";
import { InfoTooltip, tooltipOnKeyboardFocus } from "./InfoTooltip";

const TOGGLES = {
  left: {
    icon: "ui.sidebar.toggle",
    open: "Show workspace navigation.",
    close: "Hide workspace navigation.",
  },
  right: {
    icon: "ui.panel.right-toggle",
    open: "Show details and other views.",
    close: "Hide details and other views.",
  },
} as const;

/**
 * A side panel's open or close button; `position` names the panel. "Open left panel" sits in the
 * main panel's top row while the panel is closed and "Close left panel" in its own top row while
 * it's open, each at the same outer end, and the same for the right panel. `empty` dims "Open"
 * while the panel has nothing to show. A tap or a click doesn't show its tooltip when focus lands
 * on it, as when a panel opening or closing puts it there.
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
  const toggle = TOGGLES[position];
  const label = `${action === "open" ? "Open" : "Close"} ${position} panel`;
  return (
    <InfoTooltip
      label={label}
      description={empty ? "Nothing to show for this tab." : toggle[action]}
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
        <UiIcon icon={toggle.icon} />
      </Button>
    </InfoTooltip>
  );
}
