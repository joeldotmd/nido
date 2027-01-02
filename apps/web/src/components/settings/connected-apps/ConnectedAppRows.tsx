import type { ConnectedApp } from "@nido/core/content-contract";
import { timeAgo } from "@nido/core/durations";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Skeleton,
  Switch,
} from "@nido/ui";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  changeErrorReason,
  useConnectedApps,
  useRemoveApp,
  useSetAppChanges,
} from "@/api/apps-queries";
import { accessErrorReason } from "@/api/devices-queries";
import { LoadError } from "@/components/nido/LoadError";
import { useMinuteClock } from "@/components/nido/use-minute-clock";
import { PHONE } from "@/components/nido/new-item/NewItemButton";
import { useMediaQuery } from "@/components/nido/use-media-query";
import { usePlaceholderTiming } from "@/components/nido/use-placeholder-timing";
import { DialogError, KEEP_BUTTONS_IN_PLACE } from "../devices/DialogError";
import { SettingsMessage } from "../SettingsMessage";
import { SettingsRow } from "../SettingsRow";

function RemoveDialog({
  app,
  open,
  onClose,
  onClosed,
}: {
  app: ConnectedApp;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const remove = useRemoveApp();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        remove.reset();
        onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        className={`sm:max-w-[24rem] ${KEEP_BUTTONS_IN_PLACE}`}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Remove {app.name}?</DialogTitle>
        </DialogHeader>
        <DialogDescription className="wrap-anywhere max-sm:text-center">
          {app.runsIn === "local"
            ? `${app.name} will be back in this list the next time you use it, with Allow changes turned off.`
            : `${app.name} will lose access immediately. You can connect it again later.`}
        </DialogDescription>
        <DialogFooter className="sm:flex-wrap">
          <Button
            disabled={remove.isPending}
            onClick={() => remove.mutate(app, { onSuccess: onClose })}
          >
            Remove
          </Button>
          {remove.error && (
            <DialogError
              message={accessErrorReason(remove.error)}
              className="order-last sm:basis-full sm:text-right"
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const connectedDate = (connectedAt: number) =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(
    connectedAt,
  );

/** The date tells apart two connections of the same app. */
function AppUse({
  app,
  now,
  showConnected,
}: {
  app: ConnectedApp;
  now: number;
  showConnected: boolean;
}) {
  const connected = showConnected && `Connected ${connectedDate(app.connectedAt)} · `;
  if (app.lastUsedAt === null) return <>{connected}Not used yet</>;
  const ago = timeAgo(app.lastUsedAt, now);
  return (
    <>
      {connected}
      <span aria-hidden>Last used {ago.text}</span>
      <span className="sr-only">Last used {ago.spoken}</span>
    </>
  );
}

function AppRow({ app, use, remove }: { app: ConnectedApp; use: ReactNode; remove: ReactNode }) {
  const phone = useMediaQuery(PHONE);
  const { mutate, isPending, variables, error } = useSetAppChanges();
  const switchRef = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  const [switchId, errorId] = [useId(), useId()];
  const asking = app.changes === "asking";
  // Allow and Deny are gone after the answer, so focus goes to the switch in their place.
  useEffect(() => {
    if (asking || !answered.current) return;
    answered.current = false;
    switchRef.current?.focus();
  }, [asking]);

  const answer = (allowed: boolean) => {
    answered.current = true;
    mutate({ id: app.id, allowed }, { onError: () => (answered.current = false) });
  };
  const controls = asking ? (
    <>
      <Button
        size="sm"
        aria-label={`Allow ${app.name} to make changes`}
        aria-disabled={isPending}
        onClick={() => !isPending && answer(true)}
      >
        Allow
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Deny ${app.name}'s request to make changes`}
        aria-disabled={isPending}
        onClick={() => !isPending && answer(false)}
      >
        Deny
      </Button>
    </>
  ) : (
    <div className="flex items-center gap-2">
      <Label htmlFor={switchId} className="font-normal">
        Allow changes
      </Label>
      <Switch
        ref={switchRef}
        id={switchId}
        checked={isPending ? variables.allowed : app.changes === "allowed"}
        onCheckedChange={(allowed) => !isPending && mutate({ id: app.id, allowed })}
        aria-label={`Allow changes for ${app.name}`}
        aria-describedby={error ? errorId : undefined}
      />
    </div>
  );
  return (
    <SettingsRow
      // On a phone, Remove stays beside the name and the rest goes below it.
      className="wrap-anywhere max-sm:py-4 max-sm:[&>:first-child]:basis-0"
      title={app.name}
      description={asking ? "Requested access to make changes" : use}
      footer={
        (phone || error) && (
          <div className="space-y-2">
            {phone && (
              <div className="flex items-center gap-(--settings-row-controls-gap) pt-1">
                {controls}
              </div>
            )}
            {error && <SettingsMessage id={errorId} error={changeErrorReason(error)} />}
          </div>
        )
      }
    >
      {!phone && controls}
      {remove}
    </SettingsRow>
  );
}

export function ConnectedAppRows() {
  const { data, error, isPending, refetch } = useConnectedApps();
  const now = useMinuteClock().getTime();
  const placeholder = usePlaceholderTiming(isPending);
  const [asking, setAsking] = useState<ConnectedApp | null>(null);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLButtonElement>(null);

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
        message={accessErrorReason(error)}
        onRetry={() => void refetch()}
      />
    );
  }
  return (
    <div
      ref={list}
      role="group"
      aria-label="Apps with access"
      tabIndex={-1}
      className="outline-none"
    >
      {data.apps.length === 0 && (
        <p className="nido-settings-description py-(--settings-row-padding-y)">
          No connected apps yet
        </p>
      )}
      {data.apps.map((app) => (
        <AppRow
          key={app.id}
          app={app}
          use={
            <AppUse
              app={app}
              now={now}
              showConnected={data.apps.some(({ id, name }) => id !== app.id && name === app.name)}
            />
          }
          remove={
            <Button
              variant="outline"
              size="sm"
              aria-label={`Remove ${app.name}`}
              onClick={(event) => {
                pressed.current = event.currentTarget;
                setAsking(app);
                setOpen(true);
              }}
            >
              Remove
            </Button>
          }
        />
      ))}
      {asking && (
        <RemoveDialog
          app={asking}
          open={open}
          onClose={() => setOpen(false)}
          // A removed app's button is gone, so focus stays on the list.
          onClosed={() => (pressed.current?.isConnected ? pressed : list).current?.focus()}
        />
      )}
    </div>
  );
}
