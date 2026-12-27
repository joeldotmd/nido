import type { Device } from "@nido/core/content-contract";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from "@nido/ui";
import { useId, useState } from "react";
import { deviceErrorReason, useDevices, useSignOutDevice } from "@/api/devices-queries";
import { LoadError } from "@/components/nido/LoadError";
import { useMinuteClock } from "@/components/nido/use-minute-clock";
import { usePlaceholderTiming } from "@/components/nido/use-placeholder-timing";
import { SettingsMessage } from "../SettingsMessage";
import { SettingsRow } from "../SettingsRow";
import { lastActiveText } from "./device-text";

/** Full navigation lets the browser warn about unsaved edits. */
const openSignInPage = () => window.location.assign("/");

function SignOutDialog({
  device,
  open,
  onClose,
  onSignedOut,
}: {
  device: Device;
  open: boolean;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const errorId = useId();
  const signOut = useSignOutDevice();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        signOut.reset();
        onClose();
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-[24rem]">
        <DialogHeader>
          <DialogTitle>Sign out</DialogTitle>
        </DialogHeader>
        <DialogDescription className="max-sm:text-center">
          Sign out of {device.browser}? You'll need a new code to sign in again.
        </DialogDescription>
        <SettingsMessage
          id={errorId}
          error={signOut.error ? deviceErrorReason(signOut.error) : null}
        />
        <DialogFooter>
          <Button
            disabled={signOut.isPending}
            onClick={() =>
              signOut.mutate(device, {
                onSuccess: () => {
                  onClose();
                  if (device.current) onSignedOut();
                },
              })
            }
          >
            Sign out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeviceRows({ onSignedOut = openSignInPage }: { onSignedOut?: () => void }) {
  const { data, error, isPending, refetch } = useDevices();
  const now = useMinuteClock().getTime();
  const placeholder = usePlaceholderTiming(isPending);
  const [asking, setAsking] = useState<Device | null>(null);
  const [open, setOpen] = useState(false);

  if (isPending || placeholder.holding) {
    return (
      <SettingsRow title={placeholder.shown ? <Skeleton className="h-4 w-32" /> : <>&nbsp;</>}>
        {null}
      </SettingsRow>
    );
  }
  if (!data) {
    return (
      <LoadError
        className="py-(--settings-row-padding-y)"
        subject="list"
        error={error}
        message={deviceErrorReason(error)}
        onRetry={() => void refetch()}
      />
    );
  }
  return (
    <>
      {data.devices.map((device) => (
        <SettingsRow
          key={device.id}
          title={device.browser}
          description={device.current ? "Current device" : lastActiveText(device.lastUsedAt, now)}
        >
          <Button
            variant="outline"
            size="sm"
            aria-label={`Sign out of ${device.browser}`}
            onClick={() => {
              setAsking(device);
              setOpen(true);
            }}
          >
            Sign out
          </Button>
        </SettingsRow>
      ))}
      {asking && (
        <SignOutDialog
          device={asking}
          open={open}
          onClose={() => setOpen(false)}
          onSignedOut={onSignedOut}
        />
      )}
    </>
  );
}
