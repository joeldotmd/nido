import { Sheet, SheetContent, SheetTitle } from "@nido/ui";
import type { ReactNode } from "react";

/** On phones, the agent and mode menus share this bottom sheet. */
export function MenuSheet({
  open,
  onOpenChange,
  onCloseAutoFocus,
  title,
  titleClassName = "sr-only",
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onCloseAutoFocus(event: Event): void;
  title: string;
  titleClassName?: string;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        onCloseAutoFocus={onCloseAutoFocus}
        className="rounded-t-sheet max-h-[85dvh] gap-0 px-2 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div
          aria-hidden
          className="bg-muted-foreground/30 rounded-round mx-auto h-1 w-9 shrink-0"
        />
        <SheetTitle className={titleClassName}>{title}</SheetTitle>
        <div className="min-h-0 overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
