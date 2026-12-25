import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import type { RefCallback } from "react";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "../InfoTooltip";
import { InlineCodeText } from "../InlineCodeText";
import { ItemIcon } from "../ItemIcon";
import { useMediaQuery } from "../use-media-query";

/** Narrower than this, a list's "New" is a floating button instead of one beside the search box. */
export const PHONE = "(max-width: 639px)";

/** A choice in the menu "New" opens, such as "Folder" in the Explorer. */
export type NewItemChoice = {
  label: string;
  /** What it makes, drawn with the icon the Explorer gives that kind. */
  kind: "page" | "container" | "file" | "project";
  onSelect(): void;
};

type NewItemButtonProps = {
  /** What it does, such as "New page", or "New" when it opens `menu`: its name and its tooltip. */
  label: string;
  /** The tooltip, when it says more than `label`, with the names it quotes in backticks. */
  tooltip?: string;
  /** Pressing it makes the item. Ignored with `menu`. */
  onNew?(): void;
  /** Pressing it opens these choices instead. */
  menu?: NewItemChoice[];
  /** The item is being made: pressing it again does nothing. Not `disabled`, which drops focus. */
  busy?: boolean;
  buttonRef?: RefCallback<HTMLButtonElement>;
  /** Runs as the menu closes; cancelling it keeps focus where a choice put it. */
  onMenuCloseAutoFocus?(event: Event): void;
  /** The key that does the same, shown in the tooltip after the label. */
  shortcut?: string;
};

/**
 * A list's "New": a square "+" beside the search box on a computer, or a floating pill with its
 * label on a phone, where `NewItemFloat` places it.
 */
export function NewItemButton({
  label,
  tooltip,
  onNew,
  menu,
  busy = false,
  buttonRef,
  onMenuCloseAutoFocus,
  shortcut,
  phone,
}: NewItemButtonProps & { phone: boolean }) {
  const button = (
    <Button
      ref={buttonRef}
      size={phone ? "lg" : "icon-sm"}
      aria-label={phone ? undefined : label}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={
        menu
          ? undefined
          : () => {
              if (!busy) onNew?.();
            }
      }
      className={cn(
        phone &&
          "shadow-nido-floating pointer-events-auto h-(--touch-target-size) rounded-full px-(--button-padding-x) has-[>svg]:px-(--button-padding-x)",
        busy && "opacity-60",
      )}
    >
      <UiIcon icon="ui.action.add" size="text" />
      {phone ? label : null}
    </Button>
  );
  const tip = tooltip === undefined ? label : <InlineCodeText message={tooltip} />;
  if (!menu) {
    return phone ? (
      button
    ) : (
      <InfoTooltip label={tip} shortcut={shortcut}>
        {button}
      </InfoTooltip>
    );
  }
  const trigger = <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>;
  return (
    <DropdownMenu modal={false}>
      {phone ? trigger : <InfoTooltip label={tip}>{trigger}</InfoTooltip>}
      <DropdownMenuContent
        aria-label={label}
        side={phone ? "top" : "bottom"}
        align="end"
        onCloseAutoFocus={onMenuCloseAutoFocus}
      >
        {menu.map((choice) => (
          <DropdownMenuItem key={choice.label} onSelect={choice.onSelect}>
            <ItemIcon kind={choice.kind} />
            {choice.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function useNewItemFloats(): boolean {
  return useMediaQuery(PHONE);
}

/**
 * The phone's floating "New", over the bottom right of the list: 16px from its edges, and above
 * the screen's safe area.
 */
export function NewItemFloat(props: NewItemButtonProps) {
  return (
    <div className="pointer-events-none absolute right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-10">
      <NewItemButton {...props} phone />
    </div>
  );
}
