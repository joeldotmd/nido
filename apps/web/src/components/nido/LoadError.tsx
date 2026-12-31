import { ApiError, type ApiErrorKind } from "@/api/api-client";
import { Button } from "@nido/ui";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { InlineCodeText } from "./InlineCodeText";

/** Keep “Nest” and “Nests” capitalized mid-sentence. Use “they were” for plural subjects. */
function inSentence(subject: string) {
  const the = /^Nests?$/.test(subject)
    ? subject
    : `${subject.charAt(0).toLowerCase()}${subject.slice(1)}`;
  return { the, are: subject.endsWith("s") };
}

const reasons: Record<ApiErrorKind, (subject: string) => string> = {
  unreachable: () => "Unable to connect to the server.",
  "not-found": (subject) => `${subject} not found.`,
  conflict: (subject) => {
    const { the, are } = inSentence(subject);
    return `The ${the} changed while ${are ? "they were" : "it was"} loading.`;
  },
  refused: () => "The server refused the request.",
  server: (subject) => `The ${inSentence(subject).the} couldn't be loaded.`,
};

/** Whether the API reported `old-id-records` for this Nest. */
export function isOldRecordsError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === "old-id-records";
}

/**
 * Capitalize `subject` as it appears in "Page not found."
 * Pass `message` to replace the whole sentence when the API gives a more specific reason.
 *
 * Show the API’s instructions for updating old item ID records. Omit Try again because retrying
 * can’t update the records.
 */
export function LoadError({
  subject,
  error,
  onRetry,
  message,
  className,
}: {
  subject: string;
  error: unknown;
  onRetry: () => void;
  message?: ReactNode;
  className?: string;
}) {
  const reason = reasons[error instanceof ApiError ? error.kind : "server"];
  // If the Nest is gone, requests for its lists also return 404. Name the Nest in that case.
  const missing = error instanceof ApiError && error.code === "nest-not-found" ? "Nest" : subject;
  const oldRecords = isOldRecordsError(error);
  return (
    <div
      role="alert"
      className={cn(
        "text-ui-sm text-muted-foreground flex flex-wrap items-center gap-3",
        className,
      )}
    >
      <p>
        {message ?? (oldRecords ? <InlineCodeText message={error.message} /> : reason(missing))}
      </p>
      {!oldRecords && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
