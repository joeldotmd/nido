import { replyEnd } from "../client/status-words";
import type { TurnStatus } from "../contract";
import { useRef, useState } from "react";
import { CopyReply, RetryReply } from "./MessageActions";
import { reasonOf } from "./PermissionCard";
import { ReplyState } from "./ReplyState";

/**
 * Running and waiting turns have no footer. If a reply ends early, the footer explains
 * why even when neither action is available. Retry comes before Copy when both appear.
 * If the request fails, the reason stays below Retry until the next press.
 */
export function TurnFooter({
  text,
  loadText,
  status,
  stopReason,
  agentName,
  explained = false,
  onRetry,
}: {
  /** The full Markdown, including notes but excluding steps. Pass null if the start is missing. */
  text: string | null;
  /**
   * Loads the full Markdown on click when `text` is null. If both are missing, Copy stays hidden.
   * No screen supplies `loadText` yet because chats don't load older rows.
   */
  loadText?: () => Promise<string>;
  status: TurnStatus;
  stopReason: string | null;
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
  const sending = useRef(false);
  if (status === "running" || status === "waiting") return null;
  const retry = () => {
    if (!onRetry || sending.current) return;
    sending.current = true;
    setFailure(null);
    onRetry()
      .catch((error: unknown) => setFailure(reasonOf(error)))
      .finally(() => {
        sending.current = false;
      });
  };
  const end = explained ? null : replyEnd({ status, stopReason }, agentName);
  // Browsers can withhold the clipboard on insecure origins. ReplyText hides Copy
  // for code and tables there too.
  const copy = "clipboard" in navigator ? (text ?? loadText) : undefined;
  const canCopy = typeof copy === "string" ? copy.trim() !== "" : copy !== undefined;
  if (end === null && !canCopy && !onRetry) return null;
  return (
    // -mt-4 brings the footer closer to the reply than the column gap allows.
    <div className="-mt-4 flex min-w-0 flex-col gap-1">
      {end !== null ? <ReplyState end={end} /> : null}
      {onRetry || canCopy ? (
        <div className={`flex items-center gap-1.5 ${onRetry ? "" : "-ml-1.5"}`}>
          {onRetry ? <RetryReply onRetry={retry} /> : null}
          {copy !== undefined && canCopy ? <CopyReply text={copy} /> : null}
        </div>
      ) : null}
      {onRetry && failure !== null ? (
        <p role="alert" className="text-ui-sm text-destructive-text">
          Unable to send: {failure}
        </p>
      ) : null}
    </div>
  );
}
