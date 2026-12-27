import { Button, Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const COPIED_MS = 2000;

export function writeClipboard(text: string | (() => Promise<string>)): Promise<void> {
  if (typeof text === "string") return navigator.clipboard.writeText(text);
  // Give ClipboardItem the promise so we can start the write during the click.
  // If we await the reply first, the browser may reject the write.
  const blob = text().then((whole) => new Blob([whole], { type: "text/plain" }));
  return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
}

/**
 * Copies the agent's Markdown exactly as supplied. The icon button uses the tooltip text
 * as its accessible name, changing from “Copy” to “Copied” for 2s after a successful copy.
 */
export function CopyReply({ text }: { text: string | (() => Promise<string>) }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const openedByCopy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    writeClipboard(text).then(
      () => {
        clearTimeout(timer.current);
        // A tap or a click before the hover delay can open the tooltip. Only close it
        // after 2s if the copy opened it.
        if (!open) openedByCopy.current = true;
        setCopied(true);
        setOpen(true);
        timer.current = setTimeout(() => {
          setCopied(false);
          if (openedByCopy.current) setOpen(false);
          openedByCopy.current = false;
        }, COPIED_MS);
      },
      // Leave the button unchanged if the browser refuses the copy.
      () => undefined,
    );
  };
  const name = copied ? "Copied" : "Copy";

  return (
    <>
      <Tooltip
        open={open}
        onOpenChange={(next, reason) => {
          // A press normally closes the tooltip. Keep it open so it can show “Copied”.
          if (next || reason !== "trigger-press") setOpen(next);
        }}
      >
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={name}
            onClick={copy}
          >
            <UiIcon icon={copied ? "ui.state.checked" : "ui.action.copy"} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start" sideOffset={6}>
          {name}
        </TooltipContent>
      </Tooltip>
      {/* Screen readers may skip a change to the focused button’s name. */}
      <span role="status" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </>
  );
}

/**
 * Resends the original message when the last reply ends early. Using `aria-disabled` keeps
 * keyboard focus on Retry while the request is pending. If Retry still has focus when it
 * disappears, `onFocusLost` lets the footer move focus.
 */
export function RetryReply({
  onRetry,
  sending,
  onFocusLost,
}: {
  onRetry: () => void;
  sending: boolean;
  onFocusLost: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const focusLost = useRef(onFocusLost);
  useLayoutEffect(() => {
    focusLost.current = onFocusLost;
  });
  useLayoutEffect(() => {
    const element = button.current;
    return () => {
      if (element !== null && document.activeElement === element) focusLost.current();
    };
  }, []);
  return (
    <Button
      ref={button}
      variant="outline"
      size="sm"
      className="aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:pointer-events-none aria-disabled:shadow-none"
      aria-disabled={sending || undefined}
      onClick={onRetry}
    >
      <UiIcon icon="ui.chats.retry" />
      Retry
    </Button>
  );
}
