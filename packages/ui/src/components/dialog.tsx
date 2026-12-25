import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import * as React from "react";

import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";
import { Button } from "./button";
import { ModalClose, ModalPopup, ModalRoot, ModalTrigger, tabbables } from "./modal";

function Dialog({ ...props }: React.ComponentProps<typeof ModalRoot>) {
  return <ModalRoot {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof ModalTrigger>) {
  return <ModalTrigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof ModalClose>) {
  return <ModalClose data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Backdrop>) {
  // Drawn under a dialog opened from another one too, so the page behind dims once more.
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      forceRender
      className={cn(
        "nido-motion-fast data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 fixed inset-0 z-50 bg-(--dialog-backdrop) backdrop-blur-(--dialog-backdrop-blur)",
        className,
      )}
      {...props}
    />
  );
}

/**
 * If the first control a Tab press reaches is one of the footer's buttons, focus starts on Cancel,
 * so Enter never presses the main action by itself.
 */
function focusOnOpen(event: Event) {
  const popup = event.currentTarget;
  if (!(popup instanceof HTMLElement)) return;
  const footer = tabbables(popup)[0]?.closest('[data-slot="dialog-footer"]');
  const cancel = footer?.querySelector('[data-slot="dialog-cancel"]');
  if (!(cancel instanceof HTMLElement)) return;
  event.preventDefault();
  cancel.focus({ preventScroll: true });
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof ModalPopup> & {
  showCloseButton?: boolean;
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <ModalPopup
        data-slot="dialog-content"
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event);
          if (!event.defaultPrevented) focusOnOpen(event);
        }}
        className={cn(
          "nido-motion-fast bg-popover text-popover-foreground text-dialog data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 rounded-dialog fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-var(--dialog-margin)*2)] translate-x-[-50%] translate-y-[-50%] gap-(--dialog-gap) border-(length:--dialog-border-width) border-(--dialog-edge) p-(--dialog-padding) shadow-(--dialog-shadow) outline-none sm:max-w-(--dialog-max-width)",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <ModalClose
            data-slot="dialog-close"
            className="nido-motion-fast rounded-icon-button hover:bg-accent focus-visible:ring-ring absolute top-(--dialog-close-offset) right-(--dialog-close-offset) inline-flex size-(--control-height-sm) items-center justify-center bg-(--dialog-close-fill) outline-none [--ui-icon-size:var(--button-icon-size)] focus-visible:ring-(length:--focus-ring-width)"
          >
            <UiIcon icon="ui.action.close" />
            <span className="sr-only">Close</span>
          </ModalClose>
        )}
      </ModalPopup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-(--dialog-header-gap) text-center sm:text-left", className)}
      {...props}
    />
  );
}

/**
 * The dialog's buttons: its main actions, then Cancel, which closes it. Stacked on phones, in the
 * same order.
 */
function DialogFooter({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "rounded-b-dialog -mx-(--dialog-footer-padding) -mb-(--dialog-footer-padding) flex flex-col gap-(--dialog-footer-gap) border-t-(length:--dialog-footer-edge-width) bg-(--dialog-footer-fill) p-(--dialog-footer-padding) sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      <ModalClose asChild>
        <Button type="button" variant="outline" data-slot="dialog-cancel">
          Cancel
        </Button>
      </ModalClose>
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-dialog-title font-medium", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-dialog-description", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
