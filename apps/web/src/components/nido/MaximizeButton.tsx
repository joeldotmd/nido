import { Button, UiIcon, type UiIconSize } from "@nido/ui";
import { InfoTooltip } from "./InfoTooltip";
import { useShortcutHint } from "./keyboard-shortcuts";

/**
 * Its accessible name stays "Maximize" and its pressed state says whether the panel is maximized.
 * The tooltip names what a press does next, with the shortcut.
 * Maximize uses the panel’s top row size by default. Pass `iconSize="default"` in a page’s own
 * toolbar.
 */
export function MaximizeButton({
  maximized,
  onToggle,
  iconSize = "top-row",
}: {
  maximized: boolean;
  onToggle(): void;
  iconSize?: UiIconSize;
}) {
  const shortcut = useShortcutHint("layout.toggleMaximize");
  return (
    <InfoTooltip
      label={maximized ? "Restore" : "Maximize"}
      description={
        maximized ? "Show the hidden interface elements again." : "Fill the window with this panel."
      }
      shortcut={shortcut}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Maximize"
        aria-pressed={maximized}
        onClick={onToggle}
        className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      >
        <UiIcon icon={maximized ? "ui.panel.restore" : "ui.panel.maximize"} size={iconSize} />
      </Button>
    </InfoTooltip>
  );
}
