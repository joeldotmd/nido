import {
  Sheet,
  SheetContent,
  SheetTitle,
  useOnScreenKeyboard,
  useOnScreenKeyboardHeight,
} from "@nido/ui";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * A panel at the bottom of a phone's screen, over the dimmed page, with `title` above what it
 * shows. It grows with that up to most of the screen and stays above the on-screen keyboard. Once
 * it's gone, `returnFocus` takes the focus unless something else has it: until then the panel
 * holds on to it. What scrolls in it is a `PhonePanelBody`.
 */
export function PhonePanel({
  title,
  onClose,
  onEscape,
  initialFocus,
  returnFocus,
  children,
}: {
  title: ReactNode;
  /** `away` is never true: the panel covers the page, so nothing else can take the focus. */
  onClose(away: boolean): void;
  /** Use this when Escape should behave differently from tapping outside the panel. */
  onEscape?: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const keyboardOpen = useOnScreenKeyboard();
  const keyboard = useOnScreenKeyboardHeight();
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose(false))}>
      <SheetContent
        side="bottom"
        data-on-keyboard={keyboardOpen ? "popover" : undefined}
        showCloseButton={false}
        aria-describedby={undefined}
        onEscape={onEscape}
        onOpenAutoFocus={(event) => {
          if (!initialFocus) return;
          event.preventDefault();
          initialFocus.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) returnFocus.current?.focus();
        }}
        className="rounded-t-sheet gap-2 px-3 pt-3"
        style={{ bottom: keyboard, maxHeight: `calc(85dvh - ${keyboard}px)` }}
      >
        <div
          aria-hidden
          className="bg-muted-foreground/30 rounded-round mx-auto h-1 w-9 shrink-0"
        />
        <SheetTitle className="flex items-center px-3">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/** The space under the last row of a panel; what's above it scrolls to the screen's edge. */
export const PANEL_END = "max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]";

export function PhonePanelBody({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("min-h-0 overflow-y-auto", PANEL_END, className)}>{children}</div>;
}
