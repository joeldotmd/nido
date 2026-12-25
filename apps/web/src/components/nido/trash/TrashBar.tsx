import type { CSSProperties, ReactNode } from "react";
import { Button, STATUS_BUTTON_TINT, UiIcon } from "@nido/ui";

/** The tints a hovered and a pressed button take, from the constant the contrast test reads. */
const tints = {
  "--bar-tint-hover": `${STATUS_BUTTON_TINT.hover}%`,
  "--bar-tint-pressed": `${STATUS_BUTTON_TINT.pressed}%`,
} as CSSProperties;

/**
 * The red bar of a trashed item, or of a Page deleted while open: `line`, then its buttons, on a
 * row each where they don't fit on one. A screen reader hears it as it appears.
 */
export function TrashBar({ line, children }: { line: string; children: ReactNode }) {
  return (
    <div
      role="status"
      aria-label="Trash"
      style={tints}
      className="bg-status-error text-status-error-foreground shrink-0 px-5 py-2"
    >
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-center">
        <p className="text-ui-sm">{line}</p>
        <div className="flex items-center gap-2">{children}</div>
      </div>
    </div>
  );
}

/** A button on the red bar: outlined in the bar's text color, tinted deeper when hovered or pressed. */
const BAR_BUTTON =
  "border-status-error-foreground text-status-error-foreground dark:border-status-error-foreground hover:text-status-error-foreground rounded-full bg-transparent hover:bg-[color-mix(in_srgb,var(--status-error-foreground)_var(--bar-tint-hover),var(--status-error))] active:bg-[color-mix(in_srgb,var(--status-error-foreground)_var(--bar-tint-pressed),var(--status-error))] dark:bg-transparent dark:hover:bg-[color-mix(in_srgb,var(--status-error-foreground)_var(--bar-tint-hover),var(--status-error))]";

/** "Restore" on the red bar, with the turn-back arrow. */
export function TrashBarRestore({
  disabled = false,
  onRestore,
}: {
  disabled?: boolean;
  onRestore(): void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={onRestore}
      className={BAR_BUTTON}
    >
      <UiIcon icon="ui.action.restore" />
      Restore
    </Button>
  );
}

/** "Delete" on the red bar, with the plain X. It asks first; `onDelete` gets the button. */
export function TrashBarDelete({
  disabled = false,
  onDelete,
}: {
  disabled?: boolean;
  onDelete(button: HTMLButtonElement): void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={(event) => onDelete(event.currentTarget)}
      className={BAR_BUTTON}
    >
      <UiIcon icon="ui.action.delete" />
      Delete
    </Button>
  );
}
