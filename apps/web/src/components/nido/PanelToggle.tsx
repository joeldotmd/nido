import { Button, UiIcon, type SidePanelPosition } from "@nido/ui";
import type { Ref } from "react";
import { InfoTooltip, tooltipOnKeyboardFocus } from "./InfoTooltip";

const ICONS = { left: "ui.sidebar.toggle", right: "ui.panel.right-toggle" } as const;

/**
 * The button opens or closes the panel named by `position`. It stays above the activity bar as its
 * label changes, for example from “Open left panel” to “Close left panel”. On phones, the open
 * button sits at the corresponding end of the main tab row. `empty` dims "Open" while the panel has
 * nothing to show. A tap or a click doesn't show its tooltip when focus lands on it, as when a
 * panel opening or closing puts it there.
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
  const label = `${action === "open" ? "Open" : "Close"} ${position} panel`;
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
        <UiIcon icon={ICONS[position]} size="top-row" />
      </Button>
    </InfoTooltip>
  );
}
