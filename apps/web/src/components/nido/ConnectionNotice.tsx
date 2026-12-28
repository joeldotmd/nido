import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApiConnection } from "@/api/api-connection";
import { Alert, AlertDescription, UiIcon, useModalOpen } from "@nido/ui";
import { cn } from "@/lib/utils";
import { useConnectionNoticeSlot } from "./connection-notice-slot";

/** Events that dialogs and menus use to detect outside presses. */
const PRESSES = ["pointerdown", "mousedown", "touchstart", "touchend", "click"] as const;

/**
 * Show one notice per page while the server is unreachable. Use the first `ConnectionNoticeSlot`
 * above a message box. If there's no slot or a dialog or sheet is open, use the bottom of the window.
 * Closing the notice hides it until the connection returns and drops again. Keep the status region
 * mounted so screen readers announce changes. Reload all active queries when the API responds again.
 */
export function ConnectionNotice() {
  const connection = useApiConnection();
  const boxSlot = useConnectionNoticeSlot();
  const slot = useModalOpen() ? null : boxSlot;
  const queryClient = useQueryClient();
  const wasUnreachable = useRef(false);
  const [closed, setClosed] = useState(false);
  if (closed && connection === "live") setClosed(false);

  useEffect(() => {
    if (connection === "unreachable") wasUnreachable.current = true;
    if (connection !== "live" || !wasUnreachable.current) return;
    wasUnreachable.current = false;
    void queryClient.refetchQueries({ type: "active" });
  }, [connection, queryClient]);

  // Capture presses before they reach the target so dialogs and menus don't treat them as
  // outside presses. This also stops React from receiving clicks, so handle Close here.
  const ownPresses = useCallback((notice: HTMLDivElement) => {
    const onPress = (event: Event) => {
      event.stopPropagation();
      // Keep focus in the message box so the phone's keyboard stays open.
      if (event.type === "mousedown") event.preventDefault();
      const onButton = event.target instanceof Element && event.target.closest("button") !== null;
      if (event.type === "click" && onButton) setClosed(true);
    };
    for (const type of PRESSES) notice.addEventListener(type, onPress, { capture: true });
    return () => {
      for (const type of PRESSES) notice.removeEventListener(type, onPress, { capture: true });
    };
  }, []);

  const shown = connection === "unreachable" && !closed;
  const notice = (
    <Alert
      ref={ownPresses}
      role="status"
      variant="warning"
      // It stays above dialogs (z-50), since the Settings window shows no notice of its own, and
      // behind the toasts (z-70). On phones, toasts could hide the entire notice, so it
      // moves up until its top padding shows above them and its words stay behind them; only that
      // move is animated. From `sm` up nothing is animated, as the panel motion's duration would
      // otherwise make the notice slide into place. Keep it fixed when hidden so it never
      // makes the page taller than the window.
      className={
        shown
          ? cn(
              "rounded-surface z-60 grid-cols-[1fr_auto] items-center",
              slot
                ? "mb-2"
                : "shadow-nido-floating nido-motion-panel fixed inset-x-4 bottom-4 mx-auto w-auto max-w-sm max-sm:bottom-[calc(1rem+var(--toast-clearance,0px))] max-sm:[transform:translateY(min(0px,calc(100%-var(--toast-stack-height,0px)-var(--notice-padding-y))))] max-sm:transition-transform sm:right-auto sm:left-1/2 sm:mx-0 sm:max-w-none sm:-translate-x-1/2 sm:transition-none",
            )
          : "sr-only fixed"
      }
    >
      {shown && (
        <>
          <AlertDescription>
            <p>Unable to connect to the server.</p>
          </AlertDescription>
          <button
            type="button"
            aria-label="Close"
            // The pseudo-element extends the touch target to 40px × 40px.
            className="nido-motion-fast rounded-icon-button-sm focus-visible:ring-ring relative -my-1 -mr-1 inline-flex size-7 items-center justify-center outline-none after:absolute after:-inset-1.5 hover:bg-current/10 focus-visible:ring-(length:--focus-ring-width)"
          >
            <UiIcon icon="ui.action.close" size={16} />
          </button>
        </>
      )}
    </Alert>
  );
  return slot ? createPortal(notice, slot) : notice;
}
