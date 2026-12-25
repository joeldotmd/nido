import { ApiError, type ApiErrorKind } from "@/api/api-client";
import { Button } from "@nido/ui";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

const reasons: Record<ApiErrorKind, string> = {
  unreachable: "Unable to connect to the server.",
  "not-found": "It isn't there anymore.",
  conflict: "It changed while loading.",
  refused: "Nido refused the request.",
  server: "Nido ran into a problem.",
};

/** What went wrong, from the error's kind; anything that isn't an `ApiError` counts as `server`. */
function loadErrorText(subject: string, error: unknown): string {
  const kind = error instanceof ApiError ? error.kind : "server";
  return `Unable to load this ${subject}. ${reasons[kind]}`;
}

/**
 * A plain message in the place that failed to load, such as "Unable to load this folder.", with Try
 * again calling `onRetry`. `message` takes its place when the API's own sentence says more, such as
 * the trash folder being damaged.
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
  return (
    <div
      role="alert"
      className={cn(
        "text-ui-sm text-muted-foreground flex flex-wrap items-center gap-3",
        className,
      )}
    >
      <p>{message ?? loadErrorText(subject, error)}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
