import { Button, UiIcon } from "@nido/ui";
import { useId, useRef, useState } from "react";
import type { PendingRequest, RequestAnswer } from "../contract";

/** Why an answer failed, in the server's or the app's own words. */
export const reasonOf = (error: unknown) =>
  error instanceof Error && error.message !== "" ? error.message : "Something went wrong.";

const phoneSize = "max-sm:h-(--touch-target-size) max-sm:flex-1";

/**
 * The agent's request, in a card above the message box: a shield and "Permission request", the
 * agent's title and its text, then "Allow once" and "Deny" side by side on the left, as other
 * agent chats place them; on a phone the two share the width.
 * Both buttons stay disabled while the answer is being sent. If sending fails, the card shows
 * the reason and both buttons work again. The full dock, with keys and more
 * answers, replaces it later.
 */
export function PermissionCard({
  request,
  onAnswer,
}: {
  request: PendingRequest;
  /** Sends the answer; it rejects with the reason when the send fails. */
  onAnswer(answer: RequestAnswer): Promise<unknown>;
}) {
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // One answer at a time, so a double click doesn't send twice.
  const busy = useRef(false);
  const headingId = useId();
  const failureId = useId();

  const answer = (choice: RequestAnswer) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    onAnswer(choice).then(
      () => setFailure(null),
      (error: unknown) => {
        busy.current = false;
        setSending(false);
        setFailure(reasonOf(error));
      },
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="bg-card text-card-foreground shadow-nido-card text-ui-base rounded-card mb-2 flex flex-col gap-2.5 border py-3 pr-3 pl-3.5"
    >
      <h2 id={headingId} className="flex items-center gap-2 font-semibold">
        <UiIcon icon="ui.chats.request" />
        Permission request
      </h2>
      <p className="font-medium break-words">{request.title}</p>
      {request.text ? (
        <p className="text-muted-foreground text-ui-sm break-words whitespace-pre-wrap">
          {request.text}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className={phoneSize}
          disabled={sending}
          aria-describedby={failure !== null ? failureId : undefined}
          onClick={() => answer("allow-once")}
        >
          Allow once
        </Button>
        <Button
          size="sm"
          variant="outline"
          className={`${phoneSize} text-status-error-foreground border-status-error-foreground/55 hover:text-status-error-foreground dark:border-status-error-foreground/55 bg-transparent dark:bg-transparent`}
          disabled={sending}
          aria-describedby={failure !== null ? failureId : undefined}
          onClick={() => answer("deny")}
        >
          Deny
        </Button>
      </div>
      {failure !== null ? (
        <p id={failureId} role="alert" className="text-ui-sm text-destructive-text">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
