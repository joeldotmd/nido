import { replyEnd } from "../client/status-words";
import type { Interruption, TurnStatus } from "../contract";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { CopyReply, RetryReply } from "./MessageActions";
import { reasonOf } from "./PermissionCard";
import { ReplyState } from "./ReplyState";

/**
 * Running and waiting turns have no footer. If a reply ends early, the footer explains
 * why even when neither action is available. Retry comes before Copy when both appear.
 * Restarting the agent can take a few seconds, so Retry grays out as soon as you press it.
 * It stays disabled until the new reply appears or the request fails.
 * If the request fails, the reason stays below Retry until the next press.
 * When the new reply appears, focus moves from Retry to Copy under the first attempt,
 * or to the footer if Copy is unavailable.
 */
export const TurnFooter = memo(function TurnFooter({
  text,
  loadText,
  status,
  stopReason,
  interruption,
  agentName,
  explained = false,
  onRetry,
}: {
  /** The full Markdown, including notes but excluding steps. Pass null if the start is missing. */
  text: string | null;
  /**
   * Loads the full Markdown on click when `text` is null. If both are missing, Copy stays hidden.
   */
  loadText?: () => Promise<string>;
  status: TurnStatus;
  stopReason: string | null;
  /** What cut off an interrupted reply, if it's known. */
  interruption?: Interruption;
  agentName: string;
  /** Omit the status line if a row already explains why the reply ended. */
  explained?: boolean;
  /**
   * Pass this only for the last reply in the chat, and only if it ended early.
   * Reject with an Error to show its message below Retry.
   */
  onRetry?: () => Promise<void>;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The request can succeed before the new reply appears, so wait until the footer hides Retry.
  if (sending && !onRetry) setSending(false);
  const footer = useRef<HTMLDivElement>(null);
  const focusLost = useRef(false);
  useLayoutEffect(() => {
    if (!focusLost.current) return;
    focusLost.current = false;
    (footer.current?.querySelector("button") ?? footer.current)?.focus({ preventScroll: true });
  });
  if (status === "running" || status === "waiting") return null;
  const retry = () => {
    if (!onRetry || sending) return;
    setSending(true);
    setFailure(null);
    onRetry().catch((error: unknown) => {
      setSending(false);
      setFailure(reasonOf(error));
    });
  };
  const end = explained ? null : replyEnd({ status, stopReason, interruption }, agentName);
  // Browsers can withhold the clipboard on insecure origins. ReplyText hides Copy
  // for code and tables there too.
  const copy = "clipboard" in navigator ? (text ?? loadText) : undefined;
  const canCopy = typeof copy === "string" ? copy.trim() !== "" : copy !== undefined;
  if (end === null && !canCopy && !onRetry) return null;
  return (
    // -mt-4 brings the footer closer to the reply than the column gap allows.
    <div
      ref={footer}
      data-reply-footer=""
      tabIndex={-1}
      className="-mt-4 flex min-w-0 flex-col gap-1 outline-none"
    >
      {end !== null ? <ReplyState end={end} /> : null}
      {onRetry || canCopy ? (
        <div className={`flex items-center gap-1.5 ${onRetry ? "" : "-ml-1.5"}`}>
          {onRetry ? (
            <RetryReply
              onRetry={retry}
              sending={sending}
              onFocusLost={() => (focusLost.current = true)}
            />
          ) : null}
          {copy !== undefined && canCopy ? <CopyReply text={copy} /> : null}
        </div>
      ) : null}
      {onRetry && failure !== null ? (
        <p role="alert" className="text-ui-sm text-destructive-text">
          {failure}
        </p>
      ) : null}
    </div>
  );
});
