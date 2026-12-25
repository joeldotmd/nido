import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import * as React from "react";

import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";
import { ModalClose, ModalPopup, ModalRoot, ModalTrigger } from "./modal";

function Sheet({ ...props }: React.ComponentProps<typeof ModalRoot>) {
  return <ModalRoot {...props} />;
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof ModalTrigger>) {
  return <ModalTrigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof ModalClose>) {
  return <ModalClose data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Backdrop>) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      forceRender
      className={cn(
        "nido-motion-fast data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 fixed inset-0 z-50 bg-(--dialog-backdrop) text-(length:--sheet-overlay-text) backdrop-blur-(--dialog-backdrop-blur)",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  overlayProps,
  ...props
}: React.ComponentProps<typeof ModalPopup> & {
  side?: "top" | "right" | "bottom" | "left";
  showCloseButton?: boolean;
  overlayProps?: React.ComponentProps<typeof SheetPrimitive.Backdrop>;
}) {
  return (
    <SheetPortal>
      <SheetOverlay {...overlayProps} />
      <ModalPopup
        data-slot="sheet-content"
        className={cn(
          "nido-motion-panel bg-popover text-popover-foreground text-sheet data-open:animate-in data-closed:animate-out fixed z-50 flex flex-col gap-(--sheet-gap) border-(--sheet-edge) shadow-(--sheet-shadow) outline-none",
          side === "right" &&
            "data-closed:slide-out-to-right data-open:slide-in-from-right inset-y-0 right-0 h-full w-3/4 border-l-(length:--sheet-border-width) sm:max-w-(--sheet-max-width)",
          side === "left" &&
            "data-closed:slide-out-to-left data-open:slide-in-from-left inset-y-0 left-0 h-full w-3/4 border-r-(length:--sheet-border-width) sm:max-w-(--sheet-max-width)",
          side === "top" &&
            "data-closed:slide-out-to-top data-open:slide-in-from-top inset-x-0 top-0 h-auto border-b-(length:--sheet-border-width)",
          side === "bottom" &&
            "data-closed:slide-out-to-bottom data-open:slide-in-from-bottom inset-x-0 bottom-0 h-auto border-t-(length:--sheet-border-width)",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <ModalClose
            data-slot="sheet-close"
            className="nido-motion-fast rounded-icon-button hover:bg-accent focus-visible:ring-ring absolute top-(--sheet-close-offset) right-(--sheet-close-offset) inline-flex size-(--control-height-sm) items-center justify-center bg-(--dialog-close-fill) outline-none [--ui-icon-size:var(--button-icon-size)] focus-visible:ring-(length:--focus-ring-width)"
          >
            <UiIcon icon="ui.action.close" />
            <span className="sr-only">Close</span>
          </ModalClose>
        )}
      </ModalPopup>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-(--sheet-header-gap) p-(--sheet-padding)", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        "mt-auto flex flex-col gap-(--sheet-footer-gap) p-(--sheet-padding)",
        className,
      )}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      // Clear of the Close button, which sits over the header's top end.
      className={cn(
        "text-sheet-title text-foreground me-[calc(var(--control-height-sm)+var(--sheet-close-offset)-var(--sheet-padding))] font-medium",
        className,
      )}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-muted-foreground text-sheet-description", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
};
