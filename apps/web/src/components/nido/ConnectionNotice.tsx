import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useApiConnection } from "@/api/api-connection";
import { Alert, AlertDescription } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";

function settingsInUse(snapshot: SettingsSnapshot | null): string {
  const usesFile =
    snapshot !== null && Object.values(snapshot.sources).some((source) => source === "file");
  return usesFile ? "Using your settings from the last connection." : "Using default settings.";
}

/**
 * The one notice for the whole page while the server can't be reached. It also says which settings
 * the page uses meanwhile. The status region stays mounted so screen readers announce each change.
 * Once the API answers again, every query on screen loads again.
 */
export function ConnectionNotice() {
  const connection = useApiConnection();
  const { snapshot } = useSettings();
  const queryClient = useQueryClient();
  const wasUnreachable = useRef(false);

  useEffect(() => {
    if (connection === "unreachable") wasUnreachable.current = true;
    if (connection !== "live" || !wasUnreachable.current) return;
    wasUnreachable.current = false;
    void queryClient.refetchQueries({ type: "active" });
  }, [connection, queryClient]);

  const unreachable = connection === "unreachable";
  return (
    <Alert
      role="status"
      variant="warning"
      // It stays above dialogs (z-50), since the Settings window shows no notice of its own, and
      // behind the toasts (z-70). On a phone, toasts at the bottom would cover it whole, so it
      // moves up until its top padding shows above them and its words stay behind them; only that
      // move is animated. From `sm` up nothing is animated, as the panel motion's duration would
      // otherwise animate the centering and it would slide in. It lets clicks through, so a click
      // on it never counts as outside an open dialog or menu. Hidden, it's fixed too, so it never
      // makes the page taller than the window.
      className={
        unreachable
          ? "shadow-nido-floating rounded-surface nido-motion-panel pointer-events-none fixed inset-x-4 bottom-4 z-60 mx-auto w-auto max-w-sm max-sm:bottom-[calc(1rem+var(--toast-clearance,0px))] max-sm:[transform:translateY(min(0px,calc(100%-var(--toast-stack-height,0px)-var(--notice-padding-y))))] max-sm:transition-transform sm:right-auto sm:left-1/2 sm:mx-0 sm:max-w-none sm:-translate-x-1/2 sm:transition-none"
          : "sr-only fixed"
      }
    >
      {unreachable && (
        <AlertDescription>
          <p>Unable to connect to the server. {settingsInUse(snapshot)}</p>
        </AlertDescription>
      )}
    </Alert>
  );
}
