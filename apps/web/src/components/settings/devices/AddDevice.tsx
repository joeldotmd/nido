import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  toast,
} from "@nido/ui";
import { useEffect, useEffectEvent, useState } from "react";
import {
  accessErrorReason,
  endDeviceCode,
  makeDeviceCode,
  type MadeDeviceCode,
  useDeviceCodeStatus,
  useRefreshDevices,
} from "@/api/devices-queries";
import { useClock } from "@/components/nido/use-minute-clock";
import { deviceAddedText, expiresInText } from "./device-text";
import { DialogError, KEEP_BUTTONS_IN_PLACE } from "./DialogError";
import { linkQrCode, type QrCode } from "./link-qr-code";

/** Dark squares on white in both themes, since some cameras can't read the reverse. */
function QrCodePicture({ code }: { code: QrCode }) {
  const path = code
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return (
    <span className="rounded-control border-border block w-fit border bg-white p-3">
      <svg
        role="img"
        aria-label="QR code"
        viewBox={`0 0 ${code.length} ${code.length}`}
        shapeRendering="crispEdges"
        className="size-40 fill-black"
      >
        <path d={path} />
      </svg>
    </span>
  );
}

function DeviceCode({
  code,
  link,
  expiresAt,
  onExpired,
}: {
  /** Null when only the QR code still works. */
  code: string | null;
  link: string | null;
  expiresAt: number;
  onExpired: () => void;
}) {
  const left = expiresAt - useClock(1_000).getTime();
  const expired = left <= 0;
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    if (expired) expire();
  }, [expired]);
  const qrCode = link === null ? null : linkQrCode(link);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      {qrCode && (
        <>
          <p className="text-ui-sm">Scan with your camera</p>
          <QrCodePicture code={qrCode} />
        </>
      )}
      {code !== null && (
        <>
          <p className="text-ui-sm">{qrCode ? "Or enter this code" : "Enter this code"}</p>
          <p className="font-mono text-[1.5rem] leading-none tracking-[0.14em]">{code}</p>
        </>
      )}
      <div className="text-ui-xs text-muted-foreground">
        {code !== null && <p>One-time use code</p>}
        <p>{expiresInText(left)}</p>
      </div>
    </div>
  );
}

type CodeState = { attempt: number; made?: MadeDeviceCode; error?: unknown };

/** Cancel the code even if the dialog closes before the server returns it. */
function AddDeviceBody({ onAdded }: { onAdded: (browser: string) => void }) {
  const [attempt, setAttempt] = useState(0);
  const [{ made, error, attempt: answered }, setState] = useState<CodeState>({ attempt: -1 });
  const [expiredId, setExpiredId] = useState<string | null>(null);
  const { data: status } = useDeviceCodeStatus(made?.id);

  useEffect(() => {
    let gone = false;
    let madeId: string | null = null;
    makeDeviceCode().then(
      (code) => {
        if (gone) return endDeviceCode(code.id);
        madeId = code.id;
        setState({ attempt, made: code });
      },
      (reason: unknown) => {
        if (!gone) setState((last) => ({ attempt, made: last.made, error: reason }));
      },
    );
    const end = () => {
      if (madeId !== null) endDeviceCode(madeId);
    };
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      gone = true;
      end();
    };
  }, [attempt]);

  const added = useEffectEvent(onAdded);
  const usedBy = status?.status === "used" ? status.browser : null;
  useEffect(() => {
    if (usedBy !== null) added(usedBy);
  }, [usedBy]);

  const codeWorks = status?.status !== "waiting" || status.codeWorks;
  const ended = status?.status === "ended" || (made?.link === null && !codeWorks);
  if (made && !ended && expiredId !== made.id) {
    return (
      <DeviceCode
        key={made.id}
        {...made}
        code={codeWorks ? made.code : null}
        onExpired={() => setExpiredId(made.id)}
      />
    );
  }
  if (!made && !error) return <div aria-hidden className="h-24" />;
  return (
    <div className="flex flex-col items-center gap-3 py-4">
      {made && (
        <p role="status" className="text-ui-base">
          Code expired
        </p>
      )}
      <Button disabled={answered !== attempt} onClick={() => setAttempt(attempt + 1)}>
        Get a new code
      </Button>
      {Boolean(error) && (
        <DialogError
          message={accessErrorReason(error)}
          className="mt-[calc(var(--dialog-footer-gap)-0.75rem)]"
        />
      )}
    </div>
  );
}

export function AddDevice() {
  const [open, setOpen] = useState(false);
  const refresh = useRefreshDevices();

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) refresh();
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button size="sm">Add a device</Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className={`sm:max-w-[24rem] ${KEEP_BUTTONS_IN_PLACE}`}
      >
        <DialogHeader>
          <DialogTitle>Add a device</DialogTitle>
        </DialogHeader>
        <AddDeviceBody
          onAdded={(browser) => {
            changeOpen(false);
            toast.add({ type: "done", title: deviceAddedText(browser) });
          }}
        />
        <DialogFooter />
      </DialogContent>
    </Dialog>
  );
}
