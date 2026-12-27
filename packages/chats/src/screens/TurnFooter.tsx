import type { TurnStatus } from "../contract";
import { CopyReply } from "./MessageActions";

/**
 * Place below the turn's reply. The footer stays hidden while the turn runs or waits
 * and when the reply can't be copied.
 */
export function TurnFooter({
  text,
  loadText,
  status,
}: {
  /** The full Markdown, including notes but excluding steps. Pass null if the start is missing. */
  text: string | null;
  /**
   * Loads the full Markdown on click when `text` is null. If both are missing, Copy stays hidden.
   * No screen supplies `loadText` yet because chats don't load older rows.
   */
  loadText?: () => Promise<string>;
  status: TurnStatus;
}) {
  // Browsers can withhold the clipboard on insecure origins. ReplyText hides Copy
  // for code and tables there too.
  const copy = "clipboard" in navigator ? (text ?? loadText) : undefined;
  const canCopy = typeof copy === "string" ? copy.trim() !== "" : copy !== undefined;
  if (status === "running" || status === "waiting" || copy === undefined || !canCopy) return null;
  return (
    // -mt-4 brings the footer closer to the reply than the column gap allows.
    <div className="-mt-4 flex min-w-0 flex-col gap-1">
      <div className="-ml-1.5 flex items-center gap-1.5">
        <CopyReply text={copy} />
      </div>
    </div>
  );
}
