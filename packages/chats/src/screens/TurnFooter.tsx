import { replyEnd } from "../client/status-words";
import type { TurnStatus } from "../contract";
import { CopyReply } from "./MessageActions";
import { ReplyState } from "./ReplyState";

/**
 * Place below the reply. If the reply ended early, the reason appears above Copy and
 * stays visible even when Copy is unavailable. Running and waiting turns have no footer.
 */
export function TurnFooter({
  text,
  loadText,
  status,
  stopReason,
  agentName,
  explained = false,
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
}) {
  if (status === "running" || status === "waiting") return null;
  const end = explained ? null : replyEnd({ status, stopReason }, agentName);
  // Browsers can withhold the clipboard on insecure origins. ReplyText hides Copy
  // for code and tables there too.
  const copy = "clipboard" in navigator ? (text ?? loadText) : undefined;
  const canCopy = typeof copy === "string" ? copy.trim() !== "" : copy !== undefined;
  if (end === null && !canCopy) return null;
  return (
    // -mt-4 brings the footer closer to the reply than the column gap allows.
    <div className="-mt-4 flex min-w-0 flex-col gap-1">
      {end !== null ? <ReplyState end={end} /> : null}
      {copy !== undefined && canCopy ? (
        <div className="-ml-1.5 flex items-center gap-1.5">
          <CopyReply text={copy} />
        </div>
      ) : null}
    </div>
  );
}
