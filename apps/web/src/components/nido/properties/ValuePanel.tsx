import { Button, Popover } from "@nido/ui";
import { useImperativeHandle, type ReactNode, type RefObject } from "react";
import { PhonePanel, PhonePanelBody } from "../PhonePanel";
import { useMediaQuery } from "../use-media-query";

const PHONE = "(max-width: 639px)";

/**
 * The menu a property's value is changed in, at its value, or on a phone at the bottom of the
 * screen. `named` puts the property's name on top, where its value doesn't show it.
 */
export function ValuePanel({
  anchor,
  leaving,
  label,
  named,
  initialFocus,
  className,
  onClose,
  onEscape,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  /** Gets `onClose`, for a click on the value's own button. */
  leaving: RefObject<((away: boolean) => void) | null>;
  label: string;
  named: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className: string;
  /** `away` when the focus went elsewhere. */
  onClose(away: boolean): void;
  /** Escape, when it isn't the same as a click outside. */
  onEscape?(): void;
  children: ReactNode;
}) {
  const phone = useMediaQuery(PHONE);
  useImperativeHandle(leaving, () => onClose);
  const content = onEscape ? (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onEscape();
      }}
    >
      {children}
    </div>
  ) : (
    children
  );
  return phone ? (
    <PhonePanel title={label} onClose={onClose} initialFocus={initialFocus} returnFocus={anchor}>
      <PhonePanelBody className="p-0.5">{content}</PhonePanelBody>
    </PhonePanel>
  ) : (
    <Popover
      anchor={anchor}
      sideOffset={6}
      aria-label={label}
      initialFocus={initialFocus}
      className={className}
      onClose={onClose}
    >
      {named ? <PanelName>{label}</PanelName> : null}
      {content}
    </Popover>
  );
}

export function PanelName({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground text-menu truncate px-2 pt-0.5 pb-1.5 leading-normal">
      {children}
    </p>
  );
}

/** Clear and Save, at the end of the menu's last line; `children` start it. */
export function ValuePanelActions({
  onClear,
  onSave,
  children,
}: {
  onClear(): void;
  onSave(): void;
  children?: ReactNode;
}) {
  return (
    <div className="border-border mt-2.5 flex items-center gap-1 border-t pt-2">
      {children}
      <Button variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
        Clear
      </Button>
      <Button size="sm" onClick={onSave}>
        Save
      </Button>
    </div>
  );
}
